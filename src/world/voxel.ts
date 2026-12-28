/**
 * 语义体素数据层（纯逻辑，无渲染/UI）。
 * 区块 16×16×16，1m 网格，限高 16；材质 0..15（0=空气）。
 * 网络只同步稀疏差分：每个方块打包为一个 Uint16（x4|z4|y4|mat4），
 * 再按“间隔+连续段+材质”做 RLE，绝不把每方块塞进 Y.Map 独立键值。
 */
import { t } from '../i18n';
export const VOXEL_SIZE = 16;
export const VOXEL_CELLS = VOXEL_SIZE ** 3;
export const VOXEL_MATERIALS = 16;

export interface VoxelEntry { x: number; y: number; z: number; material: number }

const check = (v: number, name: string) => {
  if (!Number.isInteger(v) || v < 0 || v >= VOXEL_SIZE) throw new RangeError(`${name} 超出 0..15：${v}`);
};
export const voxelIndex = (x: number, y: number, z: number): number => {
  check(x, 'x'); check(y, 'y'); check(z, 'z');
  return (y << 8) | (z << 4) | x;
};
export const packVoxel = ({ x, y, z, material }: VoxelEntry): number => {
  check(x, 'x'); check(y, 'y'); check(z, 'z');
  if (!Number.isInteger(material) || material < 0 || material >= VOXEL_MATERIALS) throw new RangeError(`material 超出 0..15：${material}`);
  return (material << 12) | (y << 8) | (z << 4) | x;
};
export const unpackVoxel = (packed: number): VoxelEntry => ({
  x: packed & 15, z: (packed >> 4) & 15, y: (packed >> 8) & 15, material: (packed >> 12) & 15,
});

const writeVarint = (out: number[], value: number) => {
  let v = value;
  do { const b = v & 0x7f; v >>>= 7; out.push(v ? b | 0x80 : b); } while (v);
};
const readVarint = (bytes: Uint8Array, state: { at: number }): number => {
  let value = 0; let shift = 0;
  for (;;) {
    if (state.at >= bytes.length) throw new Error('体素差分数据截断');
    const b = bytes[state.at++]!;
    value |= (b & 0x7f) << shift;
    if (!(b & 0x80)) return value >>> 0;
    shift += 7;
    if (shift > 28) throw new Error('体素差分 varint 过长');
  }
};

/** 稀疏差分：只存改动格，同格后写覆盖先写 */
export class VoxelDelta {
  private cells = new Map<number, number>();
  set(entry: VoxelEntry): this { this.cells.set(voxelIndex(entry.x, entry.y, entry.z), entry.material); return this; }
  delete(x: number, y: number, z: number): this { return this.set({ x, y, z, material: 0 }); }
  get(x: number, y: number, z: number): number | undefined { return this.cells.get(voxelIndex(x, y, z)); }
  get size(): number { return this.cells.size; }
  entries(): VoxelEntry[] {
    return [...this.cells.entries()].sort((a, b) => a[0] - b[0])
      .map(([index, material]) => ({ x: index & 15, z: (index >> 4) & 15, y: (index >> 8) & 15, material }));
  }
  /** RLE 编码：按索引排序，连续同材质合并为一段 */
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
    if (count > VOXEL_CELLS) throw new Error('体素差分格数超限');
    const delta = new VoxelDelta();
    let prevEnd = -1; let seen = 0;
    while (seen < count) {
      const gap = readVarint(bytes, state);
      const run = readVarint(bytes, state);
      if (!run || seen + run > count) throw new Error('体素差分段长非法');
      if (state.at >= bytes.length) throw new Error('体素差分数据截断');
      const material = bytes[state.at++]!;
      if (material >= VOXEL_MATERIALS) throw new Error('体素材质非法');
      const start = prevEnd + 1 + gap;
      if (start + run > VOXEL_CELLS) throw new Error('体素差分越界');
      for (let k = 0; k < run; k += 1) {
        const index = start + k;
        delta.cells.set(index, material);
      }
      prevEnd = start + run - 1;
      seen += run;
    }
    if (state.at !== bytes.length) throw new Error('体素差分有多余字节');
    return delta;
  }
  /** 把差分应用到 4096 字节的区块材质数组 */
  applyTo(cells: Uint8Array): Uint8Array {
    if (cells.length !== VOXEL_CELLS) throw new RangeError('区块数组须为 4096 字节');
    for (const [index, material] of this.cells) cells[index] = material;
    return cells;
  }
}

