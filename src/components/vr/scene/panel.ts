/**
 * A surface in the room: a canvas bent around the user, with the rectangles on
 * it that can be pressed. Every sheet, the captions and the controls are panels.
 */
import * as THREE from 'three';
import { bend } from '../../../../shared/vr/placement';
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

/** Canvas pixels per unit the painters draw in: spare detail for when a sheet is pulled close. */
const DETAIL = 1.25;
const SEGMENTS = 32;

/**
 * Four samples a quarter pixel apart, each from a sharper mip than the default.
 * One default sample averages small text away; one sharp sample shimmers as the
 * head moves. Four sharp ones do neither.
 */
const SHARP_MAP = `
  vec2 mapDx = dFdx(vMapUv), mapDy = dFdy(vMapUv);
  vec2 mapA = mapDx * 0.125 + mapDy * 0.375, mapB = mapDx * 0.375 - mapDy * 0.125;
  diffuseColor *= 0.25 * (texture2D(map, vMapUv + mapA, -1.0) + texture2D(map, vMapUv - mapA, -1.0)
    + texture2D(map, vMapUv + mapB, -1.0) + texture2D(map, vMapUv - mapB, -1.0));
`;

/** Corner of the lit area, in canvas units, so the light stays inside a rounded button. */
const LIT_CORNER = 40;
const ROUNDED = `
  float corner = min(${LIT_CORNER.toFixed(1)}, 0.5 * min(litSize.x, litSize.y));
  vec2 past = max(abs(vUv - 0.5) * litSize - litSize * 0.5 + corner, 0.0);
  diffuseColor.a *= 1.0 - smoothstep(-1.5, 0.5, length(past) - corner);
`;

/** Lays a grid over a rectangle of the bent surface, in metres from its centre. */
function lay(geometry: THREE.PlaneGeometry, radius: number, x: number, y: number, w: number, h: number): void {
  const at = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');
  for (let i = 0; i < at.count; i++) {
    const p = bend(x + (uv.getX(i) - 0.5) * w, radius);
    at.setXYZ(i, p.x, y + (uv.getY(i) - 0.5) * h, p.z);
  }
  at.needsUpdate = true;
}

export class Panel {
  readonly canvas = document.createElement('canvas');
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  regions: Region[] = [];
  private readonly texture: THREE.CanvasTexture;
  private lit?: Region;
  private readonly litSize = { value: new THREE.Vector2(1, 1) };
  private readonly highlight: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;

  constructor(
    readonly width: number,
    readonly height: number,
    readonly metres: number,
    anisotropy: number,
    private readonly radius: number
  ) {
    this.canvas.width = Math.round(width * DETAIL);
    this.canvas.height = Math.round(height * DETAIL);
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = anisotropy;
    const material = new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, alphaTest: 0.02, toneMapped: false });
    material.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', SHARP_MAP);
    };
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, SEGMENTS, 1), material);
    lay(this.mesh.geometry, radius, 0, 0, metres, (metres * height) / width);
    this.mesh.geometry.computeBoundingSphere();
    this.mesh.userData.panel = this;
    this.highlight = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1, SEGMENTS, 1),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.14, depthWrite: false, toneMapped: false })
    );
    this.highlight.material.defines = { USE_UV: '' };
    this.highlight.material.onBeforeCompile = (shader) => {
      shader.uniforms.litSize = this.litSize;
      shader.fragmentShader = `uniform vec2 litSize;\n${shader.fragmentShader.replace('#include <map_fragment>', ROUNDED)}`;
    };
    this.highlight.position.z = 0.003;
    // Its shape changes with what it lights, so its first bounds would be wrong.
    this.highlight.frustumCulled = false;
    this.highlight.visible = false;
    this.highlight.raycast = () => {};
    this.mesh.add(this.highlight);
  }

  paint(draw: (ctx: CanvasRenderingContext2D) => Region[]): void {
    const ctx = this.canvas.getContext('2d')!;
    ctx.setTransform(this.canvas.width / this.width, 0, 0, this.canvas.height / this.height, 0, 0);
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
    this.highlight.material.color.set(color);
    if (region === this.lit) return;
    this.lit = region;
    this.litSize.value.set(region.w, region.h);
    const x = (region.x + region.w / 2 - this.width / 2) * unit;
    const y = (this.height / 2 - region.y - region.h / 2) * unit;
    lay(this.highlight.geometry, this.radius, x, y, region.w * unit, region.h * unit);
  }

  dispose(): void {
    this.texture.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.highlight.geometry.dispose();
    this.highlight.material.dispose();
  }
}
