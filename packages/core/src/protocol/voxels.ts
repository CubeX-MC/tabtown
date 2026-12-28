import type { ChunkKey } from '../adapters/index.js';
import type { GatherableItemId, ItemId } from './items.js';

/**
 * TabTown v2.5: Unified Full-Chunk Voxel World (64×64×16) partitioned into
 * 4×4 sub-chunks of 16×16×16. Strictly zero-DOM.
 *
 * Sparse overrides are packed into exact 2-byte Uint16 records:
 *   bits 15..12 = y (0..15)
 *   bits 11..8  = lz (0..15)
 *   bits 7..4   = lx (0..15)
 *   bits 3..0   = mat (0..15)
 * Sorted by coordinate and encoded with compact varint-delta + RLE.
 */

export const VOXEL_CHUNK_W = 64;
export const VOXEL_CHUNK_H = 16;
export const SUBCHUNK_SIZE = 16;
export const SUBCHUNKS_PER_AXIS = VOXEL_CHUNK_W / SUBCHUNK_SIZE; // 4
export const MAX_CHUNK_VOXEL_OVERRIDES = 8_192;
export const MAX_VOXEL_FILL = 64;
export const MAX_VOXEL_HOLLOW_BOX = 96;
export const MAX_VOXEL_CARVE = 16;
export const VOXEL_INTERACT_RANGE_M = 3.5;
export const VOXEL_HEAR_RADIUS_M = 28;
export const ISOLATED_DUST_DECAY_MULT = 4;

export type VoxelMatId = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15;

export interface VoxelMaterialSpec {
  id: VoxelMatId;
  name: string;
  cost: Partial<Record<ItemId, number>>;
  dropItem?: ItemId;
  durability: number;
  color: string;
  transparent?: boolean;
  emissive?: boolean;
  door?: boolean;
  climbable?: boolean;
}

export const VOXEL_MATERIALS: Record<VoxelMatId, VoxelMaterialSpec> = {
  0: { id: 0, name: 'air', cost: {}, durability: 0, color: '#000000', transparent: true },
  1: { id: 1, name: 'timber_plank', cost: { timber: 1 }, dropItem: 'timber', durability: 2, color: '#c48f5a' },
  2: { id: 2, name: 'timber_beam', cost: { timber: 1 }, dropItem: 'timber', durability: 3, color: '#8d5f37' },
  3: { id: 3, name: 'cut_stone', cost: { stone: 1 }, dropItem: 'stone', durability: 5, color: '#8f99a3' },
  4: { id: 4, name: 'cobble', cost: { stone: 1 }, dropItem: 'stone', durability: 4, color: '#78828c' },
  5: { id: 5, name: 'terracotta_wall', cost: { clay: 1 }, dropItem: 'clay', durability: 3, color: '#d18062' },
  6: { id: 6, name: 'terracotta_roof', cost: { clay: 1 }, dropItem: 'clay', durability: 3, color: '#b86448' },
  7: { id: 7, name: 'prism_glass', cost: { prism_shard: 1 }, dropItem: 'prism_shard', durability: 2, color: '#7ee0f2', transparent: true, emissive: true },
  8: { id: 8, name: 'iron_grate', cost: { iron_scrap: 1 }, dropItem: 'iron_scrap', durability: 7, color: '#596673', transparent: true },
  9: { id: 9, name: 'wooden_door', cost: { timber: 2 }, dropItem: 'timber', durability: 3, color: '#9c683d', door: true },
  10: { id: 10, name: 'ladder_rung', cost: { timber: 1 }, dropItem: 'timber', durability: 2, color: '#b07b47', transparent: true, climbable: true },
  11: { id: 11, name: 'painted_clay', cost: { clay: 1, wild_pigment: 1 }, dropItem: 'clay', durability: 3, color: '#cf7ea8' },
  12: { id: 12, name: 'lantern_block', cost: { lantern: 1 }, dropItem: 'lantern', durability: 2, color: '#ffbe5c', emissive: true },
  13: { id: 13, name: 'soil_turf', cost: { clay: 1 }, dropItem: 'clay', durability: 1, color: '#7c965c' },
  14: { id: 14, name: 'moss_stone', cost: { stone: 1 }, dropItem: 'stone', durability: 4, color: '#708574' },
  15: { id: 15, name: 'step_slab', cost: { timber: 1 }, dropItem: 'timber', durability: 2, color: '#bfa17a' },
};

