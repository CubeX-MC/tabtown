import type { ChunkKey } from '../adapters/index.js';
import type { ItemId } from './items.js';
import type { VoxelMatId } from './voxels.js';

/**
 * TabTown v3: Pure Geometric Primitive Voxel Protocol (magic = 2, Uint32).
 *
 * Every voxel inside a 64×64×32 chunk (y ∈ [-4, 27], unsigned uy = y + 4 ∈ [0, 31])
 * is described by:
 *   - 4-bit `shape`  (16 neutral white geometric primitives: cube, slab, wedge, cylinder, ...)
 *   - 3-bit `rot`    (0..3 yaw × 0/1 upside-down flip = 8 orientations)
 *   - 5-bit `color`  (32 curated cozy pigments; 0 = pure white unpainted clay)
 *   - 3-bit `finish` (8 surface textures: matte, wood, stone, glass, emissive, water, metal, foliage)
 *   - 4-bit `flags`  (reserved: open door, state bits, etc.)
 *
 * Exact 4-byte Uint32 layout:
 *   bits  0..3  = lx (0..15)
 *   bits  4..7  = lz (0..15)
 *   bits  8..12 = uy (0..31, where y = uy - 4)
 *   bits 13..16 = shape (0..15)
 *   bits 17..19 = rot (0..7)
 *   bits 20..24 = color (0..31)
 *   bits 25..27 = finish (0..7)
 *   bits 28..31 = flags (0..15)
 */

export const PRIMITIVE_MAGIC = 2;
export const LEGACY_VOXEL_MAGIC = 1;
export const TERRAIN_Y_MIN = -4;
export const TERRAIN_Y_MAX = 27;
export const TERRAIN_H = TERRAIN_Y_MAX - TERRAIN_Y_MIN + 1; // 32
export const PRIM_CHUNK_W = 64;
export const PRIM_SUBCHUNK_SIZE = 16;

export const PRIMITIVE_SHAPES = [
  'air',          // 0  explicit carve override
  'cube',         // 1  full 1×1×1 block
  'slab',         // 2  half-height block (y: 0..0.5, or top if flip)
  'wedge',        // 3  triangular prism slope/roof
  'corner_wedge', // 4  4-sided pyramid / roof corner / spire
  'cylinder',     // 5  pillar / trunk / column
  'cone',         // 6  pine crown / crystal / cap
  'arch',         // 7  arched doorway / curved lintel / rim
  'panel',        // 8  thin board (signboard / chair back / fence rail)
  'rod',          // 9  thin vertical pole (table leg / post / lamp stem)
  'stairs',       // 10 stepped stair block
  'door',         // 11 passable door leaf
  'ladder',       // 12 climbable ladder rung
  'frame',        // 13 hollow window/trellis frame
  'foliage',      // 14 chunky chamfered leaf puff / bush
  'liquid',       // 15 water block (buoyant, passable)
] as const;

export type PrimitiveShape = typeof PRIMITIVE_SHAPES[number];
export type PrimitiveShapeId = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15;

export const SHAPE_ID_BY_NAME: Record<PrimitiveShape, PrimitiveShapeId> = PRIMITIVE_SHAPES.reduce(
  (acc, name, idx) => { acc[name] = idx as PrimitiveShapeId; return acc; },
  {} as Record<PrimitiveShape, PrimitiveShapeId>,
);

export const SURFACE_FINISHES = [
  'matte',    // 0 plaster / unpainted white clay
  'wood',     // 1 wood plank grain
  'stone',    // 2 cobble / brick seams
  'glass',    // 3 translucent window pane
  'emissive', // 4 glowing lantern / beacon
  'water',    // 5 animated water ripples
  'metal',    // 6 riveted brushed metal
  'foliage',  // 7 dappled leaves / grass
] as const;

export type SurfaceFinish = typeof SURFACE_FINISHES[number];
export type SurfaceFinishId = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

