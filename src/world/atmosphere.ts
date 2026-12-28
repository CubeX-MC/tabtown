import * as THREE from 'three';

/**
 * 全场景共用的“空气”：路灯照明、云影、遮挡让位、风。
 * 都在现有材质的着色器里算完，不增加渲染通道，也不增加真实光源。
 */
export const MAX_LAMPS = 14;

export const air = {
  time: { value: 0 },
  /** 夜的程度 0..1 */
  night: { value: 0 },
  /** 灯光强度：夜里为 1，白天只有屋里亮着 */
  lampPower: { value: 0 },
  /** xyz 为位置，w 为照明半径 */
  lamps: { value: Array.from({ length: MAX_LAMPS }, () => new THREE.Vector4(0, -99, 0, 1)) },
  lampCount: { value: 0 },
  cloud: { value: 0 },
  /** 镜头关注点；w 为 1 时，挡在镜头与角色之间的房屋与树会变成网点 */
  focus: { value: new THREE.Vector4(0, 1, 0, 0) },
  /** 角色所在房间：中心 xz 与半宽；w < 0 表示不在屋里 */
  room: { value: new THREE.Vector4(0, 0, -1, -1) },
};

const NOISE = `
float airHash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float airNoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(airHash(i), airHash(i + vec2(1,0)), f.x), mix(airHash(i + vec2(0,1)), airHash(i + vec2(1,1)), f.x), f.y); }`;

const GRASS_COLOR = `
vec3 grassColor(vec2 w, vec3 low, vec3 high){
  float broad = airNoise(w * 0.09), fine = airNoise(w * 0.7);
  vec3 c = mix(low, high, broad);
  return c * (0.88 + 0.24 * fine);
}`;

const LIGHT = `
uniform float airTime; uniform float lampPower; uniform vec4 lamps[${MAX_LAMPS}]; uniform int lampCount; uniform float cloudAmount;
uniform vec4 airFocus; uniform vec4 airRoom;
varying vec3 vAir;
vec3 lampLight(vec3 p, vec3 n){
  vec3 sum = vec3(0.0);
  if (lampPower < 0.01) return sum;
  for (int i = 0; i < ${MAX_LAMPS}; i++) {
    if (i >= lampCount) break;
    vec3 d = lamps[i].xyz - p; float len = length(d);
    float a = clamp(1.0 - len / lamps[i].w, 0.0, 1.0);
    sum += a * a * (0.3 + 0.7 * max(dot(n, d / max(len, 0.01)), 0.0));
  }
  return sum * lampPower * vec3(2.6, 1.55, 0.62);
}
float cloudShade(vec2 p){
  if (cloudAmount < 0.01) return 1.0;
  float c = airNoise(p * 0.035 + airTime * vec2(0.035, 0.02)) * 0.65 + airNoise(p * 0.08 + airTime * vec2(0.05, 0.01)) * 0.35;
  return 1.0 - cloudAmount * smoothstep(0.5, 0.72, c);
}`;

/** 离镜头越近、越挡在角色前面，被打掉的网点越多；角色所在房间的屋顶整个掀开 */
const SEE_THROUGH = `
  if (airFocus.w > 0.5) {
    if (airRoom.w > 0.0 && abs(vAir.x - airRoom.x) < airRoom.z + 0.9 && abs(vAir.z - airRoom.y) < airRoom.w + 0.9 && vAir.y > 2.75) discard;
    vec3 toFocus = airFocus.xyz - cameraPosition; float reach = length(toFocus); vec3 dir = toFocus / max(reach, 0.01);
    vec3 rel = vAir - cameraPosition; float along = dot(rel, dir);
    if (along < reach - 0.9 && vAir.y > 0.5) {
      float side = length(rel - dir * along) / (0.55 + 1.3 * clamp(along / reach, 0.0, 1.0));
      float keep = smoothstep(0.75, 1.35, side);
      vec2 cell = mod(floor(gl_FragCoord.xy), 4.0);
      float order = mod(cell.x * 5.0 + cell.y * 7.0 + cell.x * cell.y * 3.0, 16.0) / 16.0;
      if (order >= keep) discard;
    }
  }`;

export interface AirOptions {
  isSeeThrough?: boolean;
  isSwaying?: boolean;
  /** 自己发光的东西不再叠加灯光与云影 */
  isGlowing?: boolean;
}

const SWAY = `
  vec3 rooted = (modelMatrix * vec4(position, 1.0)).xyz;
  float sway = smoothstep(0.1, 4.0, rooted.y) * 0.09 + min(max(rooted.y, 0.0), 0.5) * 0.03;
  transformed.x += sin(airTime * 1.3 + rooted.x * 0.35 + rooted.z * 0.2) * sway;
  transformed.z += cos(airTime + rooted.z * 0.35) * sway * 0.6;`;

export const airUniforms = {
  airTime: air.time, lampPower: air.lampPower, lamps: air.lamps, lampCount: air.lampCount, cloudAmount: air.cloud, airFocus: air.focus, airRoom: air.room,
};

/** 让一种受光材质接上共用的空气 */
export const breathe = <T extends THREE.Material>(material: T, { isSeeThrough = false, isSwaying = false, isGlowing = false }: AirOptions = {}): T => {
  const before = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    Object.assign(shader.uniforms, airUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vAir; uniform float airTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>${isSwaying ? SWAY : ''}`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 airAt = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          airAt = instanceMatrix * airAt;
        #endif
        vAir = (modelMatrix * airAt).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${NOISE}${GRASS_COLOR}${LIGHT}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>${isSeeThrough ? SEE_THROUGH : ''}`)
      .replace('#include <opaque_fragment>', isGlowing ? '#include <opaque_fragment>' : `
        vec3 airNormal = normalize(cross(dFdx(vAir), dFdy(vAir)));
        outgoingLight = outgoingLight * cloudShade(vAir.xz) + diffuseColor.rgb * lampLight(vAir, airNormal);
        #include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => `air:${isSeeThrough}:${isSwaying}:${isGlowing}:${before.toString().length}`;
  return material;
};