export interface LocalVoxelCoord {
  x: number; // 0..63 within chunk
  y: number; // 0..15
  z: number; // 0..63 within chunk
}

export interface VoxelEntry extends LocalVoxelCoord {
  mat: VoxelMatId;
}

export const isVoxelCoordInChunk = (x: number, y: number, z: number): boolean =>
  Number.isInteger(x) && Number.isInteger(y) && Number.isInteger(z) &&
  x >= 0 && x < VOXEL_CHUNK_W && y >= 0 && y < VOXEL_CHUNK_H && z >= 0 && z < VOXEL_CHUNK_W;

export const voxelIndexKey = (x: number, y: number, z: number): number =>
  (y << 12) | (z << 6) | x;

export const unpackVoxelIndexKey = (key: number): LocalVoxelCoord => ({
  x: key & 0x3f,
  y: (key >>> 12) & 0xf,
  z: (key >>> 6) & 0x3f,
});

export const subchunkKeyOf = (x: number, z: number): string =>
  `${Math.floor(x / SUBCHUNK_SIZE)}_${Math.floor(z / SUBCHUNK_SIZE)}`;

export const parseSubchunkKey = (key: string): { sx: number; sz: number } | null => {
  const m = /^([0-3])_([0-3])$/.exec(key);
  if (!m) return null;
  return { sx: Number(m[1]), sz: Number(m[2]) };
};

/** Exact 2-byte Uint16 packer: ((y & 0xF) << 12) | ((lz & 0xF) << 8) | ((lx & 0xF) << 4) | (mat & 0xF). */
export const packVoxel = (lx: number, y: number, lz: number, mat: VoxelMatId): number =>
  (((y & 0xf) << 12) | ((lz & 0xf) << 8) | ((lx & 0xf) << 4) | (mat & 0xf)) & 0xffff;

export const unpackVoxel = (packed: number): { lx: number; y: number; lz: number; mat: VoxelMatId } => ({
  y: (packed >>> 12) & 0xf,
  lz: (packed >>> 8) & 0xf,
  lx: (packed >>> 4) & 0xf,
  mat: (packed & 0xf) as VoxelMatId,
});

export interface SubchunkVoxelEntry {
  lx: number;
  y: number;
  lz: number;
  mat: VoxelMatId;
}

/**
 * Compact sorted-coordinate RLE codec over Uint16 entries.
 * Format:
 *   byte 0: magic version = 1
 *   followed by groups:
 *     uint8 flag/len: bit7=1 -> run of (len+1) consecutive coords with same mat
 *                     bit7=0 -> literal run of (len+1) packed Uint16 values
 *   For RLE run: Uint16 startPacked (includes mat), 1 byte count (1..128)
 *   For literal: 1 byte count (1..128), followed by count * Uint16 (LE)
 */
export const encodeSubchunkOverrides = (entries: readonly SubchunkVoxelEntry[]): Uint8Array => {
  if (!entries.length) return new Uint8Array([1]);
  const sorted = [...entries]
    .filter((e) => e.lx >= 0 && e.lx < 16 && e.lz >= 0 && e.lz < 16 && e.y >= 0 && e.y < 16)
    .map((e) => packVoxel(e.lx, e.y, e.lz, e.mat))
    .sort((a, b) => (a >>> 4) - (b >>> 4));

  // Deduplicate keeping last value if duplicate coord passed
  const dedup: number[] = [];
  for (const val of sorted) {
    if (dedup.length && (dedup[dedup.length - 1]! >>> 4) === (val >>> 4)) dedup[dedup.length - 1] = val;
    else dedup.push(val);
  }

  const out: number[] = [1];
  let i = 0;
  while (i < dedup.length) {
    const start = dedup[i]!;
    const mat = start & 0xf;
    let runLen = 1;
    while (
      i + runLen < dedup.length &&
      runLen < 128 &&
      (dedup[i + runLen]! & 0xf) === mat &&
      (dedup[i + runLen]! >>> 4) === (start >>> 4) + runLen
    ) {
      runLen += 1;
    }
    if (runLen >= 2) {
      out.push(0x80 | (runLen - 1), start & 0xff, (start >>> 8) & 0xff);
      i += runLen;
      continue;
    }
    // Literal batch until next RLE run of >= 2
    const litStart = i;
    let litLen = 1;
    while (i + litLen < dedup.length && litLen < 128) {
      const a = dedup[i + litLen]!;
      const b = dedup[i + litLen + 1];
      if (b !== undefined && (a & 0xf) === (b & 0xf) && (b >>> 4) === (a >>> 4) + 1) break;
      litLen += 1;
    }
    out.push(litLen - 1);
    for (let k = 0; k < litLen; k += 1) {
      const v = dedup[litStart + k]!;
      out.push(v & 0xff, (v >>> 8) & 0xff);
    }
    i += litLen;
  }
  return new Uint8Array(out);
};