export const FINISH_ID_BY_NAME: Record<SurfaceFinish, SurfaceFinishId> = SURFACE_FINISHES.reduce(
  (acc, name, idx) => { acc[name] = idx as SurfaceFinishId; return acc; },
  {} as Record<SurfaceFinish, SurfaceFinishId>,
);

export interface PaintSwatch {
  id: number;
  name: string;
  hex: string;
}

/** 32 curated pastel-earthy pigments; 0 = pure white unpainted model. */
export const PAINT_COLORS: readonly PaintSwatch[] = [
  { id: 0, name: 'white', hex: '#f4f1ea' },
  { id: 1, name: 'cream', hex: '#e9dcc5' },
  { id: 2, name: 'sand', hex: '#d8c29a' },
  { id: 3, name: 'ochre', hex: '#cf9f5c' },
  { id: 4, name: 'amber', hex: '#f0b85c' },
  { id: 5, name: 'terracotta', hex: '#c97a5b' },
  { id: 6, name: 'brick', hex: '#a85a48' },
  { id: 7, name: 'blush', hex: '#df9aa3' },
  { id: 8, name: 'rose', hex: '#c96f84' },
  { id: 9, name: 'plum', hex: '#7f5872' },
  { id: 10, name: 'lavender', hex: '#a795c2' },
  { id: 11, name: 'slate_blue', hex: '#637a96' },
  { id: 12, name: 'sky', hex: '#8db8d9' },
  { id: 13, name: 'prism', hex: '#7ad8e8' },
  { id: 14, name: 'teal', hex: '#4e8f8c' },
  { id: 15, name: 'water', hex: '#5da6b8' },
  { id: 16, name: 'sage', hex: '#86a374' },
  { id: 17, name: 'meadow', hex: '#749459' },
  { id: 18, name: 'moss', hex: '#5e7a56' },
  { id: 19, name: 'pine', hex: '#43624d' },
  { id: 20, name: 'olive', hex: '#7e8352' },
  { id: 21, name: 'maple', hex: '#c26943' },
  { id: 22, name: 'oak', hex: '#b58454' },
  { id: 23, name: 'walnut', hex: '#7d5638' },
  { id: 24, name: 'bark', hex: '#5c412d' },
  { id: 25, name: 'pebble', hex: '#b8b2a6' },
  { id: 26, name: 'stone', hex: '#969692' },
  { id: 27, name: 'cobble', hex: '#7b8085' },
  { id: 28, name: 'iron', hex: '#555f6b' },
  { id: 29, name: 'charcoal', hex: '#3e4247' },
  { id: 30, name: 'dirt', hex: '#8a6b4c' },
  { id: 31, name: 'snow', hex: '#eef4f8' },
];

export const COLOR_ID_BY_NAME: Record<string, number> = Object.fromEntries(
  PAINT_COLORS.map((s) => [s.name, s.id]),
);

export const resolveColorId = (color: number | string | undefined): number => {
  if (typeof color === 'number' && Number.isInteger(color)) return Math.max(0, Math.min(31, color));
  if (typeof color === 'string') return COLOR_ID_BY_NAME[color] ?? 0;
  return 0;
};

export const resolveShapeId = (shape: PrimitiveShapeId | PrimitiveShape | undefined): PrimitiveShapeId => {
  if (typeof shape === 'number' && Number.isInteger(shape)) return Math.max(0, Math.min(15, shape)) as PrimitiveShapeId;
  if (typeof shape === 'string') return SHAPE_ID_BY_NAME[shape] ?? 1;
  return 1;
};

export const resolveFinishId = (finish: SurfaceFinishId | SurfaceFinish | undefined): SurfaceFinishId => {
  if (typeof finish === 'number' && Number.isInteger(finish)) return Math.max(0, Math.min(7, finish)) as SurfaceFinishId;
  if (typeof finish === 'string') return FINISH_ID_BY_NAME[finish] ?? 0;
  return 0;
};

export interface PrimitiveValue {
  shape: PrimitiveShapeId;
  rot: number;    // 0..7 (bits 0..1 yaw, bit 2 flip)
  color: number;  // 0..31 (0 = pure white)
  finish: SurfaceFinishId;
  flags: number;  // 0..15
}

