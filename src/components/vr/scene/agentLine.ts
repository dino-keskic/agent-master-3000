/**
 * The agent, as a line of light. Its colour says whose turn it is and its
 * ripple follows the voice; a pulse runs along it when something has finished.
 */
import * as THREE from 'three';
import { LineMood } from '../../../../shared/vr/call';
import { VrTheme } from './theme';

const VERTEX = `varying vec2 vAt; void main(){ vAt = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const FRAGMENT = `
varying vec2 vAt;
uniform vec3 tint, news;
uniform float time, swell, pulse, strength;
void main(){
  float x = vAt.x * 2.0 - 1.0;
  float hold = pow(max(0.0, 1.0 - x * x), 1.5);
  float wave = sin(x * 9.0 - time * 3.1) * 0.55 + sin(x * 17.0 + time * 4.3) * 0.3 + sin(x * 31.0 - time * 6.7) * 0.15;
  float d = abs((vAt.y * 2.0 - 1.0) - wave * hold * swell * 0.62);
  float core = 1.0 - smoothstep(0.022, 0.05, d);
  float glow = exp(-d * 11.0) * strength;
  float ends = smoothstep(1.0, 0.8, abs(x));
  float run = exp(-pow((x - (pulse * 2.6 - 1.3)) * 5.0, 2.0)) * step(0.001, pulse);
  gl_FragColor = vec4(mix(tint, news, run), clamp(core + glow * (1.0 + run), 0.0, 1.0) * ends);
  #include <colorspace_fragment>
}`;

const PULSE_SECONDS = 1.6;

export class AgentLine {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private mood: LineMood = 'off';
  private theme?: VrTheme;
  private level = 0;
  private swell = 0;
  private pulseLeft = 0;

  constructor(private readonly still: boolean) {
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1.5, 0.2),
      new THREE.ShaderMaterial({
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        uniforms: {
          tint: { value: new THREE.Color() },
          news: { value: new THREE.Color() },
          time: { value: 0 },
          swell: { value: 0 },
          pulse: { value: 0 },
          strength: { value: 0.4 }
        },
        transparent: true,
        depthWrite: false
      })
    );
    this.mesh.raycast = () => {};
  }

  setTheme(theme: VrTheme, night: boolean): void {
    this.theme = theme;
    this.uniform('news').set(theme.news);
    this.mesh.material.uniforms.strength!.value = night ? 0.6 : 0.32;
  }

  setMood(mood: LineMood): void {
    this.mood = mood;
  }

  setLevel(level: number): void {
    this.level = level;
  }

  celebrate(): void {
    this.pulseLeft = PULSE_SECONDS;
  }

  update(delta: number, seconds: number): void {
    if (!this.theme) return;
    const { uniforms } = this.mesh.material;
    const rest = this.mood === 'muted' || this.mood === 'off' ? 0 : 0.05;
    const wanted =
      this.mood === 'hearing' || this.mood === 'listening'
        ? Math.max(rest, Math.min(1, this.level * 1.3))
        : this.mood === 'speaking'
          ? 0.35 + 0.25 * Math.abs(Math.sin(seconds * 5.2) * Math.sin(seconds * 1.9))
          : this.mood === 'working'
            ? 0.12 + 0.05 * Math.sin(seconds * 2.4)
            : rest;
    this.swell += (wanted - this.swell) * Math.min(1, delta * 12);
    uniforms.swell!.value = this.still ? 0.12 : this.swell;
    if (!this.still) uniforms.time!.value = seconds;
    this.uniform('tint').lerp(new THREE.Color(this.theme.line[this.mood]), Math.min(1, delta * 8));
    this.pulseLeft = Math.max(0, this.pulseLeft - delta);
    uniforms.pulse!.value = this.pulseLeft > 0 ? 1 - this.pulseLeft / PULSE_SECONDS : 0;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }

  private uniform(name: 'tint' | 'news'): THREE.Color {
    return this.mesh.material.uniforms[name]!.value as THREE.Color;
  }
}
