import type { ChunkKey } from '../adapters/index.js';
import {
  isPrimCoordInChunk,
  PRIM_CHUNK_W,
  TERRAIN_Y_MIN,
  unpackVox3Key,
  vox3Key,
  voxelMatToPrimitive,
  type PrimitiveEntry,
  type PrimitiveValue,
} from '../protocol/primitives.js';
import { generateSeedVoxels, unpackVoxelIndexKey } from '../protocol/voxels.js';

/**
 * TabTown v3: 100% Deterministic Pure-Geometric Seed World Generator.
 * Generates terrain (y = -2..-1), water ponds, cross avenues, plaza mosaic,
 * geometric trees/pines/bushes/flowers, civic landmarks (fountain, library,
 * bell tower, board, portal, lamps), and pitched-roof cottages as white/painted
 * geometric primitives (zero bytes on the network — only deltas sync!).
 */

const hashInt = (seed: number, a: number, b: number, c: number): number => {
  let h = (seed ^ Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(c, 2246822519)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

const put = (map: Map<number, PrimitiveValue>, x: number, y: number, z: number, v: PrimitiveValue) => {
  if (!isPrimCoordInChunk(x, y, z)) return;
  if (v.shape === 0) map.delete(vox3Key(x, y, z));
  else map.set(vox3Key(x, y, z), v);
};

const CUBE = (color: number, finish: PrimitiveValue['finish'] = 0, rot = 0): PrimitiveValue => ({
  shape: 1, rot, color, finish, flags: 0,
});
const SLAB = (color: number, finish: PrimitiveValue['finish'] = 2, rot = 0): PrimitiveValue => ({
  shape: 2, rot, color, finish, flags: 0,
});
const WEDGE = (color: number, rot: number, finish: PrimitiveValue['finish'] = 2): PrimitiveValue => ({
  shape: 3, rot, color, finish, flags: 0,
});
const PYRAMID = (color: number, finish: PrimitiveValue['finish'] = 2): PrimitiveValue => ({
  shape: 4, rot: 0, color, finish, flags: 0,
});
const CYL = (color: number, finish: PrimitiveValue['finish'] = 2): PrimitiveValue => ({
  shape: 5, rot: 0, color, finish, flags: 0,
});
const CONE = (color: number, finish: PrimitiveValue['finish'] = 7): PrimitiveValue => ({
  shape: 6, rot: 0, color, finish, flags: 0,
});
const ARCH = (color: number, rot: number, finish: PrimitiveValue['finish'] = 2): PrimitiveValue => ({
  shape: 7, rot, color, finish, flags: 0,
});
const PANEL = (color: number, rot: number, finish: PrimitiveValue['finish'] = 0): PrimitiveValue => ({
  shape: 8, rot, color, finish, flags: 0,
});
const ROD = (color: number, finish: PrimitiveValue['finish'] = 6): PrimitiveValue => ({
  shape: 9, rot: 0, color, finish, flags: 0,
});
const FRAME = (color: number, finish: PrimitiveValue['finish'] = 3): PrimitiveValue => ({
  shape: 13, rot: 0, color, finish, flags: 0,
});
const LEAF = (color: number): PrimitiveValue => ({
  shape: 14, rot: 0, color, finish: 7, flags: 0,
});
const WATER: PrimitiveValue = { shape: 15, rot: 0, color: 15, finish: 5, flags: 0 };
const GLOW = (color = 4): PrimitiveValue => ({ shape: 1, rot: 0, color, finish: 4, flags: 0 });

const placeOak = (map: Map<number, PrimitiveValue>, x: number, z: number, blossom = false) => {
  const c1 = blossom ? 7 : 17;
  const c2 = blossom ? 8 : 16;
  put(map, x, 0, z, CYL(24, 1));
  put(map, x, 1, z, CYL(24, 1));
  put(map, x, 2, z, CYL(24, 1));
  for (let dx = -1; dx <= 1; dx += 1) {
    for (let dz = -1; dz <= 1; dz += 1) {
      if (Math.abs(dx) + Math.abs(dz) <= 2) put(map, x + dx, 3, z + dz, LEAF((dx + dz) % 2 === 0 ? c1 : c2));
    }
  }
  put(map, x, 4, z, LEAF(c1));
  put(map, x + 1, 4, z, LEAF(c2));
  put(map, x - 1, 4, z, LEAF(c2));
  put(map, x, 4, z + 1, LEAF(c2));
  put(map, x, 4, z - 1, LEAF(c2));
};

const placePine = (map: Map<number, PrimitiveValue>, x: number, z: number, snowy = false) => {
  const c = snowy ? 31 : 19;
  const cDark = snowy ? 12 : 18;
  put(map, x, 0, z, CYL(24, 1));
  put(map, x, 1, z, CYL(24, 1));
  put(map, x, 2, z, CONE(cDark));
  put(map, x, 3, z, CONE(c));
  put(map, x, 4, z, PYRAMID(c, 7));
};

const addCottageRoof = (
  map: Map<number, PrimitiveValue>,
  x0: number, x1: number, z0: number, z1: number, y: number, color: number,
) => {
  // Pitched wedge roof along Z axis for visual richness beyond plain flat cubes
  const midZ = (z0 + z1) / 2;
  for (let z = z0; z <= z1; z += 1) {
    for (let x = x0; x <= x1; x += 1) {
      if (z < midZ - 0.1) put(map, x, y + 1, z, WEDGE(color, 0, 2)); // rises south (+Z)
      else if (z > midZ + 0.1) put(map, x, y + 1, z, WEDGE(color, 2, 2)); // rises north (-Z)
      else put(map, x, y + 1, z, SLAB(color, 2));
    }
  }
  put(map, x1 - 1, y + 2, z0 + 1, CYL(26, 2)); // cute stone chimney
};

const biomeThemeFor = (cx: number, cz: number, seed: number) => {
  const r = hashInt(seed, cx, cz, 71);
  if (r < 0.2) return { grassA: 2, grassB: 3, rock: 5, foliage: 18, mode: 'desert' as const };
  if (r < 0.35) return { grassA: 31, grassB: 25, rock: 26, foliage: 19, mode: 'snow' as const };
  if (r < 0.55) return { grassA: 20, grassB: 16, rock: 26, foliage: 21, mode: 'maple' as const };
  return { grassA: 17, grassB: 16, rock: 26, foliage: 17, mode: 'meadow' as const };
};

const buildTownCenterLandmarks = (map: Map<number, PrimitiveValue>) => {
  // 1. Fountain at world (0, 0) -> local (32, 32)
  const fx = 32;
  const fz = 32;
  for (let dx = -3; dx <= 3; dx += 1) {
    for (let dz = -3; dz <= 3; dz += 1) {
      const d = Math.hypot(dx, dz);
      if (d <= 2.3) {
        put(map, fx + dx, -1, fz + dz, CUBE(14, 2)); // jade tiled floor
        put(map, fx + dx, 0, fz + dz, WATER);
      } else if (d <= 3.35) {
        put(map, fx + dx, 0, fz + dz, SLAB(25, 2)); // beveled stone rim
      }
    }
  }
  put(map, fx, 0, fz, CYL(25, 2));
  put(map, fx, 1, fz, CYL(14, 2));
  put(map, fx, 2, fz, SLAB(4, 6));
  put(map, fx, 3, fz, CONE(13, 4)); // glowing prism finial

  // 2. Library aligned with LANDMARKS.library (-25..-13, -22..-13) -> local (7..18, 10..18)
  const lx0 = 7;
  const lx1 = 18;
  const lz0 = 10;
  const lz1 = 18;
  for (let z = lz0; z <= lz1; z += 1) {
    for (let x = lx0; x <= lx1; x += 1) {
      put(map, x, 0, z, CUBE(1, 1)); // warm wood floor
      const onEdge = x === lx0 || x === lx1 || z === lz0 || z === lz1;
      if (!onEdge) {
        put(map, x, 4, z, CUBE(11, 2));
        continue;
      }
      for (let y = 1; y <= 4; y += 1) {
        const isCorner = (x === lx0 || x === lx1) && (z === lz0 || z === lz1);
        put(map, x, y, z, isCorner ? CYL(25, 2) : CUBE(1, 2));
      }
    }
  }
  // Arched south doorway facing plaza (x = 13, z = 18)
  put(map, 13, 0, lz1, SLAB(25, 2));
  map.delete(vox3Key(13, 1, lz1));
  map.delete(vox3Key(13, 2, lz1));
  put(map, 13, 3, lz1, ARCH(25, 0, 2));
  // Prism glass windows & interior lantern
  put(map, 10, 2, lz1, FRAME(13, 3));
  put(map, 16, 2, lz1, FRAME(13, 3));
  put(map, 10, 2, lz0, FRAME(13, 3));
  put(map, 16, 2, lz0, FRAME(13, 3));
  put(map, 13, 3, 14, GLOW(4));
  // Interior bookshelves (painted timber blocks)
  put(map, 9, 1, 13, CUBE(6, 1));
  put(map, 9, 2, 13, CUBE(11, 1));
  put(map, 17, 1, 13, CUBE(14, 1));
  put(map, 17, 2, 13, CUBE(3, 1));
  addCottageRoof(map, lx0, lx1, lz0, lz1, 4, 11);

  // 3. Bell Tower at world (-8.5, 7.5) -> local (23, 39)
  const bx = 23;
  const bz = 39;
  for (const dx of [-1, 1]) {
    for (const dz of [-1, 1]) {
      put(map, bx + dx, 0, bz + dz, CUBE(27, 2));
      put(map, bx + dx, 1, bz + dz, ROD(23, 1));
      put(map, bx + dx, 2, bz + dz, ROD(23, 1));
    }
  }
  put(map, bx, 2, bz, GLOW(4));
  for (let dx = -1; dx <= 1; dx += 1) {
    for (let dz = -1; dz <= 1; dz += 1) put(map, bx + dx, 3, bz + dz, SLAB(5, 2));
  }
  put(map, bx, 4, bz, PYRAMID(5, 2));

  // 4. Bulletin Board at world (8.5, -8.5) -> local (40, 23)
  put(map, 39, 0, 23, ROD(23, 1));
  put(map, 41, 0, 23, ROD(23, 1));
  put(map, 39, 1, 23, PANEL(0, 0, 0));
  put(map, 40, 1, 23, PANEL(0, 0, 0));
  put(map, 41, 1, 23, PANEL(0, 0, 0));
  put(map, 39, 2, 23, WEDGE(5, 0, 2));
  put(map, 40, 2, 23, WEDGE(5, 0, 2));
  put(map, 41, 2, 23, WEDGE(5, 0, 2));

  // 5. Portal Gate at world (0, -19) -> local (32, 13)
  put(map, 30, 0, 13, CYL(25, 2));
  put(map, 30, 1, 13, CYL(25, 2));
  put(map, 30, 2, 13, CYL(25, 2));
  put(map, 34, 0, 13, CYL(25, 2));
  put(map, 34, 1, 13, CYL(25, 2));
  put(map, 34, 2, 13, CYL(25, 2));
  put(map, 31, 3, 13, CUBE(25, 2));
  put(map, 32, 3, 13, ARCH(25, 0, 2));
  put(map, 33, 3, 13, CUBE(25, 2));
  put(map, 32, 1, 13, FRAME(13, 4));
  put(map, 32, 2, 13, FRAME(13, 4));

  // 6. Turing Stall (-8.5, -7.5 -> 23, 24) & NoteBox (8.5, 7.5 -> 40, 39)
  put(map, 22, 0, 24, SLAB(22, 1));
  put(map, 23, 0, 24, SLAB(22, 1));
  put(map, 24, 0, 24, SLAB(22, 1));
  put(map, 22, 1, 24, ROD(23, 1));
  put(map, 24, 1, 24, ROD(23, 1));
  put(map, 22, 2, 24, WEDGE(11, 0, 0));
  put(map, 23, 2, 24, WEDGE(0, 0, 0));
  put(map, 24, 2, 24, WEDGE(11, 0, 0));

  put(map, 40, 0, 39, CUBE(23, 1));
  put(map, 40, 1, 39, SLAB(4, 4));

  // 7. Ring of 8 geometric plaza lamp posts
  for (let i = 0; i < 8; i += 1) {
    const a = Math.PI / 8 + (i / 8) * Math.PI * 2;
    const lx = Math.round(32 + Math.cos(a) * 12.2);
    const lz = Math.round(32 + Math.sin(a) * 12.2);
    put(map, lx, 0, lz, ROD(28, 6));
    put(map, lx, 1, lz, ROD(28, 6));
    put(map, lx, 2, lz, GLOW(4));
  }

  // 8. Tranquil West Pond (local 11..17, 34..38 -> world -21..-15, 2..6)
  for (let z = 34; z <= 38; z += 1) {
    for (let x = 11; x <= 17; x += 1) {
      const d = Math.hypot((x - 14) / 3.2, (z - 36) / 2.2);
      if (d <= 0.85) {
        put(map, x, -2, z, CUBE(27, 2));
        put(map, x, -1, z, WATER);
      } else if (d <= 1.15) {
        put(map, x, -1, z, CUBE(25, 2));
      }
    }
  }

  // 9. Stylized voxel chairs & table near plaza cafe edge
  put(map, 36, 0, 29, SLAB(0, 1)); // unpainted white chair seat!
  put(map, 36, 1, 29, PANEL(0, 0, 1));
  put(map, 38, 0, 29, ROD(0, 1));  // white table
  put(map, 38, 1, 29, SLAB(0, 1));
  put(map, 40, 0, 29, SLAB(0, 1));
  put(map, 40, 1, 29, PANEL(0, 2, 1));

  // 10. Crisp geometric flora framing the town center
  const oaks: Array<[number, number, boolean]> = [
    [25, 6, true], [26, 8, false], [52, 26, false], [54, 34, true],
    [48, 52, false], [38, 56, false], [26, 54, true], [14, 30, false],
    [2, 14, false], [60, 8, false], [60, 56, false], [4, 6, true],
  ];
  for (const [ox, oz, blossom] of oaks) placeOak(map, ox, oz, blossom);
  const pines: Array<[number, number]> = [
    [3, 32], [58, 3], [60, 50], [2, 48], [24, 3], [36, 3],
  ];
  for (const [px, pz] of pines) placePine(map, px, pz, false);
  // Subtle wild flower tufts & bushes
  const flowerSpots: Array<[number, number, number]> = [
    [27, 45, 7], [28, 46, 4], [35, 46, 12], [20, 32, 8], [45, 36, 4], [46, 37, 7],
  ];
  for (const [fx0, fz0, col] of flowerSpots) put(map, fx0, 0, fz0, PYRAMID(col, 0));
};

/**
 * Generates the complete pure-geometric chunk grid (y ∈ [-2, 27]).
 * Preserves exact East Shelter (42..48, 0..3, 24..29) & NE Terrace ladder (44, 0..4, 12)
 * coordinates from v2.5 so all breach/climbing physics & E2E checks remain 100% intact.
 */
export const generateSeedPrimitiveGrid = (chunk: ChunkKey, worldSeed = 20260101): Map<number, PrimitiveValue> => {
  const map = new Map<number, PrimitiveValue>();
  const [cxRaw, czRaw] = chunk.split('_').map(Number);
  const cx = cxRaw ?? 0;
  const cz = czRaw ?? 0;
  const isTown = cx === 0 && cz === 0;
  const theme = biomeThemeFor(cx, cz, worldSeed);

  // Layer 1: Complete diggable terrain surface (y = -1) + underground soil/stone (y = -2)
  for (let z = 0; z < PRIM_CHUNK_W; z += 1) {
    for (let x = 0; x < PRIM_CHUNK_W; x += 1) {
      const wx = x - 32;
      const wz = z - 32;
      const dist = Math.hypot(wx, wz);
      const onRoad = Math.abs(wx) <= 2 || Math.abs(wz) <= 2;
      const plazaR = isTown ? 13 : 6.5;

      put(map, x, -2, z, CUBE(isTown || theme.mode === 'meadow' ? 30 : 26, 2)); // diggable dirt/stone layer

      if (dist <= plazaR) {
        const checker = (x + z) % 2 === 0;
        const onRing = isTown && dist >= 9.6 && dist <= 10.6;
        put(map, x, -1, z, CUBE(onRing ? 14 : checker ? 1 : 2, 2));
      } else if (onRoad) {
        put(map, x, -1, z, CUBE((x + z) % 3 === 0 ? 2 : 25, 2));
      } else {
        const n = hashInt(worldSeed, cx * 64 + x, cz * 64 + z, 5);
        put(map, x, -1, z, CUBE(n > 0.42 ? theme.grassA : theme.grassB, theme.mode === 'desert' ? 2 : 7));
      }
    }
  }

  // Layer 2: Migrate all editable v2.5 starter structures cleanly into primitives
  const legacySeed = generateSeedVoxels(chunk, worldSeed);
  for (const [k, mat] of legacySeed) {
    const { x, y, z } = unpackVoxelIndexKey(k);
    put(map, x, y, z, voxelMatToPrimitive(mat));
  }

  if (isTown) {
    buildTownCenterLandmarks(map);
    // Add charming pitched wedge roofs onto the starter cottages (leaving y=0..2 walls untouched!)
    addCottageRoof(map, 42, 48, 24, 29, 3, 5);
    addCottageRoof(map, 4, 10, 23, 28, 3, 5);
    addCottageRoof(map, 53, 59, 14, 19, 3, 6);
    addCottageRoof(map, 15, 21, 49, 54, 3, 11);
    addCottageRoof(map, 5, 10, 41, 46, 3, 9);
    addCottageRoof(map, 5, 10, 53, 58, 3, 5);
    return map;
  }

  // Outer procedural chunks: gentle terraced hills, pond, portal arch, geometric trees
  put(map, 30, 0, 28, CYL(25, 2));
  put(map, 30, 1, 28, CYL(25, 2));
  put(map, 34, 0, 28, CYL(25, 2));
  put(map, 34, 1, 28, CYL(25, 2));
  put(map, 32, 2, 28, ARCH(25, 0, 2));
  put(map, 32, 0, 28, FRAME(13, 4));

  for (let i = 0; i < 14; i += 1) {
    const tx = 4 + Math.floor(hashInt(worldSeed, cx, cz, 200 + i) * 56);
    const tz = 4 + Math.floor(hashInt(worldSeed, cx, cz, 300 + i) * 56);
    if (Math.hypot(tx - 32, tz - 32) < 9 || Math.abs(tx - 32) <= 3 || Math.abs(tz - 32) <= 3) continue;
    if (theme.mode === 'snow' || i % 3 === 0) placePine(map, tx, tz, theme.mode === 'snow');
    else placeOak(map, tx, tz, theme.mode === 'maple');
  }
  // Low terraced hill mound with walkable wedge slopes!
  const hx = 12 + Math.floor(hashInt(worldSeed, cx, cz, 401) * 8);
  const hz = 12 + Math.floor(hashInt(worldSeed, cx, cz, 402) * 8);
  for (let dx = -2; dx <= 2; dx += 1) {
    for (let dz = -2; dz <= 2; dz += 1) {
      if (Math.abs(dx) === 2 && Math.abs(dz) === 2) continue;
      put(map, hx + dx, 0, hz + dz, CUBE(theme.grassA, theme.mode === 'desert' ? 2 : 7));
    }
  }
  put(map, hx, 0, hz - 3, WEDGE(theme.grassB, 0, 7));
  put(map, hx, 0, hz + 3, WEDGE(theme.grassB, 2, 7));
  return map;
};

/** Helper to flatten a primitive map back into entries for diagnostics/tests. */
export const primitiveEntriesOf = (grid: ReadonlyMap<number, PrimitiveValue>): PrimitiveEntry[] => {
  const out: PrimitiveEntry[] = [];
  for (const [k, v] of grid) {
    const c = unpackVox3Key(k);
    if (c.y >= TERRAIN_Y_MIN) out.push({ ...c, ...v });
  }
  return out;
};
