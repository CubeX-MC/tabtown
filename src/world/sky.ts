import * as THREE from 'three';
import { DAY_LENGTH_S } from '../types/world';

/** 天幕：渐变、大而柔的太阳、一层叠一层的云山、银河与极光，全在一个着色器里 */
export const SKY_VERTEX = 'varying vec3 dir; void main(){ dir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }';

/** 云山的层数决定开销：一般画质两层，超高四层 */
export const skyFragment = (banks: number): string => `uniform vec3 top; uniform vec3 horizon; uniform vec3 orb; uniform vec3 orbDir; uniform float night; uniform float rain; uniform float time; uniform float aurora; uniform sampler2D grain;
varying vec3 dir;
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
/* 一座云山在某个方向上有多厚：大起伏定轮廓，圆泡叠出鼓起的边缘 */
float bank(vec3 d, float layer){
  vec2 way = normalize(d.xz), q = way * (1.5 + layer * 0.35 + d.y * 1.6) + vec2(layer * 0.37, layer * 0.71) + time * 0.00035 * (1.0 + layer);
  float tower = smoothstep(0.30, 0.85, textureLod(grain, way * 0.21 + layer * 0.29 + time * 0.0002, 0.0).r);
  float round_ = (1.0 - textureLod(grain, q * 0.36, 0.0).b) * 0.55 + (1.0 - textureLod(grain, q * 0.9, 0.0).b) * 0.28 + textureLod(grain, q * 1.9, 0.0).r * 0.17;
  return (0.03 + (0.30 - layer * 0.045) * tower) * (0.30 + 1.15 * round_) * (1.0 + rain * 0.5) - d.y;
}
void main(){
  vec3 d = normalize(dir); float h = d.y, facing = max(dot(d, orbDir), 0.0), calm = 1.0 - rain * 0.85, dayness = mix(1.0, 0.45, night);
  vec3 color = mix(horizon, mix(horizon, top, 0.62), smoothstep(-0.02, 0.30, h)); color = mix(color, top, smoothstep(0.18, 0.75, h)); color = mix(color, top * 0.80, smoothstep(0.6, 1.0, h));
  vec3 glow = orb * (pow(facing, 4.0) * 0.13 + pow(facing, 24.0) * 0.24 + pow(facing, 220.0) * 0.55) * calm * dayness; color += glow;
  if (night > 0.02 && h > 0.0) {
    float band = exp(-pow(dot(d, normalize(vec3(0.55, 0.42, -0.72))) * 2.6, 2.0)); vec2 m = vec2(atan(d.z, d.x) * 0.9, h * 1.6);
    float dust = textureLod(grain, m * 0.42, 0.0).r * textureLod(grain, m * 1.1 + 0.3, 0.0).g; color += night * band * dust * vec3(0.30, 0.34, 0.58) * calm;
    vec2 cell = floor(m * 150.0); float dice = hash(cell), size = mix(0.16, 0.42, fract(dice * 517.0));
    color += night * calm * step(0.9945 - band * 0.008, dice) * smoothstep(size, 0.0, length(fract(m * 150.0) - 0.5)) * (0.65 + 0.35 * sin(time * 1.3 + dice * 900.0)) * vec3(1.3, 1.35, 1.5) * smoothstep(0.02, 0.2, h);
    if (aurora > 0.01) { vec2 q = d.xz / (h + 0.22); float fold = q.x * 0.35 + (textureLod(grain, q * 0.07 + time * 0.0011, 0.0).r - 0.5) * 1.6, veil = pow(1.0 - abs(fract(fold + 0.5) - 0.5) * 2.0, 4.0);
      color += aurora * night * calm * veil * smoothstep(0.06, 0.24, h) * smoothstep(0.95, 0.3, h) * mix(vec3(0.10, 0.55, 0.42), vec3(0.36, 0.20, 0.55), smoothstep(0.2, 0.75, h)); }
  }
  float disc = smoothstep(mix(0.9972, 0.9984, night), mix(0.9988, 0.9990, night), facing);
  color = mix(color, mix(vec3(2.6, 2.2, 1.6), vec3(1.25, 1.3, 1.4), night), disc * calm);
  // 高空薄云：几笔长而淡的刷痕
  if (h > 0.05) { vec2 q = d.xz / (h + 0.35); float wisp = textureLod(grain, vec2(q.x * 0.10 + q.y * 0.03, q.y * 0.26) + time * 0.0006, 0.0).r * 0.7 + textureLod(grain, vec2(q.x * 0.26, q.y * 0.7) + time * 0.0009, 0.0).g * 0.3;
    color = mix(color, mix(horizon, vec3(1.0), 0.7 * (1.0 - night)) + glow * 0.8, smoothstep(0.50 - rain * 0.2, 0.86, wisp) * smoothstep(0.05, 0.4, h) * mix(0.55, 0.22, night)); }
  // 云山：从远到近，向阳的边缘发亮，底部化进地平线的光里
  vec3 toOrb = orbDir - d * dot(d, orbDir); toOrb /= max(length(toOrb), 0.05); vec3 lean = normalize(d + toOrb * 0.045 + vec3(0.0, 0.03, 0.0));
  vec3 dark = mix(top, horizon, mix(0.42, 0.58, night)) * mix(1.0, 0.8, rain), bright = mix(horizon, vec3(1.0), 0.75 * (1.0 - night)) * mix(1.06, 0.85, rain) + orb * (0.10 + 0.55 * pow(facing, 5.0)) * calm * dayness;
  for (int i = 0; i < ${banks}; i++) {
    float layer = float(i) * ${(4 / banks).toFixed(1)}, thick = bank(d, layer); if (thick < 0.0) continue;
    float lit = smoothstep(-0.035, 0.055, thick - bank(lean, layer)) * 0.75 + 0.25 * smoothstep(0.10, 0.0, thick);
    vec3 body = mix(dark, bright, lit); body = mix(horizon + glow, body, smoothstep(0.0, 0.16, h) * (0.55 + layer * 0.13)); color = mix(color, body, smoothstep(0.0, 0.016, thick) * mix(0.95, 0.75, night));
  }
  color = mix(color, horizon + glow, smoothstep(0.035, -0.02, h));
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
