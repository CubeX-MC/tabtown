import type { ChunkKey } from '../types/protocol';
import { CHUNK_SIZE, chunkAt, chunkCenter, parseChunkKey } from '../types/world';
import { noise, sharesAt, type Biome } from './biomes';
import { layoutOf, PLOT_SIZE, ROAD_HALF_WIDTH } from './layout';

/**
 * 地形起伏只影响本机怎么画：网络上与规则里的坐标仍以平地为准（y 表示离地高度）。
 * 道路、广场、方块地块与房基保持水平，走路、寻路和搭建都不受影响。
 */
export const RELIEF_CELLS = 64;
const SIDE = RELIEF_CELLS + 1;
const RAMP_M = 6.5;
const MARGIN_M = 0.9;
const EDGE_M = RAMP_M + MARGIN_M;
export const POND_DEPTH = 0.75;
/** 屋门外留一段平路 */
const PORCH_M = 1.4;

interface Flat { x: number; z: number; hx: number; hz: number; r: number }

/** 会让地面变平的东西：方块地块、房屋、池塘四周 */
const flatsIn = (key: ChunkKey): Flat[] => {
  const center = chunkCenter(key);
  const { plot, rooms, wonder, plazaRadius } = layoutOf(key);
  const half = PLOT_SIZE / 2;
  return [
    { x: 0, z: 0, hx: 0, hz: 0, r: plazaRadius },
    { x: plot.x + half, z: plot.z + half, hx: half, hz: half, r: 0 },
    ...rooms.map((r) => ({ x: r.x, z: r.z, hx: r.hx + PORCH_M, hz: r.hz + PORCH_M, r: 0 })),
    ...(wonder ? [{ x: wonder.x, z: wonder.z, hx: 0, hz: 0, r: wonder.r }] : []),
  ].map((f) => ({ ...f, x: f.x + center.x, z: f.z + center.z }));
};
const gapTo = (f: Flat, x: number, z: number) => Math.hypot(Math.max(0, Math.abs(x - f.x) - f.hx), Math.max(0, Math.abs(z - f.z) - f.hz)) - f.r;

const smooth = (t: number) => {
  const k = Math.min(1, Math.max(0, t));
  return k * k * (3 - 2 * k);
};
const SHAPES: Record<Biome['shape'], (x: number, z: number) => number> = {
  soft: (x, z) => noise(x * 0.055, z * 0.055, 21) * 0.75 + noise(x * 0.13, z * 0.13, 22) * 0.25,
  // 沙丘：一侧缓、一侧陡，沿风向成列
  dune: (x, z) => {
    const t = (x * 0.62 + z * 0.78) * 0.06 + noise(x * 0.04, z * 0.04, 23) * 1.6;
    const f = t - Math.floor(t);
    return (f < 0.72 ? smooth(f / 0.72) : smooth((1 - f) / 0.28)) * (0.45 + 0.55 * noise(x * 0.05, z * 0.05, 24));
  },
  // 台地：一层一层
  crag: (x, z) => {
    const n = (noise(x * 0.06, z * 0.06, 25) * 0.8 + noise(x * 0.17, z * 0.17, 26) * 0.2) * 4;
    const f = n - Math.floor(n);
    return (Math.floor(n) + smooth((f - 0.55) / 0.45)) / 4;
  },
};

const bake = (key: ChunkKey): Float32Array => {
  const center = chunkCenter(key);
  const [cx, cz] = parseChunkKey(key);
  const reach = CHUNK_SIZE / 2 + EDGE_M;
  // 邻居靠边的房子也会把这边的地面压平，边界两侧才接得上
  const flats = [-1, 0, 1].flatMap((dx) => [-1, 0, 1].flatMap((dz) => flatsIn(`${cx + dx}_${cz + dz}`)))
    .filter((f) => Math.abs(f.x - center.x) - f.hx - f.r < reach && Math.abs(f.z - center.z) - f.hz - f.r < reach);
  const { wonder } = layoutOf(key);
  const heights = new Float32Array(SIDE * SIDE);
  for (let j = 0; j < SIDE; j += 1) {
    for (let i = 0; i < SIDE; i += 1) {
      const [lx, lz] = [i - CHUNK_SIZE / 2, j - CHUNK_SIZE / 2];
      const [x, z] = [lx + center.x, lz + center.z];
      const toRoad = Math.min(Math.abs(lx), Math.abs(lz)) - ROAD_HALF_WIDTH;
      const gap = flats.reduce((least, f) => Math.min(least, gapTo(f, x, z)), toRoad) - MARGIN_M;
      const rise = gap <= 0 ? 0 : smooth(gap / RAMP_M);
      const shares = rise > 0 ? sharesAt(x, z) : [];
      let height = 0;
      for (const { biome, weight } of shares) height += biome.relief * weight * SHAPES[biome.shape](x, z) * rise;
      if (wonder?.kind === 'pond') height -= POND_DEPTH * smooth((wonder.r - Math.hypot(lx - wonder.x, lz - wonder.z)) / 1.6);
      heights[j * SIDE + i] = height;
    }
  }
  return heights;
};

const baked = new Map<ChunkKey, Float32Array>();
/** 每米一个采样；画地面的网格与查询高度用的是同一份数据 */
export const reliefOf = (key: ChunkKey): Float32Array => {
  const known = baked.get(key);
  if (known) return known;
  const heights = bake(key);
  baked.set(key, heights);
  return heights;
};

/** 某处地面的高度 */
export const heightAt = (x: number, z: number): number => {
  const key = chunkAt({ x, z });
  const heights = reliefOf(key);
  const center = chunkCenter(key);
  const u = Math.min(RELIEF_CELLS, Math.max(0, x - center.x + CHUNK_SIZE / 2));
  const v = Math.min(RELIEF_CELLS, Math.max(0, z - center.z + CHUNK_SIZE / 2));
  const [i, j] = [Math.min(RELIEF_CELLS - 1, Math.floor(u)), Math.min(RELIEF_CELLS - 1, Math.floor(v))];
  const [fx, fz] = [u - i, v - j];
  const at = (a: number, b: number) => heights[b * SIDE + a]!;
  const top = at(i, j) * (1 - fx) + at(i + 1, j) * fx;
  const low = at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx;
  return top * (1 - fz) + low * fz;
};

interface Point { x: number; y: number; z: number }
const PICK_STEP_M = 0.4;
const PICK_REACH_M = 140;
/** 视线与起伏地面的交点 */
export const groundHit = <T extends Point>(origin: Point, dir: Point, out: T): T | null => {
  const above = (t: number) => origin.y + dir.y * t - heightAt(origin.x + dir.x * t, origin.z + dir.z * t);
  if (above(0) < 0) return null;
  for (let t = PICK_STEP_M; t < PICK_REACH_M; t += PICK_STEP_M) {
    if (above(t) > 0) continue;
    let [low, high] = [t - PICK_STEP_M, t];
    for (let i = 0; i < 6; i += 1) {
      const mid = (low + high) / 2;
      if (above(mid) > 0) low = mid; else high = mid;
    }
    return Object.assign(out, { x: origin.x + dir.x * high, y: origin.y + dir.y * high, z: origin.z + dir.z * high });
  }
  return null;
};