export const decodeSubchunkOverrides = (bytes: Uint8Array): SubchunkVoxelEntry[] => {
  if (!bytes.length || bytes[0] !== 1) return [];
  const entries: SubchunkVoxelEntry[] = [];
  let p = 1;
  while (p < bytes.length) {
    const head = bytes[p++]!;
    const isRun = (head & 0x80) !== 0;
    const count = (head & 0x7f) + 1;
    if (isRun) {
      if (p + 1 >= bytes.length) break;
      const start = bytes[p]! | (bytes[p + 1]! << 8);
      p += 2;
      const mat = (start & 0xf) as VoxelMatId;
      const baseCoord = start >>> 4;
      for (let k = 0; k < count; k += 1) {
        const packed = ((baseCoord + k) << 4) | mat;
        entries.push(unpackVoxel(packed));
      }
    } else {
      for (let k = 0; k < count; k += 1) {
        if (p + 1 >= bytes.length) break;
        const val = bytes[p]! | (bytes[p + 1]! << 8);
        p += 2;
        entries.push(unpackVoxel(val));
      }
    }
  }
  return entries;
};

/** Pack sparse chunk override map into `subchunkKey -> Uint8Array` entries. */
export const packChunkOverridesToSubchunks = (overrides: ReadonlyMap<number, VoxelMatId>): Map<string, Uint8Array> => {
  const buckets = new Map<string, SubchunkVoxelEntry[]>();
  for (const [k, mat] of overrides) {
    const { x, y, z } = unpackVoxelIndexKey(k);
    const sk = subchunkKeyOf(x, z);
    const list = buckets.get(sk) ?? [];
    list.push({ lx: x & 0xf, y, lz: z & 0xf, mat });
    buckets.set(sk, list);
  }
  const encoded = new Map<string, Uint8Array>();
  for (const [sk, list] of buckets) {
    encoded.set(sk, encodeSubchunkOverrides(list));
  }
  return encoded;
};

/** Decode `subchunkKey -> Uint8Array` map back into sparse chunk overrides map. */
export const unpackSubchunksToOverrides = (subchunks: Iterable<[string, Uint8Array]>): Map<number, VoxelMatId> => {
  const out = new Map<number, VoxelMatId>();
  for (const [sk, bytes] of subchunks) {
    const parsed = parseSubchunkKey(sk);
    if (!parsed) continue;
    const baseX = parsed.sx * SUBCHUNK_SIZE;
    const baseZ = parsed.sz * SUBCHUNK_SIZE;
    for (const e of decodeSubchunkOverrides(bytes)) {
      out.set(voxelIndexKey(baseX + e.lx, e.y, baseZ + e.lz), e.mat);
    }
  }
  return out;
};

