/**
 * Minimal binary min-heap (zero DOM / Three.js / Node imports).
 * `lessThan` must be a strict weak ordering; equal elements pop in unspecified order,
 * so callers that need deterministic tie-breaking should embed a sequence number in the key.
 */
export class MinHeap<T> {
  private readonly items: T[] = [];
  private readonly lessThan: (a: T, b: T) => boolean;

  constructor(lessThan: (a: T, b: T) => boolean) {
    this.lessThan = lessThan;
  }

  get size(): number {
    return this.items.length;
  }

  peek(): T | undefined {
    return this.items[0];
  }

  push(item: T): void {
    const items = this.items;
    items.push(item);
    let i = items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!this.lessThan(items[i]!, items[parent]!)) break;
      [items[i], items[parent]] = [items[parent]!, items[i]!];
      i = parent;
    }
  }

  pop(): T | undefined {
    const items = this.items;
    if (items.length === 0) return undefined;
    const top = items[0]!;
    const last = items.pop()!;
    if (items.length > 0) {
      items[0] = last;
      let i = 0;
      const n = items.length;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let smallest = i;
        if (l < n && this.lessThan(items[l]!, items[smallest]!)) smallest = l;
        if (r < n && this.lessThan(items[r]!, items[smallest]!)) smallest = r;
        if (smallest === i) break;
        [items[i], items[smallest]] = [items[smallest]!, items[i]!];
        i = smallest;
      }
    }
    return top;
  }
}
