import { describe, expect, test } from 'vitest';
import { BoundedLruCache } from '../src/world/boundedCache';

describe('P3.4 bounded LRU cache (building geometry eviction)', () => {
  test('evicts the least recently used entry beyond capacity and disposes it via onEvict', () => {
    const evicted: string[] = [];
    const cache = new BoundedLruCache<string, number>(3, (_v, k) => evicted.push(k));
    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('c', 3);
    expect(cache.get('a')).toBe(1); // refresh a → b is now oldest
    cache.set('d', 4);
    expect(evicted).toEqual(['b']);
    expect(cache.has('b')).toBe(false);
    expect(cache.size).toBe(3);
    cache.set('e', 5);
    expect(evicted).toEqual(['b', 'c']);
  });

  test('has() does not refresh recency and null values are cached as results', () => {
    const evicted: string[] = [];
    const cache = new BoundedLruCache<string, null>(2, (_v, k) => evicted.push(k));
    cache.set('x', null);
    cache.set('y', null);
    expect(cache.has('x')).toBe(true);
    cache.set('z', null);
    expect(evicted).toEqual(['x']);
    expect(cache.has('x')).toBe(false);
  });

  test('overwriting a key evicts the previous value once and clear() releases everything', () => {
    const released: number[] = [];
    const cache = new BoundedLruCache<string, number>(4, (v) => released.push(v));
    cache.set('k', 1);
    cache.set('k', 2);
    expect(released).toEqual([1]);
    cache.set('j', 3);
    cache.clear();
    expect(released.sort()).toEqual([1, 2, 3]);
    expect(cache.size).toBe(0);
  });

  test('rejects a non-positive capacity', () => {
    expect(() => new BoundedLruCache<string, number>(0)).toThrow();
  });
});
