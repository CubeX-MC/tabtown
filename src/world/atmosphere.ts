import * as THREE from 'three';
import { grainTexture } from './noiseTexture';
import { GLINT, MATTER, RICH_FOG, RICH_PARS, softShadow, TRANSLUCENT } from './richShading';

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
  skyTop: { value: new THREE.Color() },
  skyHorizon: { value: new THREE.Color() },
  /** 太阳或月亮的颜色与方向 */
  orbTint: { value: new THREE.Color() },
  orbWay: { value: new THREE.Vector3(0, 1, 0) },
  /** 地面有多湿 0..1，雨停后慢慢干 */
  wet: { value: 0 },
  /** 只有后期管线绘制时为 1：此时湿面与水面在透明度里留下记号 */
  mirrorMark: { value: 0 },
};
/** 投影的那盏光，后期据它的阴影贴图画光束 */
export const sunlight: { current: THREE.DirectionalLight | null } = { current: null };
/** 当前画布是否编译超高画质的着色；每换一次画质，画布与着色器都会重建 */
const finish = { isRich: false };
export const setFinish = (isRich: boolean): void => { finish.isRich = isRich; };
export const isRichFinish = (): boolean => finish.isRich;

const NOISE = `
float airHash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float airNoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(airHash(i), airHash(i + vec2(1,0)), f.x), mix(airHash(i + vec2(0,1)), airHash(i + vec2(1,1)), f.x), f.y); }`;

/** 草浪：一阵阵风把亮色推过整片草地，地面与草丛同步 */
const GRASS_COLOR = `
vec3 grassColor(vec2 w, vec3 low, vec3 high){
  vec3 c = mix(low, high, 0.15 + 0.85 * airNoise(w * 0.055));
  float gust = smoothstep(0.52, 0.86, airNoise(vec2(w.x * 0.075 + w.y * 0.03 - airTime * 0.24, w.y * 0.05 - airTime * 0.07)));
  return c * (0.95 + 0.1 * airNoise(w * 0.4)) * (1.0 + gust * vec3(0.36, 0.33, 0.22));
}`;
/** 全场景统一的绘本温润配色：保留自然饱和度与层次，暗部微染天色不发灰 */
const PASTEL = `
vec3 pastel(vec3 c){ return mix(vec3(dot(c, vec3(0.3, 0.59, 0.11))), c, 0.94) * 0.98 + vec3(0.008, 0.010, 0.016); }`;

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
  return sum * lampPower * vec3(2.45, 1.68, 0.84);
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
  /** 人物保留原色，好从柔和的背景里跳出来 */
  isVivid?: boolean;
  /** 布料：上端固定，越往下飘得越开 */
  isCloth?: boolean;
  /** 超高画质下怎么受光：按材料、按草叶，或由材质自己给出 ownGloss 与 ownMirror */
  look?: 'matter' | 'leaf' | 'blade' | 'own';
}

const SWAY = `
  vec3 rooted = (modelMatrix * vec4(position, 1.0)).xyz;
  float sway = smoothstep(0.1, 4.0, rooted.y) * 0.09 + min(max(rooted.y, 0.0), 0.5) * 0.03;
  transformed.x += sin(airTime * 1.3 + rooted.x * 0.35 + rooted.z * 0.2) * sway;
  transformed.z += cos(airTime + rooted.z * 0.35) * sway * 0.6;`;

const DRAPE = `
  { float drape = clamp(-position.y * 1.15, 0.0, 1.0); drape *= drape; float beat = airTime * 2.7 + modelMatrix[3].x * 1.3 + modelMatrix[3].z * 0.9;
    transformed.z -= (sin(beat - position.y * 4.5 + position.x * 5.0) * 0.05 + 0.02) * drape; transformed.x += sin(beat * 0.7 + position.y * 3.0) * 0.03 * drape; }`;

export const airUniforms = {
  airTime: air.time, lampPower: air.lampPower, lamps: air.lamps, lampCount: air.lampCount, cloudAmount: air.cloud, airFocus: air.focus, airRoom: air.room,
};

type Shader = Parameters<THREE.Material['onBeforeCompile']>[0];

/** 超高画质：在同一份着色器里再加柔影、光边、透光与随方向变色的雾 */
const enrich = (shader: Shader, look: NonNullable<AirOptions['look']>): void => {
  Object.assign(shader.uniforms, {
    airGrain: { value: grainTexture() }, skyTop: air.skyTop, skyHorizon: air.skyHorizon, orbTint: air.orbTint, orbWay: air.orbWay, airWet: air.wet, mirrorMark: air.mirrorMark,
  });
  const isLeafy = look === 'leaf' || look === 'blade';
  const hasMatter = look === 'matter';
  if (hasMatter) {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float matter; varying float vMatter; varying vec3 vOwn;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMatter = matter; vOwn = position;');
  }
  const gloss = isLeafy ? '0.12' : 'ownGloss';
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>${RICH_PARS}${hasMatter ? MATTER : look === 'own' ? 'float ownGloss; float ownMirror;' : ''}`)
    .replace('#include <shadowmap_pars_fragment>', `${THREE.ShaderChunk.shadowmap_pars_fragment.replace('float getShadow(', 'float getHardShadow(')}${softShadow(!isLeafy)}`)
    .replace('#include <opaque_fragment>', `${look === 'blade' ? '' : GLINT(gloss)}${isLeafy ? TRANSLUCENT(look === 'blade' ? 'vTip' : '1.0') : ''}\n#include <opaque_fragment>${look === 'own' ? '\nif (ownMirror > 0.03) gl_FragColor.a = mix(gl_FragColor.a, -ownMirror, mirrorMark);' : ''}`)
    .replace('#include <fog_fragment>', RICH_FOG);
  if (hasMatter) shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = matterColor(diffuseColor.rgb);');
};

/** 让一种受光材质接上共用的空气 */
export const breathe = <T extends THREE.Material>(material: T, { isSeeThrough = false, isSwaying = false, isGlowing = false, isVivid = false, isCloth = false, look }: AirOptions = {}): T => {
  const before = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    if (finish.isRich && look) enrich(shader, look);
    Object.assign(shader.uniforms, airUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vAir; uniform float airTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>${isSwaying ? SWAY : isCloth ? DRAPE : ''}`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 airAt = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          airAt = instanceMatrix * airAt;
        #endif
        vAir = (modelMatrix * airAt).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${NOISE}${LIGHT}${GRASS_COLOR}${PASTEL}`)
      .replace('#include <alphatest_fragment>', `${isGlowing || isVivid ? '' : 'diffuseColor.rgb = pastel(diffuseColor.rgb);\n'}#include <alphatest_fragment>`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>${isSeeThrough ? SEE_THROUGH : ''}`)
      .replace('#include <opaque_fragment>', isGlowing ? '#include <opaque_fragment>' : `
        vec3 airNormal = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
        outgoingLight = outgoingLight * cloudShade(vAir.xz) + diffuseColor.rgb * lampLight(vAir, airNormal);
        #include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => `air:${finish.isRich}:${look}:${isSeeThrough}:${isSwaying}:${isGlowing}:${isVivid}:${isCloth}:${before.toString().length}`;
  return material;
};
