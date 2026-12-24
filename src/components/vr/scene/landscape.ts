/** The quiet place the call happens in: a sky with hills in it, and ground underfoot. */
import * as THREE from 'three';
import { VrTheme } from './theme';

const SKY_VERTEX = `varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const SKY_FRAGMENT = `
varying vec3 vDir;
uniform vec3 high, middle, low, far, near;
float ridge(float a, float s){ return sin(a*3.0+s)*0.5 + sin(a*7.0+s*2.3)*0.27 + sin(a*13.0+s*4.1)*0.12; }
void main(){
  vec3 d = normalize(vDir);
  float up = d.y;
  float a = atan(d.x, -d.z);
  vec3 c = mix(low, middle, smoothstep(0.0, 0.26, up));
  c = mix(c, high, smoothstep(0.2, 0.9, up));
  float f = 0.075 + ridge(a, 1.0) * 0.03;
  float n = 0.035 + ridge(a, 4.0) * 0.02;
  float soft = max(fwidth(up), 0.0008);
  c = mix(c, far, 1.0 - smoothstep(f - soft, f + soft, up));
  c = mix(c, near, 1.0 - smoothstep(n - soft, n + soft, up));
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;
const GROUND_VERTEX = `varying vec2 vAt; void main(){ vAt = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const GROUND_FRAGMENT = `
varying vec2 vAt;
uniform vec3 ground, ring, edge;
void main(){
  float r = length(vAt);
  float w = max(fwidth(r), 0.004);
  float line = 0.0;
  for (int i = 1; i <= 3; i++) line = max(line, 1.0 - smoothstep(0.0, w * 1.5, abs(r - float(i) * 1.5) - 0.006));
  vec3 c = mix(ground, ring, line * 0.6);
  gl_FragColor = vec4(mix(c, edge, smoothstep(6.0, 38.0, r)), 1.0);
  #include <colorspace_fragment>
}`;

export class Landscape {
  readonly group = new THREE.Group();
  private readonly sky: THREE.ShaderMaterial;
  private readonly ground: THREE.ShaderMaterial;
  private readonly geometries: THREE.BufferGeometry[];

  constructor() {
    const color = () => ({ value: new THREE.Color() });
    this.sky = new THREE.ShaderMaterial({
      vertexShader: SKY_VERTEX,
      fragmentShader: SKY_FRAGMENT,
      uniforms: { high: color(), middle: color(), low: color(), far: color(), near: color() },
      side: THREE.BackSide,
      depthWrite: false
    });
    this.ground = new THREE.ShaderMaterial({
      vertexShader: GROUND_VERTEX,
      fragmentShader: GROUND_FRAGMENT,
      uniforms: { ground: color(), ring: color(), edge: color() }
    });
    const dome = new THREE.SphereGeometry(45, 48, 24);
    const disc = new THREE.CircleGeometry(40, 64);
    this.geometries = [dome, disc];
    const sky = new THREE.Mesh(dome, this.sky);
    sky.renderOrder = -2;
    const ground = new THREE.Mesh(disc, this.ground);
    ground.rotation.x = -Math.PI / 2;
    ground.renderOrder = -1;
    this.group.add(sky, ground);
  }

  setTheme(theme: VrTheme): void {
    const set = (material: THREE.ShaderMaterial, name: string, value: string) =>
      (material.uniforms[name]!.value as THREE.Color).set(value);
    set(this.sky, 'high', theme.sky[0]);
    set(this.sky, 'middle', theme.sky[1]);
    set(this.sky, 'low', theme.sky[2]);
    set(this.sky, 'far', theme.hills[0]);
    set(this.sky, 'near', theme.hills[1]);
    set(this.ground, 'ground', theme.ground);
    set(this.ground, 'ring', theme.ring);
    set(this.ground, 'edge', theme.hills[1]);
  }

  dispose(): void {
    this.sky.dispose();
    this.ground.dispose();
    for (const geometry of this.geometries) geometry.dispose();
  }
}
