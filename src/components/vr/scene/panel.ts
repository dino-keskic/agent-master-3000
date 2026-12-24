/**
 * A flat thing in the room: a canvas on a plane, with the rectangles on it
 * that can be pressed. Every sheet, the captions and the controls are panels.
 */
import * as THREE from 'three';
import { SheetAction } from '../../../../shared/vr/sheets';

/** What pressing something in the room asks for. The first group never leaves the scene. */
export type SceneAction =
  | { type: 'scroll'; by: number }
  | { type: 'recenter' }
  | SheetAction
  | { type: 'mute' }
  | { type: 'daylight' }
  | { type: 'end-call' };

export interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
  action: SceneAction;
}

export class Panel {
  readonly canvas = document.createElement('canvas');
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  regions: Region[] = [];
  private readonly texture: THREE.CanvasTexture;
  private readonly highlight: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;

  constructor(
    readonly width: number,
    readonly height: number,
    readonly metres: number,
    anisotropy: number
  ) {
    this.canvas.width = width;
    this.canvas.height = height;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = anisotropy;
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(metres, (metres * height) / width),
      new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, alphaTest: 0.02, toneMapped: false })
    );
    this.mesh.userData.panel = this;
    this.highlight = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.14, depthWrite: false, toneMapped: false })
    );
    this.highlight.position.z = 0.002;
    this.highlight.visible = false;
    this.highlight.raycast = () => {};
    this.mesh.add(this.highlight);
  }

  paint(draw: (ctx: CanvasRenderingContext2D) => Region[]): void {
    const ctx = this.canvas.getContext('2d')!;
    ctx.clearRect(0, 0, this.width, this.height);
    this.regions = draw(ctx);
    this.texture.needsUpdate = true;
  }

  regionAt(uv: THREE.Vector2): Region | undefined {
    const x = uv.x * this.width;
    const y = (1 - uv.y) * this.height;
    // Last painted is on top.
    return this.regions.filter((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h).at(-1);
  }

  /** Lights a region without repainting the canvas, so pointing around costs no upload. */
  setHover(region: Region | undefined, color: string): void {
    this.highlight.visible = !!region;
    if (!region) return;
    const unit = this.metres / this.width;
    this.highlight.scale.set(region.w * unit, region.h * unit, 1);
    this.highlight.position.x = (region.x + region.w / 2 - this.width / 2) * unit;
    this.highlight.position.y = (this.height / 2 - region.y - region.h / 2) * unit;
    this.highlight.material.color.set(color);
  }

  dispose(): void {
    this.texture.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.highlight.geometry.dispose();
    this.highlight.material.dispose();
  }
}
