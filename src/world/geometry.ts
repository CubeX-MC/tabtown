import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { air, breathe } from './atmosphere';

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

const jitterOf = (x: number, y: number, z: number): number => {
  const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return n - Math.floor(n);
};
/** 一团树叶：比 blob 细一级，轮廓不规则，下暗上亮 */
export const leaf = (r: number, color: string, place?: Placement): THREE.BufferGeometry => {
  const ball = new THREE.IcosahedronGeometry(r, 1);
  const at = ball.getAttribute('position');
  for (let i = 0; i < at.count; i += 1) {
    const [x, y, z] = [at.getX(i), at.getY(i), at.getZ(i)];
    // 相同位置的顶点取相同的抖动，接缝不会裂开
    const k = 0.84 + 0.3 * jitterOf(Math.round(x * 50), Math.round(y * 50), Math.round(z * 50));
    at.setXYZ(i, x * k, y * k, z * k);
  }
  const heights = Array.from({ length: at.count }, (_, i) => at.getY(i) / r);
  const geometry = paint(ball, color, place);
  return shade(geometry, (i) => 0.72 + 0.4 * (heights[i]! * 0.5 + 0.5));
};

/** 逐顶点乘上明暗 */
export const shade = (geometry: THREE.BufferGeometry, factor: (index: number) => number): THREE.BufferGeometry => {
  const colors = geometry.getAttribute('color');
  for (let i = 0; i < colors.count; i += 1) {
    const k = factor(i);
    colors.setXYZ(i, colors.getX(i) * k, colors.getY(i) * k, colors.getZ(i) * k);
  }
  return geometry;
};
const GROUNDING_M = 0.9;
/** 贴地处压暗一点，东西才像立在地上 */
export const ground = (geometry: THREE.BufferGeometry): THREE.BufferGeometry => {
  const at = geometry.getAttribute('position');
  return shade(geometry, (i) => 0.7 + 0.3 * Math.min(1, Math.max(0, at.getY(i)) / GROUNDING_M));
};

const surface = () => new THREE.MeshPhongMaterial({ vertexColors: true, flatShading: true, shininess: 8, specular: new THREE.Color('#2a2118') });
/** 角色与小物件共用材质：颜色全部来自顶点色 */
export const flatMaterial = breathe(surface());
/** 房屋等静态景物：挡住角色时会让开视线 */
export const structureMaterial = breathe(surface(), { isSeeThrough: true });
/** 树冠与花草：越高摆得越明显，根部不动，相邻的植物错开节奏 */
export const foliageMaterial = breathe(surface(), { isSeeThrough: true, isSwaying: true });
export const setWind = (seconds: number): void => { air.time.value = seconds; };
/** 夜间发光的窗户与灯罩，强度由昼夜系统统一驱动 */
export const glowMaterial = breathe(new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }), { isSeeThrough: true, isGlowing: true });