const hashInt = (seed: number, a: number, b: number, c: number): number => {
  let h = (seed ^ Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(c, 2246822519)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

const putBox = (
  map: Map<number, VoxelMatId>,
  x0: number, y0: number, z0: number,
  x1: number, y1: number, z1: number,
  opts: { wallMat: VoxelMatId; floorMat?: VoxelMatId; roofMat?: VoxelMatId; trimMat?: VoxelMatId; doorSide?: 'south' | 'north' | 'east' | 'west'; windowMat?: VoxelMatId },
) => {
  for (let y = y0; y <= y1; y += 1) {
    for (let z = z0; z <= z1; z += 1) {
      for (let x = x0; x <= x1; x += 1) {
        if (!isVoxelCoordInChunk(x, y, z)) continue;
        const onXEdge = x === x0 || x === x1;
        const onZEdge = z === z0 || z === z1;
        if (y === y0 && opts.floorMat) {
          map.set(voxelIndexKey(x, y, z), opts.floorMat);
        } else if (y === y1 && opts.roofMat) {
          map.set(voxelIndexKey(x, y, z), opts.roofMat);
        } else if (onXEdge || onZEdge) {
          const isCorner = onXEdge && onZEdge;
          map.set(voxelIndexKey(x, y, z), isCorner && opts.trimMat ? opts.trimMat : opts.wallMat);
        }
      }
    }
  }
  const mx = Math.floor((x0 + x1) / 2);
  const mz = Math.floor((z0 + z1) / 2);
  const clearDoor = (dx: number, dz: number) => {
    map.set(voxelIndexKey(dx, y0, dz), 9);
    map.delete(voxelIndexKey(dx, y0 + 1, dz));
    if (y1 - y0 >= 3) map.delete(voxelIndexKey(dx, y0 + 2, dz));
  };
  if (opts.doorSide === 'south') clearDoor(mx, z1);
  else if (opts.doorSide === 'north') clearDoor(mx, z0);
  else if (opts.doorSide === 'east') clearDoor(x1, mz);
  else if (opts.doorSide === 'west') clearDoor(x0, mz);
  if (opts.windowMat && y1 - y0 >= 2) {
    if (z0 !== z1) map.set(voxelIndexKey(mx, y0 + 1, opts.doorSide === 'south' ? z0 : z1), opts.windowMat);
  }
};

/**
 * Deterministic seed voxel structures replacing pre-baked static shells.
 * Network/Yjs stores ONLY sparse delta overrides where `actual !== seed`.
 */
export const generateSeedVoxels = (chunk: ChunkKey, worldSeed = 20260101): Map<number, VoxelMatId> => {
  const map = new Map<number, VoxelMatId>();
  const [cxRaw, czRaw] = chunk.split('_').map(Number);
  const cx = cxRaw ?? 0;
  const cz = czRaw ?? 0;

  if (cx === 0 && cz === 0) {
    // East commons depot / shelter (editable, destructible, renovatable!)
    putBox(map, 42, 0, 24, 48, 3, 29, {
      wallMat: 1, floorMat: 4, roofMat: 6, trimMat: 2, doorSide: 'west', windowMat: 7,
    });
    map.set(voxelIndexKey(45, 2, 26), 12); // interior lantern_block

    // West stone reading hut (clear of library & libraryDoor)
    putBox(map, 4, 0, 23, 10, 3, 28, {
      wallMat: 3, floorMat: 4, roofMat: 6, trimMat: 14, doorSide: 'east', windowMat: 7,
    });
    map.set(voxelIndexKey(7, 2, 25), 12);

    // Northeast 2-story terrace cottage (replaces static house at 14, -24) with climbable ladder_rung
    putBox(map, 43, 0, 5, 49, 3, 11, {
      wallMat: 1, floorMat: 4, roofMat: 1, trimMat: 2, doorSide: 'south', windowMat: 7,
    });
    map.set(voxelIndexKey(46, 2, 8), 12);
    for (let x = 43; x <= 49; x += 1) {
      if (x !== 44) map.set(voxelIndexKey(x, 4, 11), 2);
      map.set(voxelIndexKey(x, 4, 5), 2);
    }
    for (let z = 6; z <= 10; z += 1) {
      map.set(voxelIndexKey(43, 4, z), 2);
      map.set(voxelIndexKey(49, 4, z), 2);
    }
    map.set(voxelIndexKey(49, 5, 5), 12); // terrace corner lantern
    for (let y = 0; y <= 4; y += 1) map.set(voxelIndexKey(44, y, 12), 10); // ladder_rung onto terrace

    // East corner cottage (replaces static house at 25, -15)
    putBox(map, 53, 0, 14, 59, 3, 19, {
      wallMat: 5, floorMat: 4, roofMat: 6, trimMat: 2, doorSide: 'west', windowMat: 7,
    });
    map.set(voxelIndexKey(56, 2, 16), 12);

    // Southwest workshop house (replaces static house at -14, 20)
    putBox(map, 15, 0, 49, 21, 3, 54, {
      wallMat: 3, floorMat: 4, roofMat: 6, trimMat: 2, doorSide: 'north', windowMat: 7,
    });
    map.set(voxelIndexKey(18, 2, 51), 12);

    // West market cottage (replaces static house at -24.5, 12)
    putBox(map, 5, 0, 41, 10, 3, 46, {
      wallMat: 11, floorMat: 4, roofMat: 6, trimMat: 2, doorSide: 'east', windowMat: 7,
    });
    map.set(voxelIndexKey(7, 2, 43), 12);

    // Southwest corner dwelling (replaces static house at -25, 24)
    putBox(map, 5, 0, 53, 10, 3, 58, {
      wallMat: 1, floorMat: 4, roofMat: 6, trimMat: 14, doorSide: 'north', windowMat: 7,
    });
    map.set(voxelIndexKey(7, 2, 55), 12);

    // Low plaza marker pillar with lantern (east roadside, keeping main south avenue clear)
    map.set(voxelIndexKey(36, 0, 44), 3);
    map.set(voxelIndexKey(36, 1, 44), 2);
    map.set(voxelIndexKey(36, 2, 44), 12);
    return map;
  }

  // Outer procedural chunks: occasional small salvageable ruin or shelter
  if (hashInt(worldSeed, cx, cz, 11) > 0.35) {
    const ox = 16 + Math.floor(hashInt(worldSeed, cx, cz, 12) * 24);
    const oz = 16 + Math.floor(hashInt(worldSeed, cx, cz, 13) * 24);
    const w = 4 + Math.floor(hashInt(worldSeed, cx, cz, 14) * 3);
    const d = 4 + Math.floor(hashInt(worldSeed, cx, cz, 15) * 3);
    const useStone = hashInt(worldSeed, cx, cz, 16) > 0.5;
    putBox(map, ox, 0, oz, ox + w, 3, oz + d, {
      wallMat: useStone ? 14 : 1,
      floorMat: 4,
      roofMat: useStone ? 3 : 6,
      trimMat: useStone ? 3 : 2,
      doorSide: 'south',
      windowMat: 7,
    });
  }
  return map;
};

/** Merge deterministic seed voxels with sparse Yjs delta overrides (0 = air carve). */
export const mergeSeedAndOverrides = (
  seed: ReadonlyMap<number, VoxelMatId>,
  overrides: ReadonlyMap<number, VoxelMatId>,
): Map<number, VoxelMatId> => {
  const out = new Map<number, VoxelMatId>(seed);
  for (const [k, mat] of overrides) {
    if (mat === 0) out.delete(k);
    else out.set(k, mat);
  }
  return out;
};

/** Compute effective override value against seed (returns null if matches seed). */
export const computeDeltaOverride = (
  seed: ReadonlyMap<number, VoxelMatId>,
  x: number, y: number, z: number,
  nextMat: VoxelMatId,
): VoxelMatId | null => {
  const k = voxelIndexKey(x, y, z);
  const base = seed.get(k) ?? 0;
  return nextMat === base ? null : nextMat;
};

export const voxelDurabilityFor = (
  mat: VoxelMatId,
  tier?: 'faint' | 'steady' | 'vivid' | 'resonant',
): number => {
  const base = VOXEL_MATERIALS[mat].durability;
  if (base <= 0) return 0;
  const mult = tier === 'resonant' ? 1.6 : tier === 'vivid' ? 1.3 : tier === 'faint' ? 0.6 : 1.0;
  return Math.max(1, Math.round(base * mult * 10) / 10);
};

export const solidNeighborCount = (grid: ReadonlyMap<number, VoxelMatId>, x: number, y: number, z: number): number => {
  const dirs = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const;
  let count = 0;
  for (const [dx, dy, dz] of dirs) {
    const nx = x + dx;
    const ny = y + dy;
    const nz = z + dz;
    if (!isVoxelCoordInChunk(nx, ny, nz)) continue;
    if ((grid.get(voxelIndexKey(nx, ny, nz)) ?? 0) !== 0) count += 1;
  }
  return count;
};

/** Isolated modified voxels (<= 1 solid 6-neighbor) decay 4x faster to prevent grief dust. */
export const voxelDecayMultiplier = (grid: ReadonlyMap<number, VoxelMatId>, x: number, y: number, z: number): number =>
  solidNeighborCount(grid, x, y, z) <= 1 ? ISOLATED_DUST_DECAY_MULT : 1;

export const sumVoxelCosts = (entries: readonly VoxelEntry[]): Partial<Record<ItemId, number>> => {
  const totals: Partial<Record<ItemId, number>> = {};
  for (const e of entries) {
    const cost = VOXEL_MATERIALS[e.mat].cost;
    for (const [id, qty] of Object.entries(cost)) {
      const itemId = id as ItemId;
      totals[itemId] = (totals[itemId] ?? 0) + (qty ?? 0);
    }
  }
  return totals;
};

export const compileFillMacro = (
  x0: number, y0: number, z0: number,
  x1: number, y1: number, z1: number,
  mat: VoxelMatId,
): { ok: boolean; entries: VoxelEntry[]; error?: string } => {
  const [ax, bx] = [Math.min(x0, x1), Math.max(x0, x1)];
  const [ay, by] = [Math.min(y0, y1), Math.max(y0, y1)];
  const [az, bz] = [Math.min(z0, z1), Math.max(z0, z1)];
  const entries: VoxelEntry[] = [];
  for (let y = ay; y <= by; y += 1) {
    for (let z = az; z <= bz; z += 1) {
      for (let x = ax; x <= bx; x += 1) {
        if (!isVoxelCoordInChunk(x, y, z)) continue;
        entries.push({ x, y, z, mat });
        if (entries.length > MAX_VOXEL_FILL) return { ok: false, entries: [], error: 'fill_cap_exceeded' };
      }
    }
  }
  return { ok: true, entries };
};

export const compileHollowBoxMacro = (
  x0: number, y0: number, z0: number,
  x1: number, y1: number, z1: number,
  mat: VoxelMatId,
  doorSide?: 'north' | 'south' | 'east' | 'west',
): { ok: boolean; entries: VoxelEntry[]; error?: string } => {
  const [ax, bx] = [Math.min(x0, x1), Math.max(x0, x1)];
  const [ay, by] = [Math.min(y0, y1), Math.max(y0, y1)];
  const [az, bz] = [Math.min(z0, z1), Math.max(z0, z1)];
  const mx = Math.floor((ax + bx) / 2);
  const mz = Math.floor((az + bz) / 2);
  const entries: VoxelEntry[] = [];
  for (let y = ay; y <= by; y += 1) {
    for (let z = az; z <= bz; z += 1) {
      for (let x = ax; x <= bx; x += 1) {
        if (!isVoxelCoordInChunk(x, y, z)) continue;
        const onShell = x === ax || x === bx || y === ay || y === by || z === az || z === bz;
        if (!onShell) continue;
        const isDoorway =
          (doorSide === 'south' && z === bz && x === mx && (y === ay || y === ay + 1)) ||
          (doorSide === 'north' && z === az && x === mx && (y === ay || y === ay + 1)) ||
          (doorSide === 'east' && x === bx && z === mz && (y === ay || y === ay + 1)) ||
          (doorSide === 'west' && x === ax && z === mz && (y === ay || y === ay + 1));
        if (isDoorway) continue;
        entries.push({ x, y, z, mat });
        if (entries.length > MAX_VOXEL_HOLLOW_BOX) return { ok: false, entries: [], error: 'hollow_box_cap_exceeded' };
      }
    }
  }
  return { ok: true, entries };
};

export const compileCarveMacro = (coords: readonly LocalVoxelCoord[]): { ok: boolean; entries: VoxelEntry[]; error?: string } => {
  if (coords.length > MAX_VOXEL_CARVE) return { ok: false, entries: [], error: 'carve_cap_exceeded' };
  const entries = coords
    .filter((c) => isVoxelCoordInChunk(c.x, c.y, c.z))
    .map((c) => ({ x: c.x, y: c.y, z: c.z, mat: 0 as VoxelMatId }));
  return { ok: true, entries };
};

export const worldToChunkLocalVoxel = (wx: number, wy: number, wz: number, chunk: ChunkKey): LocalVoxelCoord => {
  const [cxRaw, czRaw] = chunk.split('_').map(Number);
  const cx = cxRaw ?? 0;
  const cz = czRaw ?? 0;
  return {
    x: Math.floor(wx - (cx * VOXEL_CHUNK_W - 32)),
    y: Math.max(0, Math.min(VOXEL_CHUNK_H - 1, Math.floor(wy))),
    z: Math.floor(wz - (cz * VOXEL_CHUNK_W - 32)),
  };
};

export const chunkLocalVoxelToWorld = (x: number, y: number, z: number, chunk: ChunkKey): { x: number; y: number; z: number } => {
  const [cxRaw, czRaw] = chunk.split('_').map(Number);
  const cx = cxRaw ?? 0;
  const cz = czRaw ?? 0;
  return {
    x: cx * VOXEL_CHUNK_W - 32 + x + 0.5,
    y,
    z: cz * VOXEL_CHUNK_W - 32 + z + 0.5,
  };
};

export const dropItemForVoxel = (mat: VoxelMatId): GatherableItemId | ItemId | null =>
  VOXEL_MATERIALS[mat].dropItem ?? null;