export interface PrimitiveEntry extends PrimitiveValue {
  x: number; // 0..63
  y: number; // -4..27
  z: number; // 0..63
}

export const AIR_PRIMITIVE: PrimitiveValue = { shape: 0, rot: 0, color: 0, finish: 0, flags: 0 };

export const isPrimCoordInChunk = (x: number, y: number, z: number): boolean =>
  Number.isInteger(x) && Number.isInteger(y) && Number.isInteger(z) &&
  x >= 0 && x < PRIM_CHUNK_W && y >= TERRAIN_Y_MIN && y <= TERRAIN_Y_MAX && z >= 0 && z < PRIM_CHUNK_W;

/** Chunk-wide integer key supporting y ∈ [-4, 27] (uy = y + 4 in bits 12..16). */
export const vox3Key = (x: number, y: number, z: number): number =>
  (((y - TERRAIN_Y_MIN) & 0x1f) << 12) | ((z & 0x3f) << 6) | (x & 0x3f);

export const unpackVox3Key = (key: number): { x: number; y: number; z: number } => ({
  x: key & 0x3f,
  z: (key >>> 6) & 0x3f,
  y: ((key >>> 12) & 0x1f) + TERRAIN_Y_MIN,
});

/** Exact 4-byte Uint32 packer for one sub-chunk primitive record. */
export const packPrimitiveValue = (v: PrimitiveValue): number =>
  (((v.shape & 0xf) << 0) |
    ((v.rot & 0x7) << 4) |
    ((v.color & 0x1f) << 7) |
    ((v.finish & 0x7) << 12) |
    ((v.flags & 0xf) << 15)) >>> 0;

export const unpackPrimitiveValue = (packed: number): PrimitiveValue => ({
  shape: (packed & 0xf) as PrimitiveShapeId,
  rot: (packed >>> 4) & 0x7,
  color: (packed >>> 7) & 0x1f,
  finish: ((packed >>> 12) & 0x7) as SurfaceFinishId,
  flags: (packed >>> 15) & 0xf,
});

export const packPrimitive = (lx: number, y: number, lz: number, v: PrimitiveValue): number => {
  const uy = Math.max(0, Math.min(31, y - TERRAIN_Y_MIN));
  return (
    (lx & 0xf) |
    ((lz & 0xf) << 4) |
    ((uy & 0x1f) << 8) |
    ((v.shape & 0xf) << 13) |
    ((v.rot & 0x7) << 17) |
    ((v.color & 0x1f) << 20) |
    ((v.finish & 0x7) << 25) |
    ((v.flags & 0xf) << 28)
  ) >>> 0;
};

export const unpackPrimitive = (word: number): PrimitiveEntry => ({
  x: word & 0xf,
  z: (word >>> 4) & 0xf,
  y: ((word >>> 8) & 0x1f) + TERRAIN_Y_MIN,
  shape: ((word >>> 13) & 0xf) as PrimitiveShapeId,
  rot: (word >>> 17) & 0x7,
  color: (word >>> 20) & 0x1f,
  finish: ((word >>> 25) & 0x7) as SurfaceFinishId,
  flags: (word >>> 28) & 0xf,
});

export const primitiveEquals = (a: PrimitiveValue | undefined, b: PrimitiveValue | undefined): boolean => {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return a.shape === b.shape && a.rot === b.rot && a.color === b.color && a.finish === b.finish && a.flags === b.flags;
};

export const isPassableShape = (shape: PrimitiveShapeId): boolean =>
  shape === 0 || shape === 11 || shape === 12 || shape === 15; // air, door, ladder, liquid

export const isSolidShape = (shape: PrimitiveShapeId): boolean =>
  !isPassableShape(shape);

/**
 * Compact sorted-coordinate RLE codec for v3 Uint32 primitives (magic = 2).
 * Format:
 *   byte 0: magic = 2
 *   groups:
 *     head uint8: bit7=1 -> RLE run of (count = (head & 0x7f) + 1) consecutive coords with same value
 *                 bit7=0 -> literal batch of (count = (head & 0x7f) + 1) uint32 records
 *     RLE payload: uint32 startWord (coord + value), uint8 count (implicit in head)
 *     Literal payload: count * uint32 (LE)
 */
