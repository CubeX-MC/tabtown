import { VOXEL_SIZE, voxelIndex } from './voxel';

export interface GridCell { x: number; y: number; z: number }
export interface VoxelHit {
  /** 命中的实心格；直接点在地面上时为 null */
  solid: GridCell | null;
  /** 命中面外侧的空格，新方块放在这里；贴着地块边界时为 null */
  empty: GridCell | null;
  /** 命中面的朝向 */
  normal: GridCell;
}
type Axis = 'x' | 'y' | 'z';
const AXES: readonly Axis[] = ['x', 'y', 'z'];
const UP: GridCell = { x: 0, y: 1, z: 0 };
const MAX_STEPS = VOXEL_SIZE * 4;

export const isInPlot = ({ x, y, z }: GridCell): boolean => [x, y, z].every((v) => v >= 0 && v < VOXEL_SIZE);
export const addCells = (a: GridCell, b: GridCell): GridCell => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });

/** 射线与地块包围盒的进入距离及进入的面；不相交返回 null */
const enterBox = (origin: GridCell, dir: GridCell): { at: number; axis: Axis | null } | null => {
  let near = 0;
  let far = Infinity;
  let axis: Axis | null = null;
  for (const a of AXES) {
    if (Math.abs(dir[a]) < 1e-9) {
      if (origin[a] < 0 || origin[a] > VOXEL_SIZE) return null;
      continue;
    }
    const [t1, t2] = [-origin[a] / dir[a], (VOXEL_SIZE - origin[a]) / dir[a]];
    if (Math.min(t1, t2) > near) [near, axis] = [Math.min(t1, t2), a];
    far = Math.min(far, Math.max(t1, t2));
  }
  return near <= far ? { at: near, axis } : null;
};

/** 沿视线逐格前进，找到第一个实心方块的那一面；没有方块时落到地面。坐标以地块最小角为原点 */
export const pickVoxel = (cells: Uint8Array, origin: GridCell, dir: GridCell): VoxelHit | null => {
  const entry = enterBox(origin, dir);
  if (!entry) return null;
  const start = (a: Axis) => Math.min(VOXEL_SIZE - 1, Math.max(0, Math.floor(origin[a] + dir[a] * entry.at + dir[a] * 1e-6)));
  const cell = { x: start('x'), y: start('y'), z: start('z') };
  const step = (a: Axis) => Math.sign(dir[a]);
  const boundary = (a: Axis) => (dir[a] === 0 ? Infinity : (cell[a] + (dir[a] > 0 ? 1 : 0) - origin[a]) / dir[a]);
  let normal: GridCell = entry.axis ? { x: 0, y: 0, z: 0, [entry.axis]: -step(entry.axis) } : UP;
  for (let i = 0; i < MAX_STEPS; i += 1) {
    if (cells[voxelIndex(cell.x, cell.y, cell.z)]) {
      const outside = addCells(cell, normal);
      return { solid: { ...cell }, empty: isInPlot(outside) ? outside : null, normal };
    }
    const axis = AXES.reduce((best, a) => (boundary(a) < boundary(best) ? a : best));
    if (axis === 'y' && dir.y < 0 && cell.y === 0) return { solid: null, empty: { ...cell }, normal: UP };
    cell[axis] += step(axis);
    normal = { x: 0, y: 0, z: 0, [axis]: -step(axis) };
    if (!isInPlot(cell)) return null;
  }
  return null;
};

/** 与起点同一平面、彼此相连的格子，由近及远；用于一次铺满或拆掉一整面 */
export const floodPlane = (from: GridCell, normal: GridCell, accepts: (cell: GridCell) => boolean, limit: number): GridCell[] => {
  const spans = AXES.filter((a) => normal[a] === 0);
  const steps = spans.flatMap((a) => [1, -1].map((s) => ({ x: 0, y: 0, z: 0, [a]: s }) as GridCell));
  const keyOf = ({ x, y, z }: GridCell) => voxelIndex(x, y, z);
  if (!isInPlot(from) || !accepts(from)) return [];
  const found = [from];
  const seen = new Set([keyOf(from)]);
  for (let i = 0; i < found.length && found.length < limit; i += 1) {
    for (const next of steps.map((s) => addCells(found[i]!, s))) {
      if (found.length >= limit || !isInPlot(next) || seen.has(keyOf(next)) || !accepts(next)) continue;
      seen.add(keyOf(next));
      found.push(next);
    }
  }
  return found;
};

/** 视线落在起手那一面上的哪一格；placing 时取面外侧的格子，否则取内侧 */
export const cellOnFace = (face: VoxelHit, isPlacing: boolean, origin: GridCell, dir: GridCell): GridCell | null => {
  const anchor = isPlacing ? face.empty : face.solid;
  const axis = AXES.find((a) => face.normal[a] !== 0)!;
  if (!anchor || Math.abs(dir[axis]) < 1e-6) return null;
  const isOutward = face.normal[axis] > 0;
  const plane = anchor[axis] + Number(isPlacing ? !isOutward : isOutward);
  const t = (plane - origin[axis]) / dir[axis];
  if (t <= 0) return null;
  const at = (a: Axis) => (a === axis ? anchor[a] : Math.floor(origin[a] + dir[a] * t));
  const cell = { x: at('x'), y: at('y'), z: at('z') };
  return isInPlot(cell) ? cell : null;
};
