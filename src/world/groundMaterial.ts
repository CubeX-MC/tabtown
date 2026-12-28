import * as THREE from 'three';
import { breathe } from './atmosphere';
import { ROAD_HALF_WIDTH } from './layout';

/** 石缝随距离淡出，远处不会闪烁；草与石之间的边线带一点自然起伏 */
const PAVING = `
float stoneGap(vec2 cell, float blur){ vec2 e = min(cell, 1.0 - cell); return smoothstep(0.0, 0.055 + blur, min(e.x, e.y)); }
vec4 roadStones(vec2 p, float blur){
  vec2 q = p / vec2(1.05, 0.7); q.x += 0.5 * mod(floor(q.y), 2.0);
  vec2 id = floor(q); return vec4(vec3(0.9 + 0.2 * airHash(id)), stoneGap(fract(q), blur));
}
vec4 plazaStones(vec2 p, float r, float blur){
  float ring = floor(r / 1.05); float count = max(6.0, floor(5.6 * (ring + 0.5)));
  float turn = (atan(p.y, p.x) / 6.2831853 + 0.5) * count + 0.37 * ring;
  return vec4(vec3(0.9 + 0.2 * airHash(vec2(mod(floor(turn), count), ring))), stoneGap(vec2(fract(turn), fract(r / 1.05)), blur));
}
vec3 groundColor(vec2 p, vec2 w, vec3 low, vec3 high, vec3 stoneTint, vec3 surface){
  float plaza = surface.x;
  float blur = clamp(length(fwidth(w)) * 1.6, 0.0, 0.5);
  float gapShow = 1.0 - smoothstep(0.12, 0.45, blur);
  float wobble = (airNoise(w * 1.4) - 0.5) * 0.5 + (airNoise(w * 5.0) - 0.5) * 0.16;
  float r = length(p);
  float inPlaza = smoothstep(0.07, -0.07, r - plaza);
  float edge = min(abs(p.x), abs(p.y)) - ${ROAD_HALF_WIDTH.toFixed(2)} + wobble;
  float inRoad = smoothstep(0.1, -0.1, edge) * (1.0 - inPlaza);
  vec3 grass = grassColor(w, low, high);
  // 沙纹：大波浪叠细波纹，走近才看得清
  float dune = sin((w.x * 0.62 + w.y * 0.95 + airNoise(w * 0.22) * 7.0) * 2.1);
  float ripple = sin((w.x * 0.7 + w.y * 1.2 + airNoise(w * 0.5) * 4.0) * 8.0) * (1.0 - smoothstep(0.05, 0.3, blur));
  grass *= 1.0 + surface.y * (0.035 * dune + 0.07 * ripple);
  // 雪：背风处发蓝，零星闪光
  float drift = airNoise(vec2(w.x * 0.16 + w.y * 0.1, w.y * 0.5 - w.x * 0.2));
  grass = mix(grass, grass * vec3(0.80, 0.90, 1.05), surface.z * smoothstep(0.35, 0.8, drift));
  vec2 fleck = floor(w * 16.0); vec2 dice = fract(sin(vec2(dot(fleck, vec2(127.1, 311.7)), dot(fleck, vec2(269.5, 183.3)))) * 43758.5453);
  grass += surface.z * step(0.975, dice.x) * smoothstep(0.32, 0.12, length(fract(w * 16.0) - 0.25 - dice.y * 0.5)) * 0.4 * gapShow;
  // 贴着石板的草根略暗
  grass *= 0.72 + 0.28 * smoothstep(0.0, 0.8, min(edge, r - plaza));
  vec4 road = roadStones(abs(p.x) < abs(p.y) ? p : p.yx, blur);
  vec4 square = plazaStones(p, r, blur);
  float rim = smoothstep(plaza - 0.95, plaza - 0.9, r);
  float band = abs(r - plaza * 0.62);
  float inset = 1.0 - smoothstep(0.20, 0.26 + blur * 0.3, band);
  vec3 roadTint = mix(stoneTint * 0.7, stoneTint * road.rgb, mix(1.0, road.a, 0.8 * gapShow));
  roadTint *= 0.82 + 0.18 * smoothstep(0.12, 0.26, -edge);
  vec3 slab = mix(stoneTint, vec3(0.60, 0.54, 0.43), 0.45);
  vec3 stone = mix(slab, slab * vec3(0.7, 0.66, 0.63), rim);
  if (inset > 0.0) {
    float sector = atan(p.y, p.x) * (24.0 / 6.2831853);
    float along = abs(fract(sector + 0.5) - 0.5) * r * (6.2831853 / 24.0);
    float diamond = 1.0 - smoothstep(0.13, 0.18 + blur, band + along);
    vec3 tile = mix(vec3(0.12, 0.30, 0.29), vec3(0.97, 0.80, 0.49), diamond * gapShow);
    stone = mix(stone, tile, inset * 0.85);
  }
  vec3 plazaTint = mix(slab * 0.6, stone * square.rgb, mix(1.0, square.a, 0.8 * gapShow));
  float wear = 0.9 + 0.2 * airNoise(w * 0.35);
  return mix(mix(grass, roadTint * wear, inRoad), plazaTint * wear, inPlaza);
}`;

const createGround = (): THREE.MeshLambertMaterial => {
  const material = new THREE.MeshLambertMaterial();
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 low; attribute vec3 high; attribute vec3 stone; attribute vec3 surface; varying vec3 vLow; varying vec3 vHigh; varying vec3 vStone; varying vec3 vSurface; varying vec2 vLocal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLow = low; vHigh = high; vStone = stone; vSurface = surface; vLocal = position.xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', `varying vec3 vLow; varying vec3 vHigh; varying vec3 vStone; varying vec3 vSurface; varying vec2 vLocal;${PAVING}\nvoid main() {`)
      .replace('#include <color_fragment>', 'diffuseColor.rgb = groundColor(vLocal, vAir.xz, vLow, vHigh, vStone, vSurface);');
  };
  return breathe(material);
};
export const groundMaterial = createGround();