const writeU32LE = (out: number[], v: number) => {
  out.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
};

const readU32LE = (bytes: Uint8Array, p: number): number =>
  (bytes[p]! | (bytes[p + 1]! << 8) | (bytes[p + 2]! << 16) | (bytes[p + 3]! << 24)) >>> 0;

export const encodeSubchunkPrimitives = (entries: readonly PrimitiveEntry[]): Uint8Array => {
  if (!entries.length) return new Uint8Array([PRIMITIVE_MAGIC]);
  const sorted = [...entries]
    .filter((e) => e.x >= 0 && e.x < 16 && e.z >= 0 && e.z < 16 && e.y >= TERRAIN_Y_MIN && e.y <= TERRAIN_Y_MAX)
    .map((e) => packPrimitive(e.x, e.y, e.z, e))
    .sort((a, b) => (a & 0x1fff) - (b & 0x1fff));

  const dedup: number[] = [];
  for (const w of sorted) {
    if (dedup.length && (dedup[dedup.length - 1]! & 0x1fff) === (w & 0x1fff)) dedup[dedup.length - 1] = w;
    else dedup.push(w);
  }

  const out: number[] = [PRIMITIVE_MAGIC];
  let i = 0;
  while (i < dedup.length) {
    const start = dedup[i]!;
    const valBits = start >>> 13;
    const startCoord = start & 0x1fff;
    let runLen = 1;
    while (
      i + runLen < dedup.length &&
      runLen < 128 &&
      (dedup[i + runLen]! >>> 13) === valBits &&
      (dedup[i + runLen]! & 0x1fff) === startCoord + runLen
    ) {
      runLen += 1;
    }
    if (runLen >= 2) {
      out.push(0x80 | (runLen - 1));
      writeU32LE(out, start);
      i += runLen;
      continue;
    }
    const litStart = i;
    let litLen = 1;
    while (i + litLen < dedup.length && litLen < 128) {
      const a = dedup[i + litLen]!;
      const b = dedup[i + litLen + 1];
      if (b !== undefined && (a >>> 13) === (b >>> 13) && (b & 0x1fff) === (a & 0x1fff) + 1) break;
      litLen += 1;
    }
    out.push(litLen - 1);
    for (let k = 0; k < litLen; k += 1) writeU32LE(out, dedup[litStart + k]!);
    i += litLen;
  }
  return new Uint8Array(out);
};

export const decodeSubchunkPrimitives = (bytes: Uint8Array): PrimitiveEntry[] => {
  if (!bytes.length || bytes[0] !== PRIMITIVE_MAGIC) return [];
  const entries: PrimitiveEntry[] = [];
  let p = 1;
  while (p < bytes.length) {
    const head = bytes[p++]!;
    const isRun = (head & 0x80) !== 0;
    const count = (head & 0x7f) + 1;
    if (isRun) {
      if (p + 3 >= bytes.length) break;
      const start = readU32LE(bytes, p);
      p += 4;
      const baseCoord = start & 0x1fff;
      const valBits = (start >>> 13) << 13;
      for (let k = 0; k < count; k += 1) {
        entries.push(unpackPrimitive(((baseCoord + k) & 0x1fff) | valBits));
      }
    } else {
      for (let k = 0; k < count; k += 1) {
        if (p + 3 >= bytes.length) break;
        entries.push(unpackPrimitive(readU32LE(bytes, p)));
        p += 4;
      }
    }
  }
  return entries;
};

