/**
 * P3.4：有界 LRU 缓存（纯 TypeScript，无 DOM/Three 依赖）。
 *
 * 超过容量时淘汰最久未访问的条目，并回调 onEvict（用于 BufferGeometry 等资源的 dispose()）。
 * get() 会刷新访问顺序；has() 不刷新。值允许为 null（用于缓存“无几何”的结论）。
 */
/** Default cap for every visited-chunk lookup cache (layout, seeds, biomes, building metadata, voxel walls). */
export const MAX_CHUNK_CACHE_ENTRIES = 64;

export class BoundedLruCache<K, V> {
  private readonly map = new Map<K, V>();
  private readonly capacity: number;
  private readonly onEvict: (value: V, key: K) => void;

  constructor(capacity: number, onEvict: (value: V, key: K) => void = () => {}) {
    if (!Number.isInteger(capacity) || capacity < 1) throw new Error('BoundedLruCache capacity must be a positive integer');
    this.capacity = capacity;
    this.onEvict = onEvict;
  }

  get size(): number {
    return this.map.size;
  }

  has(key: K): boolean {
    return this.map.has(key);
  }

  /** 读取并刷新为最近使用；不存在时返回 undefined。 */
  get(key: K): V | undefined {
    if (!this.map.has(key)) return undefined;
    const value = this.map.get(key) as V;
    this.map.delete(key);
    this.map.set(key, value);
    return value;
  }

  /** 写入（覆盖旧值时对旧值同样触发 onEvict）；超出容量时淘汰最旧条目。 */
  set(key: K, value: V): void {
    if (this.map.has(key)) {
      const prev = this.map.get(key) as V;
      this.map.delete(key);
      if (prev !== value) this.onEvict(prev, key);
    }
    this.map.set(key, value);
    while (this.map.size > this.capacity) {
      const oldest = this.map.keys().next();
      if (oldest.done) break;
      const evictedKey = oldest.value;
      const evicted = this.map.get(evictedKey) as V;
      this.map.delete(evictedKey);
      this.onEvict(evicted, evictedKey);
    }
  }

  /** Remove one entry without invoking onEvict (explicitly discarded, e.g. empty voxel plot). */
  delete(key: K): boolean {
    return this.map.delete(key);
  }

  /** 清空并对所有条目触发 onEvict。 */
  clear(): void {
    const entries = [...this.map.entries()];
    this.map.clear();
    for (const [key, value] of entries) this.onEvict(value, key);
  }
}
