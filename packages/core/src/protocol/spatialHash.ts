/**
 * 零依赖 2D 空间哈希网格（XZ 平面）。
 * 纯 TypeScript：不依赖 DOM / Three.js / Node 内置模块。
 *
 * 每个条目是一个带半径的圆（点 + radius）。插入/更新时按包围盒覆盖的 cell 登记；
 * 查询先按 cell 收集候选，再做精确几何判定，结果与全表暴力扫描一致。
 */

export const DEFAULT_SPATIAL_CELL_SIZE_M = 8;

interface SpatialEntry {
  x: number;
  z: number;
  radius: number;
  /** 登记过的 cell 键，便于 remove / 重登记 */
  cells: string[];
}

export interface SpatialHashGridOptions {
  cellSize?: number;
}

export class SpatialHashGrid<Id = string> {
  readonly cellSize: number;
  private readonly cells = new Map<string, Set<Id>>();
  private readonly entries = new Map<Id, SpatialEntry>();

  constructor(options: SpatialHashGridOptions = {}) {
    const size = options.cellSize ?? DEFAULT_SPATIAL_CELL_SIZE_M;
    if (!Number.isFinite(size) || size <= 0) throw new Error('SpatialHashGrid cellSize must be a positive finite number');
    this.cellSize = size;
  }

  get size(): number {
    return this.entries.size;
  }

  has(id: Id): boolean {
    return this.entries.has(id);
  }

  /** 插入或更新条目的位置与半径 */
  upsert(id: Id, x: number, z: number, radius = 0): void {
    const r = Math.max(0, Number.isFinite(radius) ? radius : 0);
    const existing = this.entries.get(id);
    if (existing) this.unregisterCells(id, existing);
    const entry: SpatialEntry = { x, z, radius: r, cells: [] };
    entry.cells = this.cellKeysFor(x - r, z - r, x + r, z + r);
    for (const key of entry.cells) {
      let bucket = this.cells.get(key);
      if (!bucket) {
        bucket = new Set<Id>();
        this.cells.set(key, bucket);
      }
      bucket.add(id);
    }
    this.entries.set(id, entry);
  }

  /** 删除条目（不存在时无副作用） */
  remove(id: Id): boolean {
    const existing = this.entries.get(id);
    if (!existing) return false;
    this.unregisterCells(id, existing);
    this.entries.delete(id);
    return true;
  }

  clear(): void {
    this.cells.clear();
    this.entries.clear();
  }

  /** 以 (x,z) 为圆心、r 为半径查询：条目圆心距 <= r + 条目半径 即命中 */
  queryRadius(x: number, z: number, r: number, out: Id[] = []): Id[] {
    const rad = Math.max(0, r);
    const seen = new Set<Id>();
    for (const key of this.cellKeysFor(x - rad, z - rad, x + rad, z + rad)) {
      const bucket = this.cells.get(key);
      if (!bucket) continue;
      for (const id of bucket) {
        if (seen.has(id)) continue;
        seen.add(id);
        const e = this.entries.get(id);
        if (!e) continue;
        if (Math.hypot(e.x - x, e.z - z) <= rad + e.radius) out.push(id);
      }
    }
    return out;
  }

  /** 查询与轴对齐包围盒相交的条目（条目以圆的包围盒参与判定） */
  queryAABB(minX: number, minZ: number, maxX: number, maxZ: number, out: Id[] = []): Id[] {
    const x0 = Math.min(minX, maxX);
    const x1 = Math.max(minX, maxX);
    const z0 = Math.min(minZ, maxZ);
    const z1 = Math.max(minZ, maxZ);
    const seen = new Set<Id>();
    for (const key of this.cellKeysFor(x0, z0, x1, z1)) {
      const bucket = this.cells.get(key);
      if (!bucket) continue;
      for (const id of bucket) {
        if (seen.has(id)) continue;
        seen.add(id);
        const e = this.entries.get(id);
        if (!e) continue;
        if (e.x + e.radius >= x0 && e.x - e.radius <= x1 && e.z + e.radius >= z0 && e.z - e.radius <= z1) out.push(id);
      }
    }
    return out;
  }

  private cellIndex(v: number): number {
    return Math.floor(v / this.cellSize);
  }

  private cellKeysFor(minX: number, minZ: number, maxX: number, maxZ: number): string[] {
    const ix0 = this.cellIndex(minX);
    const ix1 = this.cellIndex(maxX);
    const iz0 = this.cellIndex(minZ);
    const iz1 = this.cellIndex(maxZ);
    const keys: string[] = [];
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iz = iz0; iz <= iz1; iz++) keys.push(`${ix},${iz}`);
    }
    return keys;
  }

  private unregisterCells(id: Id, entry: SpatialEntry): void {
    for (const key of entry.cells) {
      const bucket = this.cells.get(key);
      if (!bucket) continue;
      bucket.delete(id);
      if (bucket.size === 0) this.cells.delete(key);
    }
  }
}
