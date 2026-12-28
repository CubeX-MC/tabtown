import * as THREE from 'three';
import { paint } from './geometry';

/** 人物专用的简约建模：每个部位只用几块大平面，靠整块的轮廓说话 */
export type Part = THREE.BufferGeometry;
export type Vec = readonly [number, number, number];
/** 一层横截面：高度、半宽、半厚，以及前后偏移 */
export type Ring = readonly [y: number, w: number, d: number, z?: number, x?: number];

const CHAMFER = 0.28;
/** 切掉四角的长方形，正面与侧面各是一整块平面；chamfer 为 0 就是四棱柱 */
const outline = ([y, w, d, z = 0, x = 0]: Ring, chamfer: number): THREE.Vector3[] => {
  const [a, b] = [w * (1 - chamfer), d * (1 - chamfer)];
  const square = [[w, d], [w, -d], [-w, -d], [-w, d]] as const;
  return (chamfer === 0 ? square : [[a, d], [w, b], [w, -b], [a, -d], [-a, -d], [-w, -b], [-w, b], [-a, d]] as const).map(([px, pz]) => new THREE.Vector3(px + x, y, pz + z));
};
export const meshOf = (points: readonly THREE.Vector3[], color: string): Part => {
  const geometry = new THREE.BufferGeometry().setFromPoints(points as THREE.Vector3[]);
  geometry.computeVertexNormals();
  return paint(geometry, color);
};
/** 把几层横截面从下往上蒙成一个封闭的形体 */
export const loft = (rings: readonly Ring[], color: string, chamfer = CHAMFER): Part => {
  const loops = rings.map((ring) => outline(ring, chamfer));
  const sides = loops.slice(1).flatMap((upper, i) => {
    const lower = loops[i]!;
    return lower.flatMap((p, k) => {
      const n = (k + 1) % lower.length;
      return [p, lower[n]!, upper[n]!, p, upper[n]!, upper[k]!];
    });
  });
  const lid = (loop: readonly THREE.Vector3[], isTop: boolean) => loop.slice(1, -1).flatMap((p, i) => (isTop ? [loop[0]!, p, loop[i + 2]!] : [loop[0]!, loop[i + 2]!, p]));
  return meshOf([...sides, ...lid(loops[0]!, false), ...lid(loops.at(-1)!, true)], color);
};
/** 一片尖角：从根部到尖端的菱形长条，头发、羽毛与飘带都用它 */
export const shard = (from: Vec, to: Vec, width: number, color: string, { thick = 0.55, belly = 0.35, root = 0.6 } = {}): Part => {
  const [a, b] = [new THREE.Vector3(...from), new THREE.Vector3(...to)];
  const way = b.clone().sub(a);
  const side = new THREE.Vector3(way.z, 0, -way.x);
  if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
  side.normalize();
  const out = new THREE.Vector3().crossVectors(way, side).normalize();
  const cross = (t: number, k: number) => [[1, 0], [0, 1], [-1, 0], [0, -1]].map(([u, v]) => a.clone().addScaledVector(way, t).addScaledVector(side, u! * width * k).addScaledVector(out, v! * width * k * thick));
  const [low, mid] = [cross(0, root), cross(belly, 1)];
  const faces = [0, 1, 2, 3].flatMap((k) => {
    const n = (k + 1) % 4;
    return [low[k]!, low[n]!, mid[n]!, low[k]!, mid[n]!, mid[k]!, mid[k]!, mid[n]!, b, a, low[n]!, low[k]!];
  });
  return meshOf(faces, color);
};
/** 贴在表面的一块平片：给出轮廓点，按扇形铺开，自动翻到朝前的一面 */
export const panel = (points: readonly Vec[], color: string, { isDouble = false } = {}): Part => {
  const at = points.map((p) => new THREE.Vector3(...p));
  // 只看正面投影的有向面积，轮廓略微内凹也不会判反
  const area = at.reduce((sum, p, i) => sum + p.x * at[(i + 1) % at.length]!.y - at[(i + 1) % at.length]!.x * p.y, 0);
  const front = area >= 0 ? at : [...at].reverse();
  const fan = (loop: readonly THREE.Vector3[]) => loop.slice(1, -1).flatMap((p, i) => [loop[0]!, p, loop[i + 2]!]);
  return meshOf(isDouble ? [...fan(front), ...fan([...front].reverse())] : fan(front), color);
};
/** 某个高度上正面平面的前后位置 */
export const frontOf = (rings: readonly Ring[]) => (y: number): number => {
  const next = Math.max(1, rings.findIndex((r) => r[0] >= y));
  const [low, high] = [rings[next - 1]!, rings[next]!];
  const k = Math.min(1, Math.max(0, (y - low[0]) / (high[0] - low[0])));
  return (low[2] + (low[3] ?? 0)) * (1 - k) + (high[2] + (high[3] ?? 0)) * k;
};
/** 一行布边：高度、左右两端 */
export type Hem = readonly [y: number, left: number, right: number];
const LIFT_M = 0.007;
/** 沿身体正面铺一条布：遇到身体的折线就跟着折，不会陷进去 */
export const strip = (rows: readonly Hem[], rings: readonly Ring[], color: string, lift = LIFT_M): Part => {
  const front = frontOf(rings);
  const at = (y: number): Hem => {
    const i = Math.max(1, rows.findIndex((r) => r[0] <= y));
    const [a, b] = [rows[i - 1]!, rows[i]!];
    const k = (a[0] - y) / (a[0] - b[0]);
    return [y, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  };
  const [top, bottom] = [rows[0]![0], rows.at(-1)![0]];
  const bends = rings.map((r) => r[0]).filter((y) => y < top && y > bottom && !rows.some((r) => r[0] === y)).map(at);
  const all = [...rows, ...bends].sort((a, b) => b[0] - a[0]).map(([y, l, r]) => [new THREE.Vector3(l, y, front(y) + lift), new THREE.Vector3(r, y, front(y) + lift)] as const);
  return meshOf(all.slice(1).flatMap(([l, r], i) => [all[i]![0], l, r, all[i]![0], r, all[i]![1]]), color);
};
export const mirror = (build: (side: 1 | -1) => Part[]): Part[] => [...build(1), ...build(-1)];
/** 宝石般的小块 */
export const gem = (r: number, color: string, at: Vec, scale: Vec = [1, 1, 1]): Part => paint(new THREE.OctahedronGeometry(r, 0), color, { at, scale });

const [SKY_GAIN, SIDE_GAIN, BACK_GAIN] = [0.09, 0.05, 0.05];
/** 只按朝向给每块平面一点明暗：朝上略亮、背面略暗，同一平面上颜色完全一致 */
export const cut = (geometry: Part): Part => {
  const [normal, colors, at] = [new THREE.Vector3(), geometry.getAttribute('color'), geometry.getAttribute('position')];
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i < at.count; i += 3) {
    a.fromBufferAttribute(at, i); b.fromBufferAttribute(at, i + 1).sub(a); c.fromBufferAttribute(at, i + 2).sub(a);
    normal.crossVectors(b, c).normalize();
    const k = 1 + normal.y * SKY_GAIN + normal.x * SIDE_GAIN - Math.max(0, -normal.z) * BACK_GAIN;
    for (let n = i; n < i + 3; n += 1) colors.setXYZ(n, colors.getX(n) * k, colors.getY(n) * k, colors.getZ(n) * k);
  }
  return geometry;
};
