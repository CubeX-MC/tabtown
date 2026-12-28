import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** 把多个着色几何体合并为一个，单区块静态场景只需 1–2 次绘制调用。 */

interface Placement {
  at?: readonly [number, number, number];
  rot?: readonly [number, number, number];
  scale?: readonly [number, number, number];
}

const tmpColor = new THREE.Color();

export const paint = (source: THREE.BufferGeometry, color: string, place: Placement = {}): THREE.BufferGeometry => {
  const geometry = source.index ? source.toNonIndexed() : source;
  if (geometry !== source) source.dispose();
  geometry.deleteAttribute('uv');
  const matrix = new THREE.Matrix4().compose(
    new THREE.Vector3(...(place.at ?? [0, 0, 0])),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...(place.rot ?? [0, 0, 0]))),
    new THREE.Vector3(...(place.scale ?? [1, 1, 1])),
  );
  geometry.applyMatrix4(matrix);
  tmpColor.set(color);
  const count = geometry.getAttribute('position').count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) tmpColor.toArray(colors, i * 3);
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
};

export const mergeParts = (parts: THREE.BufferGeometry[]): THREE.BufferGeometry => {
  if (!parts.length) return new THREE.BufferGeometry();
  const merged = mergeGeometries(parts);
  parts.forEach((p) => p.dispose());
  if (!merged) throw new Error('几何体合并失败：属性不一致');
  return merged;
};

export const box = (w: number, h: number, d: number, color: string, place?: Placement) =>
  paint(new THREE.BoxGeometry(w, h, d), color, place);
export const cylinder = (top: number, bottom: number, h: number, sides: number, color: string, place?: Placement) =>
  paint(new THREE.CylinderGeometry(top, bottom, h, sides), color, place);
export const cone = (r: number, h: number, sides: number, color: string, place?: Placement) =>
  paint(new THREE.ConeGeometry(r, h, sides), color, place);
export const blob = (r: number, color: string, place?: Placement) =>
  paint(new THREE.IcosahedronGeometry(r, 0), color, place);
export const disc = (r: number, sides: number, color: string, y: number) =>
  paint(new THREE.CircleGeometry(r, sides), color, { at: [0, y, 0], rot: [-Math.PI / 2, 0, 0] });

/** 双坡屋顶（三棱柱），屋脊沿 X 轴 */
export const gable = (w: number, h: number, d: number, color: string, place?: Placement) => {
  const shape = new THREE.Shape([
    new THREE.Vector2(-d / 2, 0),
    new THREE.Vector2(d / 2, 0),
    new THREE.Vector2(0, h),
  ]);
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: w, bevelEnabled: false });
  geometry.translate(0, 0, -w / 2);
  geometry.rotateY(Math.PI / 2);
  return paint(geometry, color, place);
};

/** 全场景共用材质：颜色全部来自顶点色 */
export const flatMaterial = new THREE.MeshPhongMaterial({ vertexColors: true, flatShading: true, shininess: 8, specular: new THREE.Color('#2a2118') });
const wind = { value: 0 };
export const setWind = (seconds: number): void => { wind.value = seconds; };
/** 树冠与花草：越高摆得越明显，根部不动，相邻的植物错开节奏 */
export const foliageMaterial = flatMaterial.clone();
foliageMaterial.onBeforeCompile = (shader) => {
  shader.uniforms.wind = wind;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nuniform float wind;')
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      vec3 rooted = (modelMatrix * vec4(position, 1.0)).xyz;
      float sway = smoothstep(0.1, 4.0, rooted.y) * 0.09 + min(rooted.y, 0.5) * 0.03;
      transformed.x += sin(wind * 1.3 + rooted.x * 0.35 + rooted.z * 0.2) * sway;
      transformed.z += cos(wind * 1.0 + rooted.z * 0.35) * sway * 0.6;`);
};
/** 夜间发光的窗户与灯罩，强度由昼夜系统统一驱动 */
export const glowMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
