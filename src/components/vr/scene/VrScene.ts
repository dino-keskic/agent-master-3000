/**
 * The room. React hands it sheets, captions and a mood; it draws them, lets
 * them be pointed at, pressed, scrolled and moved, and reports what was
 * pressed. The same scene shows on a flat screen and in the headset, so what
 * is checked in one is what is worn in the other.
 *
 * One job, but the file runs long: placing, pointing and the frame loop all
 * read the same few fields.
 */
import * as THREE from 'three';
import { Caption, LineMood } from '../../../../shared/vr/call';
import { CAPTION_POSE, CONTROLS_POSE, FRONT_DISTANCE, LINE_POSE, Pose, clampScroll, renderScale, sheetPose } from '../../../../shared/vr/placement';
import { Sheet } from '../../../../shared/vr/sheets';
import { SheetId, kindOf } from '../../../../shared/vr/stage';
import { AgentLine } from './agentLine';
import { Landscape } from './landscape';
import {
  CAPTION_HEIGHT,
  CAPTION_WIDTH,
  CONTROLS_HEIGHT,
  CONTROLS_WIDTH,
  ControlsState,
  SHEET_HEIGHT,
  SHEET_WIDTH,
  paintCaption,
  paintControls,
  paintSheet
} from './paintSheet';
import { Panel, Region, SceneAction } from './panel';
import { Pointer, XrPointer, aimXr, createXrPointers } from './pointers';
import { Daylight, THEMES } from './theme';

/** Wide enough that body text is about a degree and a half tall from where the user stands. */
const SHEET_METRES = 1.7;
const EYE_HEIGHT = 1.6;
/** Metres the ray may wander before a press on a sheet counts as moving it. */
const DRAG_SLACK = 0.025;
const SCROLL_PER_SECOND = 1500;

interface Standing {
  panel: Panel;
  sheet: Sheet;
  index: number;
  scroll: number;
  maxScroll: number;
  painted: string;
  /** Where the user put it, until the next recenter. */
  own?: THREE.Vector3;
}

type Held =
  | { type: 'button'; panel: Panel; region: Region }
  | { type: 'sheet'; standing: Standing; from: THREE.Vector3; offset: THREE.Vector3; distance: number; moved: boolean }
  | { type: 'look'; x: number; y: number };

export interface VrSceneHandlers {
  onAction: (action: Exclude<SceneAction, { type: 'scroll' | 'recenter' }>) => void;
  onSessionEnd: () => void;
}

function place(object: THREE.Object3D, pose: Pose): void {
  object.position.set(pose.x, pose.y, pose.z);
  object.rotation.set(pose.tilt, pose.yaw, 0, 'YXZ');
  object.scale.setScalar(pose.scale);
}

