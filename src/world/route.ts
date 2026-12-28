import { resolveCollisions } from './layout';

export interface Waypoint {
  x: number;
  z: number;
}

const CELL_M = 1;
const MAX_VISITED = 5_000;
const MAX_REACH_M = 45;
const SAMPLE_M = 0.4;
const STEPS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;

export const isClear = (x: number, z: number): boolean => {
  const free = resolveCollisions(x, z);
  return Math.abs(free.x - x) < 1e-6 && Math.abs(free.z - z) < 1e-6;
};

/** 两点之间能否直走 */
export const isOpenPath = (a: Waypoint, b: Waypoint): boolean => {
  const count = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / SAMPLE_M));
  return Array.from({ length: count }, (_, i) => (i + 1) / count).every((t) => isClear(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t));
};

/** 去掉多余的拐点：能直走到更远的点就跳过中间的 */
const straighten = (from: Waypoint, path: Waypoint[]): Waypoint[] => {
  const kept: Waypoint[] = [];
  let at = from;
  for (let i = 0; i < path.length; i += 1) {
    const next = path[i + 1];
    if (next && isOpenPath(at, next)) continue;
    at = path[i]!;
    kept.push(at);
  }
  return kept;
};

/** 绕开房屋与树木的路线（一米网格上的广度优先搜索）；走不到返回 null。只在受阻时调用，不进渲染循环 */
export const findRoute = (from: Waypoint, to: Waypoint): Waypoint[] | null => {
  if (isOpenPath(from, to)) return [to];
  if (!isClear(to.x, to.z) || Math.hypot(to.x - from.x, to.z - from.z) > MAX_REACH_M) return null;
  // 从终点向外搜索，网格以终点对齐，出发点即使贴着墙也能接上
  const at = (i: number, j: number): Waypoint => ({ x: to.x + i * CELL_M, z: to.z + j * CELL_M });
  const cameFrom = new Map<string, [number, number] | null>([['0,0', null]]);
  const queue: [number, number][] = [[0, 0]];
  for (let head = 0; head < queue.length && cameFrom.size < MAX_VISITED; head += 1) {
    const [i, j] = queue[head]!;
    const here = at(i, j);
    if (Math.hypot(here.x - from.x, here.z - from.z) < CELL_M * 1.5 && isOpenPath(from, here)) {
      const path: Waypoint[] = [];
      for (let cell: [number, number] | null = [i, j]; cell; cell = cameFrom.get(cell.join()) ?? null) path.push(at(...cell));
      return straighten(from, path);
    }
    for (const [di, dj] of STEPS) {
      const next: [number, number] = [i + di, j + dj];
      if (cameFrom.has(next.join()) || !isOpenPath(here, at(...next))) continue;
      cameFrom.set(next.join(), [i, j]);
      queue.push(next);
    }
  }
  return null;
};