/** 两份区块快照之间的稀疏差分 */
export const diffVoxels = (before: Uint8Array, after: Uint8Array): VoxelDelta => {
  if (before.length !== VOXEL_CELLS || after.length !== VOXEL_CELLS) throw new RangeError('区块数组须为 4096 字节');
  const delta = new VoxelDelta();
  for (let i = 0; i < VOXEL_CELLS; i += 1) {
    if (before[i] !== after[i]) delta.set({ x: i & 15, z: (i >> 4) & 15, y: (i >> 8) & 15, material: after[i]! });
  }
  return delta;
};

/** 语义材质表：下标即材质编号，0 为空气。颜色与小镇现有配色同源 */
export interface VoxelMaterial { name: string; color: string; emissive?: string; opacity?: number }
export const VOXEL_PALETTE: readonly VoxelMaterial[] = [
  { name: t('空气'), color: '#000000', opacity: 0 },
  { name: t('木板'), color: '#b98a52' },
  { name: t('原木'), color: '#7a5230' },
  { name: t('石砖'), color: '#8d9299' },
  { name: t('红砖'), color: '#b0563f' },
  { name: t('白墙'), color: '#f2ead8' },
  { name: t('青瓦'), color: '#4f6d7a' },
  { name: t('草皮'), color: '#6d9a4f' },
  { name: t('泥土'), color: '#8a6642' },
  { name: t('沙'), color: '#e3cf9e' },
  { name: t('玻璃'), color: '#a8d8dc', opacity: 0.45 },
  { name: t('灯芯'), color: '#ffd98a', emissive: '#ffb84d' },
  { name: t('陶土'), color: '#c8553d' },
  { name: t('竹'), color: '#a9b86b' },
  { name: t('深岩'), color: '#4a4f57' },
  { name: t('雪'), color: '#f7fafc' },
];

const NEIGHBOURS: readonly (readonly [number, number, number])[] = [
  [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
];

/**
 * 渲染前的埋藏剔除：六个邻居都在区块内且非空气的方块完全看不见，不生成实例。
 * 区块边缘一律保留（邻居区块未知，宁可多画不可缺面）。
 * 材质编号非法的格子直接跳过——快照可能来自不可信的邻居，不能让它拖垮渲染。
 */
export const visibleVoxels = (cells: Uint8Array): VoxelEntry[] => {
  if (cells.length !== VOXEL_CELLS) throw new RangeError('区块数组须为 4096 字节');
  const solidAt = (x: number, y: number, z: number): boolean =>
    x >= 0 && x < VOXEL_SIZE && y >= 0 && y < VOXEL_SIZE && z >= 0 && z < VOXEL_SIZE
    && cells[voxelIndex(x, y, z)] !== 0 && cells[voxelIndex(x, y, z)]! < VOXEL_MATERIALS;
  const out: VoxelEntry[] = [];
  for (let y = 0; y < VOXEL_SIZE; y += 1) {
    for (let z = 0; z < VOXEL_SIZE; z += 1) {
      for (let x = 0; x < VOXEL_SIZE; x += 1) {
        const material = cells[voxelIndex(x, y, z)]!;
        if (!material || material >= VOXEL_MATERIALS) continue;
        if (NEIGHBOURS.every(([dx, dy, dz]) => solidAt(x + dx, y + dy, z + dz))) continue;
        out.push({ x, y, z, material });
      }
    }
  }
  return out;
};

/** 按材质分组：一组一个 InstancedMesh，绘制调用数不超过材质种数 */
export const groupVoxelsByMaterial = (entries: readonly VoxelEntry[]): { material: number; entries: VoxelEntry[] }[] => {
  const groups = new Map<number, VoxelEntry[]>();
  for (const entry of entries) {
    const group = groups.get(entry.material);
    if (group) group.push(entry);
    else groups.set(entry.material, [entry]);
  }
  return [...groups.entries()].sort((a, b) => a[0] - b[0]).map(([material, list]) => ({ material, entries: list }));
};