export class VrScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(60, 1, 0.05, 100);
  /** Everything that belongs around the user; moved as one on recenter. */
  private readonly around = new THREE.Group();
  private readonly landscape = new Landscape();
  private readonly line: AgentLine;
  private readonly caption: Panel;
  private readonly controls: Panel;
  private readonly standing = new Map<SheetId, Standing>();
  private readonly xr: ReturnType<typeof createXrPointers>;
  private readonly mouse: Pointer = { ray: new THREE.Ray(), tracked: false };
  private readonly held = new Map<Pointer, Held>();
  private readonly raycaster = new THREE.Raycaster();
  private readonly timer = new THREE.Timer();
  private readonly look = { yaw: 0, pitch: 0 };
  private readonly watcher: ResizeObserver;
  private readonly unlisten: (() => void)[] = [];
  private daylight: Daylight = 'night';
  private lastCaption?: Caption;
  private lastControls: ControlsState = { voiceOn: false, muted: false, night: false };
  private mood: LineMood = 'off';
  private settle = 0;
  private disposed = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly handlers: VrSceneHandlers,
    private readonly still: boolean
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.renderer.xr.enabled = true;
    this.renderer.xr.setReferenceSpaceType('local-floor');
    // three asks for the strongest foveation, which blurs all text not dead centre.
    this.renderer.xr.setFoveation(0);
    const anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    this.line = new AgentLine(still);
    this.caption = new Panel(CAPTION_WIDTH, CAPTION_HEIGHT, 1.35, anisotropy, 1.45);
    this.controls = new Panel(CONTROLS_WIDTH, CONTROLS_HEIGHT, 1.2, anisotropy, 1.22);
    place(this.line.mesh, LINE_POSE);
    place(this.caption.mesh, CAPTION_POSE);
    place(this.controls.mesh, CONTROLS_POSE);
    this.around.add(this.line.mesh, this.caption.mesh, this.controls.mesh);
    this.around.position.y = EYE_HEIGHT;
    this.camera.position.y = EYE_HEIGHT;
    this.scene.add(new THREE.HemisphereLight('#ffffff', '#8a94a8', 2.6), this.landscape.group, this.around);
    this.xr = createXrPointers(this.renderer, this.scene, {
      press: (pointer) => this.press(pointer),
      release: (pointer) => this.release(pointer)
    });
    this.timer.connect(document);
    this.listen();
    this.watcher = new ResizeObserver(() => this.resize());
    this.watcher.observe(canvas.parentElement!);
    this.resize();
    this.setDaylight('night');
    // Text drawn before the web fonts arrive would keep the fallback's shapes.
    void Promise.all(['400 38px Inter', '600 38px Inter', '700 38px Inter', '400 30px "JetBrains Mono"'].map((f) => document.fonts.load(f)))
      .then(() => this.repaint())
      .catch(() => undefined);
    this.renderer.setAnimationLoop(() => this.frame());
  }

  setDaylight(daylight: Daylight): void {
    this.daylight = daylight;
    this.landscape.setTheme(THEMES[daylight], daylight === 'night');
    this.line.setTheme(THEMES[daylight], daylight === 'night');
    this.lastControls = { ...this.lastControls, night: daylight === 'night' };
    this.repaint();
  }

  /** Front first. What left is removed, what is new rises into its place. */
  setSheets(sheets: Sheet[]): void {
    const wanted = new Set(sheets.map((sheet) => sheet.id));
    for (const [id, standing] of this.standing) {
      if (wanted.has(id)) continue;
      for (const [pointer, held] of this.held) if (held.type === 'sheet' && held.standing === standing) this.held.delete(pointer);
      this.around.remove(standing.panel.mesh);
      standing.panel.dispose();
      this.standing.delete(id);
    }
    sheets.forEach((sheet, index) => {
      let standing = this.standing.get(sheet.id);
      if (!standing) {
        const panel = new Panel(SHEET_WIDTH, SHEET_HEIGHT, SHEET_METRES, this.renderer.capabilities.getMaxAnisotropy(), FRONT_DISTANCE);
        standing = { panel, sheet, index, scroll: 0, maxScroll: 0, painted: '' };
        this.standing.set(sheet.id, standing);
        const pose = sheetPose(index);
        place(panel.mesh, this.still ? pose : { ...pose, y: pose.y - 0.35, scale: pose.scale * 0.7 });
        this.around.add(panel.mesh);
        if (kindOf(sheet.id) === 'finished') this.line.celebrate();
      } else if (index === 0 && standing.index !== 0) {
        // Brought forward means in front, wherever it had been left.
        standing.own = undefined;
      }
      standing.sheet = sheet;
      standing.index = index;
      this.paint(standing);
    });
  }

  setCall(caption: Caption, mood: LineMood, controls: Omit<ControlsState, 'night'>): void {
    this.lastCaption = caption;
    this.mood = mood;
    this.lastControls = { ...controls, night: this.daylight === 'night' };
    this.line.setMood(mood);
    this.paintCall();
  }

  setLevel(level: number): void {
    this.line.setLevel(level);
  }

  get presenting(): boolean {
    return this.renderer.xr.isPresenting;
  }

  async enter(session: XRSession): Promise<void> {
    session.addEventListener('end', () => {
      if (this.disposed) return;
      this.held.clear();
      // three leaves the camera where the headset's eye last was.
      this.camera.position.set(0, EYE_HEIGHT, 0);
      this.placeAround(new THREE.Vector3(0, EYE_HEIGHT, 0), 0);
      this.resize();
      this.handlers.onSessionEnd();
    });
    this.renderer.xr.setFramebufferScaleFactor(renderScale(XRWebGLLayer.getNativeFramebufferScaleFactor?.(session)));
    await this.renderer.xr.setSession(session);
    this.renderer.xr.getReferenceSpace()?.addEventListener('reset', () => this.recenter());
    this.recenter();
  }

  /** Puts everything back in front of the user, at their eye level. */
  recenter(): void {
    for (const standing of this.standing.values()) standing.own = undefined;
    this.look.yaw = 0;
    this.look.pitch = 0;
    // The head's position is only known a few frames into a session.
    this.settle = this.presenting ? 3 : 0;
  }

  dispose(): void {
    this.disposed = true;
    this.renderer.setAnimationLoop(null);
    void this.renderer.xr.getSession()?.end().catch(() => undefined);
    this.watcher.disconnect();
    for (const off of this.unlisten) off();
    this.xr.dispose();
    for (const { panel } of this.standing.values()) panel.dispose();
    this.caption.dispose();
    this.controls.dispose();
    this.line.dispose();
    this.landscape.dispose();
    this.timer.dispose();
    this.renderer.dispose();
  }

  // Painting

  private repaint(): void {
    if (this.disposed) return;
    for (const standing of this.standing.values()) {
      standing.painted = '';
      this.paint(standing);
    }
    this.paintCall();
  }

  private paint(standing: Standing): void {
    const key = JSON.stringify([standing.sheet, standing.scroll, this.daylight]);
    if (key === standing.painted) return;
    standing.painted = key;
    standing.panel.paint((ctx) => {
      const { regions, contentHeight, viewHeight } = paintSheet(ctx, standing.sheet, THEMES[this.daylight], standing.scroll);
      standing.maxScroll = Math.max(0, contentHeight - viewHeight);
      return regions;
    });
    // Content that shrank may have left the scroll past its end.
    if (standing.scroll > standing.maxScroll) this.scrollTo(standing, standing.maxScroll);
  }

  private paintCall(): void {
    const theme = THEMES[this.daylight];
    const caption = this.lastCaption;
    if (caption) this.caption.paint((ctx) => paintCaption(ctx, caption, theme, theme.line[this.mood]));
    this.controls.paint((ctx) => paintControls(ctx, this.lastControls, theme));
  }

  private scrollTo(standing: Standing, offset: number): void {
    const next = Math.round(clampScroll(offset, standing.maxScroll, 0));
    if (next === standing.scroll) return;
    standing.scroll = next;
    this.paint(standing);
  }

  // Pointing

  private targets(): THREE.Object3D[] {
    return [this.controls.mesh, this.caption.mesh, ...[...this.standing.values()].map(({ panel }) => panel.mesh)];
  }

  private cast(pointer: Pointer): void {
    this.raycaster.ray.copy(pointer.ray);
    const [first] = this.raycaster.intersectObjects(this.targets(), false);
    pointer.hit = first?.uv && { mesh: first.object, point: first.point, distance: first.distance, uv: first.uv };
  }

  private under(pointer: Pointer): { panel: Panel; region?: Region; standing?: Standing } | undefined {
    if (!pointer.hit) return undefined;
    const panel = pointer.hit.mesh.userData.panel as Panel;
    return {
      panel,
      region: panel.regionAt(pointer.hit.uv),
      standing: [...this.standing.values()].find((standing) => standing.panel === panel)
    };
  }

  private press(pointer: Pointer): boolean {
    if ('aim' in pointer) aimXr(pointer as XrPointer);
    this.cast(pointer);
    const under = this.under(pointer);
    if (!under) return false;
    if (under.region) {
      this.held.set(pointer, { type: 'button', panel: under.panel, region: under.region });
    } else if (under.standing) {
      const position = under.panel.mesh.getWorldPosition(new THREE.Vector3());
      this.held.set(pointer, {
        type: 'sheet',
        standing: under.standing,
        from: pointer.hit!.point.clone(),
        offset: position.sub(pointer.hit!.point),
        distance: pointer.hit!.distance,
        moved: false
      });
    }
    return true;
  }

  private release(pointer: Pointer): void {
    const held = this.held.get(pointer);
    this.held.delete(pointer);
    if (!held || !pointer.tracked) return;
    if (held.type === 'sheet' && !held.moved && held.standing.index > 0) {
      this.handlers.onAction({ type: 'bring', id: held.standing.sheet.id });
    }
    if (held.type !== 'button') return;
    // Sliding off a button before letting go is how a press is taken back.
    this.cast(pointer);
    const under = this.under(pointer);
    if (under?.panel === held.panel && JSON.stringify(under.region?.action) === JSON.stringify(held.region.action)) this.act(held.region.action, under.standing);
  }

  private act(action: SceneAction, standing?: Standing): void {
    if (action.type === 'scroll') {
      if (standing) this.scrollTo(standing, standing.scroll + action.by);
    } else if (action.type === 'recenter') {
      this.recenter();
    } else {
      this.handlers.onAction(action);
    }
  }

  private drag(pointer: Pointer, held: Extract<Held, { type: 'sheet' }>): void {
    const point = pointer.ray.at(held.distance, new THREE.Vector3());
    if (!held.moved && point.distanceTo(held.from) < DRAG_SLACK) return;
    held.moved = true;
    held.standing.own = this.around.worldToLocal(point.add(held.offset));
  }

  // Each frame

  private frame(): void {
    this.timer.update();
    const delta = Math.min(0.1, this.timer.getDelta());
    if (this.presenting) this.frameXr(delta);
    else this.camera.rotation.set(this.basePitch() + this.look.pitch, this.look.yaw, 0, 'YXZ');
    this.moveSheets(delta);
    this.highlight();
    this.line.update(delta, this.timer.getElapsed());
    this.renderer.render(this.scene, this.camera);
  }

  private frameXr(delta: number): void {
    if (this.settle > 0 && --this.settle === 0) {
      const head = this.renderer.xr.getCamera();
      const forward = new THREE.Vector3(0, 0, -1).transformDirection(head.matrixWorld);
      this.placeAround(new THREE.Vector3().setFromMatrixPosition(head.matrixWorld), Math.atan2(-forward.x, -forward.z));
    }
    const color = THEMES[this.daylight].line.speaking;
    for (const pointer of this.xr.pointers) {
      if (!pointer.tracked) continue;
      aimXr(pointer);
      this.cast(pointer);
      const held = this.held.get(pointer);
      const stick = pointer.source?.gamepad?.axes[3] ?? 0;
      if (held?.type === 'sheet') {
        if (Math.abs(stick) > 0.2) held.distance = THREE.MathUtils.clamp(held.distance - stick * delta * 1.2, 0.5, 4);
        this.drag(pointer, held);
      } else if (Math.abs(stick) > 0.2) {
        const standing = this.under(pointer)?.standing;
        if (standing) this.scrollTo(standing, standing.scroll + stick * delta * SCROLL_PER_SECOND);
      }
      pointer.show(color);
    }
  }

  private moveSheets(delta: number): void {
    const ease = this.still ? 1 : 1 - Math.exp(-delta * 9);
    const carried = new Set([...this.held.values()].flatMap((held) => (held.type === 'sheet' && held.moved ? [held.standing] : [])));
    for (const standing of this.standing.values()) {
      const { mesh } = standing.panel;
      const pose = sheetPose(standing.index);
      const { own } = standing;
      if (own) {
        // A sheet in the hand goes exactly where the hand goes.
        if (carried.has(standing)) mesh.position.copy(own);
        else mesh.position.lerp(own, ease);
        mesh.rotation.set(0, Math.atan2(-mesh.position.x, -mesh.position.z), 0, 'YXZ');
        continue;
      }
      mesh.position.lerp(new THREE.Vector3(pose.x, pose.y, pose.z), ease);
      mesh.rotation.set(0, THREE.MathUtils.lerp(mesh.rotation.y, pose.yaw, ease), 0, 'YXZ');
      mesh.scale.setScalar(THREE.MathUtils.lerp(mesh.scale.x, pose.scale, ease));
    }
  }

  private highlight(): void {
    const lit = new Map<Panel, Region>();
    for (const pointer of [this.mouse, ...this.xr.pointers]) {
      if (!pointer.tracked) continue;
      const under = this.under(pointer);
      if (under?.region) lit.set(under.panel, under.region);
    }
    const color = THEMES[this.daylight].line.speaking;
    for (const panel of [this.controls, ...[...this.standing.values()].map((standing) => standing.panel)]) panel.setHover(lit.get(panel), color);
  }

  private placeAround(head: THREE.Vector3, yaw: number): void {
    this.around.position.copy(head);
    this.around.rotation.y = yaw;
    this.landscape.group.position.set(head.x, 0, head.z);
    this.landscape.group.rotation.y = yaw;
  }

  // The flat screen

  /** Low enough that the controls are in the picture under the front sheet. */
  private basePitch(): number {
    return -0.13;
  }

  private resize(): void {
    if (this.presenting || this.disposed) return;
    const { clientWidth, clientHeight } = this.canvas.parentElement!;
    if (!clientWidth || !clientHeight) return;
    this.renderer.setSize(clientWidth, clientHeight);
    this.camera.aspect = clientWidth / clientHeight;
    // A narrow window sees further up and down instead of losing the sides.
    const across = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(34)) / this.camera.aspect);
    this.camera.fov = Math.max(70, THREE.MathUtils.radToDeg(across));
    this.camera.updateProjectionMatrix();
  }

  private aimMouse(event: MouseEvent): void {
    const box = this.canvas.getBoundingClientRect();
    const at = new THREE.Vector2(((event.clientX - box.left) / box.width) * 2 - 1, 1 - ((event.clientY - box.top) / box.height) * 2);
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(at, this.camera);
    this.mouse.ray.copy(this.raycaster.ray);
    this.mouse.tracked = true;
    this.cast(this.mouse);
  }

  private listen(): void {
    const on = <K extends keyof HTMLElementEventMap>(type: K, run: (event: HTMLElementEventMap[K]) => void) => {
      this.canvas.addEventListener(type, run, { passive: false });
      this.unlisten.push(() => this.canvas.removeEventListener(type, run));
    };
    on('pointerdown', (event) => {
      if (this.presenting || event.button !== 0) return;
      this.canvas.setPointerCapture(event.pointerId);
      this.aimMouse(event);
      if (!this.press(this.mouse)) this.held.set(this.mouse, { type: 'look', x: event.clientX, y: event.clientY });
    });
    on('pointermove', (event) => {
      if (this.presenting) return;
      this.aimMouse(event);
      const held = this.held.get(this.mouse);
      if (held?.type === 'look') {
        this.look.yaw += (event.clientX - held.x) * 0.0028;
        this.look.pitch = THREE.MathUtils.clamp(this.look.pitch + (event.clientY - held.y) * 0.0028, -0.7, 0.9);
        held.x = event.clientX;
        held.y = event.clientY;
      } else if (held?.type === 'sheet') {
        this.drag(this.mouse, held);
      }
      this.canvas.style.cursor = held?.type === 'sheet' ? 'grabbing' : this.under(this.mouse)?.region ? 'pointer' : 'grab';
    });
    on('pointerup', (event) => {
      if (this.presenting) return;
      this.aimMouse(event);
      this.release(this.mouse);
      if (event.pointerType !== 'mouse') this.mouse.tracked = false;
    });
    on('pointercancel', () => this.held.delete(this.mouse));
    on('pointerleave', () => {
      if (!this.held.has(this.mouse)) this.mouse.tracked = false;
    });
    on('wheel', (event) => {
      event.preventDefault();
      if (this.presenting) return;
      this.aimMouse(event);
      const standing = this.under(this.mouse)?.standing;
      if (standing) this.scrollTo(standing, standing.scroll + event.deltaY * 1.5);
    });
  }
}
