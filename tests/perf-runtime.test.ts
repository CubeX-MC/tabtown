import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearSeedArtifactCache, cachedSeedArtifacts } from '../src/world/seedCache';
import { initialPerfRuntime, MAX_PERF_REDUCTION, PERF_MIN_DPR, perfRuntimeAt } from '../src/world/perfQuality';
import { patchIfChanged, useTownStore } from '../src/state/useTownStore';

afterEach(() => {
  useTownStore.setState({ metabolicByPeer: {} });
  clearSeedArtifactCache();
});

describe('runtime perf ladder', () => {
  it('degrades label/LOD/DPR monotonically, clamps input and matches the initial state', () => {
    const levels = Array.from({ length: MAX_PERF_REDUCTION + 1 }, (_, i) => perfRuntimeAt(i));
    for (let i = 1; i < levels.length; i += 1) {
      expect(levels[i]!.labelBudgetScale).toBeLessThanOrEqual(levels[i - 1]!.labelBudgetScale);
      expect(levels[i]!.lodScale).toBeLessThanOrEqual(levels[i - 1]!.lodScale);
      expect(levels[i]!.dprScale).toBeLessThanOrEqual(levels[i - 1]!.dprScale);
    }
    expect(levels[0]).toMatchObject({ reduction: 0, labelBudgetScale: 1, lodScale: 1, dprScale: 1, decor: true });
    expect(levels.at(-1)!.decor).toBe(false);
    expect(perfRuntimeAt(-3).reduction).toBe(0);
    expect(perfRuntimeAt(99).reduction).toBe(MAX_PERF_REDUCTION);
    expect(perfRuntimeAt(Number.NaN).reduction).toBe(0);
    expect(perfRuntimeAt(0)).toEqual(initialPerfRuntime());
    expect(PERF_MIN_DPR).toBeGreaterThan(0.5);
  });
});

describe('seed artifact cache', () => {
  it('returns the same objects per chunk and resolves physics once', () => {
    const first = cachedSeedArtifacts('0_0');
    const second = cachedSeedArtifacts('0_0');
    expect(second).toBe(first);
    expect(first.length).toBeGreaterThan(10);
    expect(first.every((artifact) => !!artifact.physics)).toBe(true);
    expect(cachedSeedArtifacts('1_0')).not.toBe(first);
    clearSeedArtifactCache();
    expect(cachedSeedArtifacts('0_0')).not.toBe(first);
  });
});

describe('patchIfChanged structural comparison', () => {
  it('skips structurally equal objects and triggers on nested changes', () => {
    const initial = { 'test:peer': { tier: 'calm' } } as never;
    useTownStore.setState({ metabolicByPeer: initial });
    const seen = vi.fn();
    const off = useTownStore.subscribe(seen);
    patchIfChanged('metabolicByPeer', { 'test:peer': { tier: 'calm' } } as never);
    expect(seen).not.toHaveBeenCalled();
    patchIfChanged('metabolicByPeer', { 'test:peer': { tier: 'faint' } } as never);
    expect(seen).toHaveBeenCalledTimes(1);
    off();
  });
});