/** Legacy v2.5 VoxelMatId -> v3 geometric primitive mapping. */
export const voxelMatToPrimitive = (mat: VoxelMatId): PrimitiveValue => {
  switch (mat) {
    case 0: return AIR_PRIMITIVE;
    case 1: return { shape: 1, rot: 0, color: 22, finish: 1, flags: 0 }; // timber_plank
    case 2: return { shape: 1, rot: 0, color: 23, finish: 1, flags: 0 }; // timber_beam
    case 3: return { shape: 1, rot: 0, color: 26, finish: 2, flags: 0 }; // cut_stone
    case 4: return { shape: 1, rot: 0, color: 27, finish: 2, flags: 0 }; // cobble
    case 5: return { shape: 1, rot: 0, color: 5, finish: 2, flags: 0 };  // terracotta_wall
    case 6: return { shape: 1, rot: 0, color: 6, finish: 2, flags: 0 };  // terracotta_roof
    case 7: return { shape: 13, rot: 0, color: 13, finish: 3, flags: 0 }; // prism_glass
    case 8: return { shape: 13, rot: 0, color: 28, finish: 6, flags: 0 }; // iron_grate
    case 9: return { shape: 11, rot: 0, color: 23, finish: 1, flags: 0 }; // wooden_door
    case 10: return { shape: 12, rot: 0, color: 22, finish: 1, flags: 0 }; // ladder_rung
    case 11: return { shape: 1, rot: 0, color: 8, finish: 0, flags: 0 };  // painted_clay
    case 12: return { shape: 1, rot: 0, color: 4, finish: 4, flags: 0 };  // lantern_block
    case 13: return { shape: 1, rot: 0, color: 17, finish: 7, flags: 0 }; // soil_turf
    case 14: return { shape: 1, rot: 0, color: 18, finish: 2, flags: 0 }; // moss_stone
    case 15: return { shape: 2, rot: 0, color: 2, finish: 1, flags: 0 };  // step_slab
  }
};

/** Back-compat mapping from a v3 shape/finish to its primary gatherable item cost. */
export const primitiveCraftCost = (v: PrimitiveValue): Partial<Record<ItemId, number>> => {
  if (v.shape === 0) return {};
  if (v.finish === 4) return { lantern: 1 };
  if (v.finish === 3) return { prism_shard: 1 };
  if (v.finish === 6) return { iron_scrap: 1 };
  if (v.finish === 1) return { timber: 1 };
  if (v.finish === 2) return { stone: 1 };
  if (v.finish === 7) return { timber: 1 };
  return { clay: 1 };
};

/** Color dye cost: washing back to pure white (0) is free; painting uses 1 wild_pigment. */
export const paintCost = (targetColor: number): Partial<Record<ItemId, number>> =>
  targetColor === 0 ? {} : { wild_pigment: 1 };

/** Composable Furniture & Structure Blueprints built from pure geometric primitives. */
export type PrimitiveBlueprintId =
  | 'chair'
  | 'table'
  | 'bench'
  | 'signboard'
  | 'lamp_post'
  | 'arch_gate'
  | 'tree_oak'
  | 'tree_pine';

export interface RelativePrimitive {
  dx: number;
  dy: number;
  dz: number;
  value: PrimitiveValue;
}

