import { bytesToBase64 } from '../net/binary.js';

/**
 * Pure semantic voxel RLE codec shared across browser and headless daemon.
 * Plot is 16×16×16 (1m cells), material 0..15 (0 = air). Zero DOM / i18n.
 */
export const VOXEL_SIZE = 16;
export const VOXEL_CELLS = VOXEL_SIZE ** 3;
export const VOXEL_MATERIALS = 16;

export interface VoxelEntry {
  x: number;
  y: number;
  z: number;
  material: number;
}

const check = (v: number, name: string) => {
  if (!Number.isInteger(v) || v < 0 || v >= VOXEL_SIZE) throw new RangeError(`${name} out of 0..15: ${v}`);
};

export const voxelIndex = (x: number, y: number, z: number): number => {
  check(x, 'x');
  check(y, 'y');
  check(z, 'z');
  return (y << 8) | (z << 4) | x;
};

export const packVoxel = ({ x, y, z, material }: VoxelEntry): number => {
  check(x, 'x');
  check(y, 'y');
  check(z, 'z');
  if (!Number.isInteger(material) || material < 0 || material >= VOXEL_MATERIALS) {
    throw new RangeError(`material out of 0..15: ${material}`);
  }
  return (material << 12) | (y << 8) | (z << 4) | x;
};

export const unpackVoxel = (packed: number): VoxelEntry => ({
  x: packed & 15,
  z: (packed >> 4) & 15,
  y: (packed >> 8) & 15,
  material: (packed >> 12) & 15,
});

const writeVarint = (out: number[], value: number) => {
  let v = value;
  do {
    const b = v & 0x7f;
    v >>>= 7;
    out.push(v ? b | 0x80 : b);
  } while (v);
};

const readVarint = (bytes: Uint8Array, state: { at: number }): number => {
  let value = 0;
  let shift = 0;
  for (;;) {
    if (state.at >= bytes.length) throw new Error('Voxel delta truncated');
    const b = bytes[state.at++]!;
    value |= (b & 0x7f) << shift;
    if (!(b & 0x80)) return value >>> 0;
    shift += 7;
    if (shift > 28) throw new Error('Voxel delta varint too long');
  }
};

/** Sparse delta: stores only modified cells; later writes overwrite earlier ones. */
export class VoxelDelta {
  private cells = new Map<number, number>();
  set(entry: VoxelEntry): this { this.cells.set(voxelIndex(entry.x, entry.y, entry.z), entry.material); return this; }
  delete(x: number, y: number, z: number): this { return this.set({ x, y, z, material: 0 }); }
  get(x: number, y: number, z: number): number | undefined { return this.cells.get(voxelIndex(x, y, z)); }
  get size(): number { return this.cells.size; }
  entries(): VoxelEntry[] {
    return [...this.cells.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([index, material]) => ({ x: index & 15, z: (index >> 4) & 15, y: (index >> 8) & 15, material }));
  }
  /** RLE encode sorted entries, collapsing adjacent same-material cells. */
  encode(): Uint8Array {
    const sorted = [...this.cells.entries()].sort((a, b) => a[0] - b[0]);
    const out: number[] = [];
    writeVarint(out, sorted.length);
    let prevEnd = -1;
    for (let i = 0; i < sorted.length;) {
      const [index, material] = sorted[i]!;
      let run = 1;
      while (i + run < sorted.length && sorted[i + run]![0] === index + run && sorted[i + run]![1] === material) run += 1;
      writeVarint(out, index - prevEnd - 1);
      writeVarint(out, run);
      out.push(material);
      prevEnd = index + run - 1;
      i += run;
    }
    return Uint8Array.from(out);
  }
  static decode(bytes: Uint8Array): VoxelDelta {
    const state = { at: 0 };
    const count = readVarint(bytes, state);
    if (count > VOXEL_CELLS) throw new Error('Voxel delta count exceeds plot');
    const delta = new VoxelDelta();
    let prevEnd = -1;
    let seen = 0;
    while (seen < count) {
      const gap = readVarint(bytes, state);
      const run = readVarint(bytes, state);
      if (!run || seen + run > count) throw new Error('Voxel delta invalid run length');
      if (state.at >= bytes.length) throw new Error('Voxel delta truncated');
      const material = bytes[state.at++]!;
      if (material >= VOXEL_MATERIALS) throw new Error('Voxel delta invalid material');
      const start = prevEnd + 1 + gap;
      if (start + run > VOXEL_CELLS) throw new Error('Voxel delta out of bounds');
      for (let k = 0; k < run; k += 1) delta.cells.set(start + k, material);
      prevEnd = start + run - 1;
      seen += run;
    }
    if (state.at !== bytes.length) throw new Error('Voxel delta has trailing bytes');
    return delta;
  }
  applyTo(cells: Uint8Array): Uint8Array {
    if (cells.length !== VOXEL_CELLS) throw new RangeError('Chunk array must be 4096 bytes');
    for (const [index, material] of this.cells) cells[index] = material;
    return cells;
  }
}

export const diffVoxels = (before: Uint8Array, after: Uint8Array): VoxelDelta => {
  if (before.length !== VOXEL_CELLS || after.length !== VOXEL_CELLS) {
    throw new RangeError('Chunk array must be 4096 bytes');
  }
  const delta = new VoxelDelta();
  for (let i = 0; i < VOXEL_CELLS; i += 1) {
    if (before[i] !== after[i]) delta.set({ x: i & 15, z: (i >> 4) & 15, y: (i >> 8) & 15, material: after[i]! });
  }
  return delta;
};

/** Encode sparse voxel entries directly to base64 RLE wire format. */
export const encodeVoxelDeltaRle = (entries: ReadonlyArray<VoxelEntry>): string => {
  const delta = new VoxelDelta();
  for (const e of entries) {
    if (e.x >= 0 && e.x < VOXEL_SIZE && e.y >= 0 && e.y < VOXEL_SIZE && e.z >= 0 && e.z < VOXEL_SIZE && e.material >= 0 && e.material < VOXEL_MATERIALS) {
      delta.set(e);
    }
  }
  return bytesToBase64(delta.encode());
};
