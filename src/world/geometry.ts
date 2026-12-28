import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { air, breathe } from './atmosphere';

/** 随顶点存一个小整数：超高画质给瓦面画淡淡的弧线，让水晶自己发亮；其余画质忽略它 */
export const Matter = { plain: 0, roof: 1, crystal: 2 } as const;
type MatterId = (typeof Matter)[keyof typeof Matter];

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
  return as(geometry, Matter.plain);
};
/** 指定这块几何是什么材料 */
export const as = (geometry: THREE.BufferGeometry, matter: MatterId): THREE.BufferGeometry =>
  geometry.setAttribute('matter', new THREE.BufferAttribute(new Uint8Array(geometry.getAttribute('position').count).fill(matter), 1));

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
const unitBalls = new Map<number, THREE.BufferGeometry>();
/** 细分二十面体很费时，每种细度只做一次，之后都从它复制 */
const ballOf = (detail: number): THREE.BufferGeometry => {
  const unit = unitBalls.get(detail) ?? new THREE.IcosahedronGeometry(1, detail).deleteAttribute('uv');
  unitBalls.set(detail, unit);
  return new THREE.BufferGeometry().copy(unit);
};
const round = (detail: number) => (r: number, color: string, place: Placement = {}) => {
  const [x, y, z] = place.scale ?? [1, 1, 1];
  return paint(ballOf(detail), color, { ...place, scale: [x * r, y * r, z * r] });
};
/** 圆团：细分一级，法线取球面方向，受光是圆的 */
export const blob = round(1);
/** 花瓣一类几厘米的小粒，二十个面就够 */
export const speck = round(0);
/** 会发光的圆面：中心亮，边缘化进本色 */
export const halo = (r: number, color: string, place?: Placement) => {
  const flat = new THREE.RingGeometry(0, r, 28, 6);
  const at = flat.toNonIndexed().getAttribute('position');
  const geometry = paint(flat, color, place);
  const colors = geometry.getAttribute('color');
  for (let i = 0; i < at.count; i += 1) {
    const k = (1 - Math.min(1, Math.hypot(at.getX(i), at.getY(i)) / r)) ** 1.4 * 0.85;
    colors.setXYZ(i, ...([colors.getX(i), colors.getY(i), colors.getZ(i)].map((v) => v + (1 - v) * k) as [number, number, number]));
  }
  return geometry;
};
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
  return as(paint(geometry, color, place), Matter.roof);
};

const jitterOf = (x: number, y: number, z: number): number => {
  const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return n - Math.floor(n);
};
/** 一团树叶：比 blob 细一级，轮廓不规则，下暗上亮 */
export const leaf = (r: number, color: string, place?: Placement): THREE.BufferGeometry => {
  const ball = ballOf(1).scale(r, r, r);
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

/** Chamfered / beveled low-poly box for cozy diorama furniture, props & crates. */
export const beveledBox = (w: number, h: number, d: number, color: string, place?: Placement, bevel = 0.06): THREE.BufferGeometry => {
  const b = Math.min(bevel, w * 0.2, h * 0.2);
  const shape = new THREE.Shape();
  shape.moveTo(-w / 2 + b, -h / 2);
  shape.lineTo(w / 2 - b, -h / 2);
  shape.lineTo(w / 2, -h / 2 + b);
  shape.lineTo(w / 2, h / 2 - b);
  shape.lineTo(w / 2 - b, h / 2);
  shape.lineTo(-w / 2 + b, h / 2);
  shape.lineTo(-w / 2, h / 2 - b);
  shape.lineTo(-w / 2, -h / 2 + b);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: Math.max(0.02, d - b * 2), bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelSegments: 1 });
  geo.center();
  return paint(geo, color, place);
};

const surface = () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0.04 });
/** 角色与小物件共用材质：颜色全部来自顶点色 */
export const flatMaterial = breathe(surface(), { look: 'matter' });
const faceted = () => Object.assign(surface(), { flatShading: true });
/** 人物：切面平整、棱线分明，并保留原色，从柔和的背景里跳出来 */
export const actorMaterial = breathe(faceted(), { look: 'matter', isVivid: true });
/** 披风：布面随风起伏，下摆最明显；里外两面都看得见 */
export const clothMaterial = breathe(Object.assign(faceted(), { side: THREE.DoubleSide }), { look: 'matter', isVivid: true, isCloth: true });
/** 房屋等静态景物：挡住角色时会让开视线 */
export const structureMaterial = breathe(surface(), { isSeeThrough: true, look: 'matter' });
/** 树冠与花草：越高摆得越明显，根部不动，相邻的植物错开节奏 */
export const foliageMaterial = breathe(surface(), { isSeeThrough: true, isSwaying: true, look: 'leaf' });
export const setWind = (seconds: number): void => { air.time.value = seconds; };
/** 夜间发光的窗户与灯罩，强度由昼夜系统统一驱动 */
export const glowMaterial = breathe(new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }), { isSeeThrough: true, isGlowing: true });