export const PRIMITIVE_BLUEPRINTS: Record<PrimitiveBlueprintId, readonly RelativePrimitive[]> = {
  chair: [
    { dx: 0, dy: 0, dz: 0, value: { shape: 2, rot: 0, color: 0, finish: 1, flags: 0 } }, // white wood slab seat
    { dx: 0, dy: 1, dz: 0, value: { shape: 8, rot: 0, color: 0, finish: 1, flags: 0 } }, // panel backrest
  ],
  table: [
    { dx: 0, dy: 0, dz: 0, value: { shape: 9, rot: 0, color: 0, finish: 1, flags: 0 } },
    { dx: 0, dy: 1, dz: 0, value: { shape: 2, rot: 0, color: 0, finish: 1, flags: 0 } },
  ],
  bench: [
    { dx: 0, dy: 0, dz: 0, value: { shape: 2, rot: 0, color: 0, finish: 1, flags: 0 } },
    { dx: 1, dy: 0, dz: 0, value: { shape: 2, rot: 0, color: 0, finish: 1, flags: 0 } },
  ],
  signboard: [
    { dx: 0, dy: 0, dz: 0, value: { shape: 9, rot: 0, color: 23, finish: 1, flags: 0 } },
    { dx: 0, dy: 1, dz: 0, value: { shape: 8, rot: 0, color: 0, finish: 0, flags: 0 } }, // white paintable sign plate
  ],
  lamp_post: [
    { dx: 0, dy: 0, dz: 0, value: { shape: 5, rot: 0, color: 28, finish: 6, flags: 0 } },
    { dx: 0, dy: 1, dz: 0, value: { shape: 9, rot: 0, color: 28, finish: 6, flags: 0 } },
    { dx: 0, dy: 2, dz: 0, value: { shape: 1, rot: 0, color: 4, finish: 4, flags: 0 } },
  ],
  arch_gate: [
    { dx: -1, dy: 0, dz: 0, value: { shape: 5, rot: 0, color: 25, finish: 2, flags: 0 } },
    { dx: -1, dy: 1, dz: 0, value: { shape: 5, rot: 0, color: 25, finish: 2, flags: 0 } },
    { dx: 1, dy: 0, dz: 0, value: { shape: 5, rot: 0, color: 25, finish: 2, flags: 0 } },
    { dx: 1, dy: 1, dz: 0, value: { shape: 5, rot: 0, color: 25, finish: 2, flags: 0 } },
    { dx: 0, dy: 2, dz: 0, value: { shape: 7, rot: 0, color: 25, finish: 2, flags: 0 } },
  ],
  tree_oak: [
    { dx: 0, dy: 0, dz: 0, value: { shape: 5, rot: 0, color: 24, finish: 1, flags: 0 } },
    { dx: 0, dy: 1, dz: 0, value: { shape: 5, rot: 0, color: 24, finish: 1, flags: 0 } },
    { dx: 0, dy: 2, dz: 0, value: { shape: 14, rot: 0, color: 17, finish: 7, flags: 0 } },
    { dx: 1, dy: 2, dz: 0, value: { shape: 14, rot: 0, color: 16, finish: 7, flags: 0 } },
    { dx: -1, dy: 2, dz: 0, value: { shape: 14, rot: 0, color: 16, finish: 7, flags: 0 } },
    { dx: 0, dy: 2, dz: 1, value: { shape: 14, rot: 0, color: 16, finish: 7, flags: 0 } },
    { dx: 0, dy: 2, dz: -1, value: { shape: 14, rot: 0, color: 16, finish: 7, flags: 0 } },
    { dx: 0, dy: 3, dz: 0, value: { shape: 14, rot: 0, color: 17, finish: 7, flags: 0 } },
  ],
  tree_pine: [
    { dx: 0, dy: 0, dz: 0, value: { shape: 5, rot: 0, color: 24, finish: 1, flags: 0 } },
    { dx: 0, dy: 1, dz: 0, value: { shape: 6, rot: 0, color: 19, finish: 7, flags: 0 } },
    { dx: 0, dy: 2, dz: 0, value: { shape: 6, rot: 0, color: 18, finish: 7, flags: 0 } },
    { dx: 0, dy: 3, dz: 0, value: { shape: 4, rot: 0, color: 19, finish: 7, flags: 0 } },
  ],
};

export const compilePrimitiveBlueprint = (
  blueprintId: PrimitiveBlueprintId,
  ox: number, oy: number, oz: number,
  colorOverride?: number,
): PrimitiveEntry[] => {
  const spec = PRIMITIVE_BLUEPRINTS[blueprintId];
  return spec
    .map((r) => ({
      x: ox + r.dx,
      y: oy + r.dy,
      z: oz + r.dz,
      value: colorOverride !== undefined ? { ...r.value, color: colorOverride } : r.value,
    }))
    .filter((p) => isPrimCoordInChunk(p.x, p.y, p.z))
    .map((p) => ({ x: p.x, y: p.y, z: p.z, ...p.value }));
};

/**
 * Deterministic Structural Support Check (shared zero-DOM physics!).
 * Starting from any broken coordinate, finds small floating clusters (≤ maxClusterSize)
 * with no 6-connected path to ground (y <= -1) so they detach & fall or drop cleanly.
 */
