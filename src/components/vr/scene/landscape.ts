/** The quiet place the call happens in: a sky with hills in it, and ground underfoot. */
import * as THREE from 'three';
import { VrTheme } from './theme';

const SKY_VERTEX = `varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const SKY_FRAGMENT = `
varying vec3 vDir;
uniform vec3 high, middle, low, far, near;
uniform float stars;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float ridge(float a, float s){ return sin(a*3.0+s)*0.5 + sin(a*7.0+s*2.3)*0.27 + sin(a*13.0+s*4.1)*0.12; }
void main(){
  vec3 d = normalize(vDir);
  float up = d.y;
  float a = atan(d.x, -d.z);
  vec3 c = mix(low, middle, smoothstep(0.0, 0.26, up));
  c = mix(c, high, smoothstep(0.2, 0.9, up));
  // One star at most per cell of a grid on the dome, none near the horizon.
  vec2 cell = vec2(a * 40.0 * max(0.2, cos(asin(up))), up * 60.0);
  vec2 id = floor(cell);
  float star = step(0.95, hash(id)) * (1.0 - smoothstep(0.02, 0.07, length(fract(cell) - 0.5)));
  c += star * stars * smoothstep(0.22, 0.6, up) * (0.35 + 0.65 * hash(id + 7.0));
  float f = 0.075 + ridge(a, 1.0) * 0.03;
  float n = 0.035 + ridge(a, 4.0) * 0.02;
  float soft = max(fwidth(up), 0.0008);
  c = mix(c, far, 1.0 - smoothstep(f - soft, f + soft, up));
  c = mix(c, near, 1.0 - smoothstep(n - soft, n + soft, up));
  // Mist where the hills meet the ground, so there is no hard seam.
  c = mix(c, far, (1.0 - smoothstep(0.0, 0.05, abs(up))) * 0.55);
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
  // Eight bits show these slow gradients as bands without a little noise.
  gl_FragColor.rgb += (hash(gl_FragCoord.xy) - 0.5) / 255.0;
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
  // Lit where the user stands and falling away from there.
  vec3 c = mix(ground * 1.25, ground * 0.7, smoothstep(0.0, 9.0, r));
  c = mix(c, ring, line * 0.45);
  gl_FragColor = vec4(mix(c, edge, smoothstep(5.0, 36.0, r)), 1.0);
  #include <colorspace_fragment>
  gl_FragColor.rgb += (fract(sin(dot(gl_FragCoord.xy, vec2(127.1, 311.7))) * 43758.5453) - 0.5) / 255.0;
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
      uniforms: { high: color(), middle: color(), low: color(), far: color(), near: color(), stars: { value: 0 } },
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

  setTheme(theme: VrTheme, night: boolean): void {
    this.sky.uniforms.stars!.value = night ? 0.8 : 0;
    const set = (material: THREE.ShaderMaterial, name: string, value: string) =>
      (material.uniforms[name]!.value as THREE.Color).set(value);
    set(this.sky, 'high', theme.sky[0]);
    set(this.sky, 'middle', theme.sky[1]);
    set(this.sky, 'low', theme.sky[2]);
    set(this.sky, 'far', theme.hills[0]);
    set(this.sky, 'near', theme.hills[1]);
    set(this.ground, 'ground', theme.ground);
    set(this.ground, 'ring', theme.ring);
    // The mist the sky has at the same height.
    (this.ground.uniforms.edge!.value as THREE.Color).set(theme.hills[1]).lerp(new THREE.Color(theme.hills[0]), 0.55);
  }

  dispose(): void {
    this.sky.dispose();
    this.ground.dispose();
    for (const geometry of this.geometries) geometry.dispose();
  }
}
