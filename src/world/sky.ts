import * as THREE from 'three';
import { DAY_LENGTH_S } from '../types/world';

/** 天幕：渐变、太阳与月亮、云，以及地平线上的远山，全在一个着色器里 */
export const SKY_VERTEX = 'varying vec3 dir; void main(){ dir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }';
export const SKY_FRAGMENT = `uniform vec3 top; uniform vec3 horizon; uniform vec3 orb; uniform vec3 orbDir; uniform float night; uniform float rain; uniform float time;
varying vec3 dir;
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1,0)), f.x), mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ return noise(p) * 0.52 + noise(p * 2.1 + 7.0) * 0.28 + noise(p * 4.3 + 3.0) * 0.14 + noise(p * 8.7) * 0.06; }
float ridge(float a, float seed, float n){ vec2 c = vec2(cos(a), sin(a)); return noise(c * n + seed) * 0.7 + noise(c * n * 2.7 + seed) * 0.3; }
void main(){
  vec3 d = normalize(dir); float h = d.y;
  vec3 color = mix(horizon, top, smoothstep(0.0, 0.55, h));
  float facing = max(dot(d, orbDir), 0.0);
  color += orb * (pow(facing, 8.0) * 0.16 + pow(facing, 60.0) * 0.22) * (1.0 - rain * 0.8) * mix(1.0, 0.35, night);
  float disc = smoothstep(mix(0.99925, 0.9991, night), mix(0.99965, 0.9993, night), facing);
  color = mix(color, mix(vec3(1.0, 0.95, 0.80), vec3(0.93, 0.95, 1.0) * (0.86 + 0.14 * noise(d.xy * 60.0)), night), disc * (1.0 - rain));
  if (h > 0.01) {
    vec2 p = d.xz / (h + 0.16) * 1.15 + time * vec2(0.006, 0.0025);
    float body = fbm(p); float cover = mix(0.53, 0.34, rain);
    float cloud = smoothstep(cover, cover + 0.2, body) * smoothstep(0.02, 0.2, h);
    float lit = clamp(0.62 + (body - fbm(p + orbDir.xz * 0.12)) * 3.2, 0.0, 1.0);
    vec3 shadeSide = mix(top, horizon, 0.62); vec3 litSide = mix(horizon, vec3(1.0), 0.55) + orb * 0.1;
    color = mix(color, mix(shadeSide, mix(litSide, shadeSide * 1.25, night * 0.75), lit), cloud * mix(0.86, 0.55, night));
  }
  float a = atan(d.z, d.x);
  float far = 0.035 + 0.085 * ridge(a, 3.0, 2.4); float near = 0.008 + 0.055 * ridge(a, 11.0, 4.2);
  vec3 haze = mix(horizon, top, 0.42);
  color = mix(color, mix(horizon, haze, 0.55), smoothstep(0.003, -0.003, h - far));
  color = mix(color, mix(horizon, haze * vec3(0.78, 0.95, 0.80), 0.62), smoothstep(0.002, -0.002, h - near));
  color = mix(color, horizon, smoothstep(0.02, -0.01, h));
  gl_FragColor = vec4(color, 1.0);
  #include <colorspace_fragment>
}`;

const SUNSET = 0.62;
const SUNRISE = 0.92;
const TWILIGHT = 0.035;
/** 影子不要拖得太长 */
const MIN_HEIGHT = 0.34;

export interface Orb {
  /** 从地面指向太阳或月亮 */
  dir: THREE.Vector3;
  isMoon: boolean;
  /** 日月交接时光线先收后放，方向切换就看不出来 */
  strength: number;
}

export const orbAt = (seconds: number, out: Orb): Orb => {
  const f = (seconds % DAY_LENGTH_S) / DAY_LENGTH_S;
  const isMoon = f >= SUNSET && f < SUNRISE;
  const along = isMoon ? (f - SUNSET) / (SUNRISE - SUNSET) : ((f + 1 - SUNRISE) % 1) / (1 - SUNRISE + SUNSET);
  const angle = along * Math.PI;
  out.dir.set(Math.cos(angle), Math.sin(angle) * 0.9 + 0.04, 0.72).normalize();
  out.isMoon = isMoon;
  const edge = Math.min(Math.abs(f - SUNSET), Math.abs(f - SUNRISE));
  out.strength = THREE.MathUtils.smoothstep(edge, 0, TWILIGHT);
  return out;
};
/** 投影用的方向：太阳贴着地平线时也保持一定高度 */
export const lightDirection = (dir: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 => out.set(dir.x, Math.max(dir.y, MIN_HEIGHT), dir.z).normalize();