export const findDetachedFloatingCells = (
  grid: ReadonlyMap<number, PrimitiveValue>,
  around: readonly { x: number; y: number; z: number }[],
  maxClusterSize = 32,
): Array<{ x: number; y: number; z: number; value: PrimitiveValue }> => {
  const visited = new Set<number>();
  const detached: Array<{ x: number; y: number; z: number; value: PrimitiveValue }> = [];
  const dirs = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const;

  for (const seedPt of around) {
    for (const [dx, dy, dz] of dirs) {
      const sx = seedPt.x + dx;
      const sy = seedPt.y + dy;
      const sz = seedPt.z + dz;
      if (!isPrimCoordInChunk(sx, sy, sz) || sy < 0) continue;
      const sk = vox3Key(sx, sy, sz);
      if (visited.has(sk)) continue;
      const sv = grid.get(sk);
      if (!sv || sv.shape === 0 || sv.shape === 15) continue;

      const queue: number[] = [sk];
      const cluster: number[] = [sk];
      const seen = new Set<number>([sk]);
      let grounded = false;
      let tooBig = false;
      let qi = 0;

      while (qi < queue.length) {
        const ck = queue[qi++]!;
        const c = unpackVox3Key(ck);
        if (c.y <= -1) { grounded = true; break; }
        for (const [ndx, ndy, ndz] of dirs) {
          const nx = c.x + ndx;
          const ny = c.y + ndy;
          const nz = c.z + ndz;
          if (!isPrimCoordInChunk(nx, ny, nz)) continue;
          const nk = vox3Key(nx, ny, nz);
          if (seen.has(nk)) continue;
          const nv = grid.get(nk);
          if (!nv || nv.shape === 0 || nv.shape === 15) continue;
          if (ny <= -1) { grounded = true; break; }
          seen.add(nk);
          if (cluster.length >= maxClusterSize) { tooBig = true; break; }
          cluster.push(nk);
          queue.push(nk);
        }
        if (grounded || tooBig) break;
      }

      for (const k of seen) visited.add(k);
      if (!grounded && !tooBig) {
        for (const k of cluster) {
          const c = unpackVox3Key(k);
          const v = grid.get(k);
          if (v) detached.push({ ...c, value: v });
        }
      }
    }
  }
  return detached;
};

/** Continuous height fraction [0..1] inside a wedge/stairs/slab primitive at local (fx, fz) ∈ [0,1)^2. */
export const primitiveTopFraction = (v: PrimitiveValue, fx: number, fz: number): number => {
  if (v.shape === 2) return (v.rot & 4) ? 1.0 : 0.5; // slab bottom half = 0.5, top half = 1.0
  if (v.shape === 3 || v.shape === 10) {
    // wedge/stairs slope rises along local +Z rotated by (rot & 3) * 90deg
    const yaw = v.rot & 3;
    const t = yaw === 0 ? fz : yaw === 1 ? fx : yaw === 2 ? 1 - fz : 1 - fx;
    if (v.shape === 10) return t < 0.5 ? 0.5 : 1.0;
    return Math.max(0.05, Math.min(1, t));
  }
  if (v.shape === 8) return 0.9; // panel
  return 1.0;
};

/** Check if a primitive acts as a sittable chair/bench seat. */
export const isSittablePrimitive = (v: PrimitiveValue | undefined): boolean =>
  !!v && (v.shape === 2 || v.shape === 10) && (v.rot & 4) === 0;

/** Reference export helper so consumers know which chunk key format a sub-chunk buffer uses. */
export const subchunkFormatOf = (bytes: Uint8Array): 'v3-primitive' | 'v25-voxel' | 'unknown' => {
  if (!bytes.length) return 'unknown';
  if (bytes[0] === PRIMITIVE_MAGIC) return 'v3-primitive';
  if (bytes[0] === LEGACY_VOXEL_MAGIC) return 'v25-voxel';
  return 'unknown';
};
export type { ChunkKey };
