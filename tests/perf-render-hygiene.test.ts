import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCoalescedScheduler } from '../src/state/syncCoalesce';
import { acquireAvatar, clearAvatarCache, getAvatarCacheStats, MAX_AVATAR_CACHE, releaseAvatar } from '../src/world/avatar';
import { levelFor, loadQuality, PROFILES, saveQuality } from '../src/world/quality';
import { EN } from '../src/i18n/en';

afterEach(() => {
  clearAvatarCache();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('shared avatar geometry cache (join/leave churn & leak guard)', () => {
  it('reuses cached avatar geometries across rejoin cycles and stays bounded under MAX_AVATAR_CACHE', () => {
    const a1 = acquireAvatar(42);
    const a2 = acquireAvatar(42);
    expect(a2).toBe(a1);
    expect(getAvatarCacheStats()).toEqual({ size: 1, activeRefs: 2, maxSize: MAX_AVATAR_CACHE });

    releaseAvatar(42);
    expect(getAvatarCacheStats().activeRefs).toBe(1);
    releaseAvatar(42);
    expect(getAvatarCacheStats().activeRefs).toBe(0);

    // Rapidly acquire and release 45 unique seeds (> MAX_AVATAR_CACHE = 32): cache evicts unreferenced LRU entries cleanly
    for (let i = 1; i <= 45; i += 1) {
      acquireAvatar(1000 + i);
      releaseAvatar(1000 + i);
    }
    const stats = getAvatarCacheStats();
    expect(stats.activeRefs).toBe(0);
    expect(stats.size).toBeLessThanOrEqual(MAX_AVATAR_CACHE);

    // Re-acquiring a hot seed returns the exact cached geometry object without rebuilding
    const hot1 = acquireAvatar(1045);
    releaseAvatar(1045);
    const hot2 = acquireAvatar(1045);
    expect(hot2).toBe(hot1);
    releaseAvatar(1045);
  });
});

describe('Graphics Quality presets (High / Balanced / Performance)', () => {
  it('calibrates DPR, shadows, grass tufts, and motes per tier', () => {
    expect(PROFILES.low).toMatchObject({ maxDpr: 1, shadow: 0, tufts: 0, motes: 0, hasPost: false });
    expect(PROFILES.normal).toMatchObject({ maxDpr: 1.5, shadow: 1024, hasPost: false });
    expect(PROFILES.normal.tufts).toBeGreaterThan(0);
    expect(PROFILES.normal.tufts).toBeLessThan(PROFILES.ultra.tufts);
    expect(PROFILES.ultra).toMatchObject({ maxDpr: 2, shadow: 2048, hasPost: true });
    expect(levelFor('auto', false)).toBe('normal');
    expect(levelFor('auto', true)).toBe('low');
    expect(levelFor('ultra', true)).toBe('ultra');
  });

  it('persists quality choice in localStorage and provides EN translations', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
    });
    saveQuality('ultra');
    expect(loadQuality()).toBe('ultra');
    saveQuality('low');
    expect(loadQuality()).toBe('low');
    for (const key of [
      '画质模式',
      '流畅',
      '标准',
      '高',
      '桌面默认标准，触屏设备默认流畅',
      'DPR 1、仅接触阴影、精简粒子与草丛，帧率最稳',
      'DPR ≤ 1.5、1024 柔和阴影与适中粒子，多人同屏流畅',
      'DPR ≤ 2、2048 阴影、高密草木与泛光，适合独立显卡',
    ]) {
      expect(EN[key], `Missing EN translation: ${key}`).toBeTruthy();
    }
  });
});

describe('Yjs remote sync burst coalescer', () => {
  it('collapses rapid remote bursts into a single trailing call while allowing instant flush and cancel', () => {
    vi.useFakeTimers();
    const run = vi.fn();
    const s = createCoalescedScheduler(64, run);

    s.schedule();
    s.schedule();
    s.schedule();
    expect(s.isPending()).toBe(true);
    expect(run).not.toHaveBeenCalled();

    vi.advanceTimersByTime(63);
    expect(run).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(run).toHaveBeenCalledTimes(1);
    expect(s.isPending()).toBe(false);

    // Local write flush runs immediately and clears pending timer
    s.schedule();
    s.flush();
    expect(run).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(100);
    expect(run).toHaveBeenCalledTimes(2);

    // Cancel suppresses queued execution
    s.schedule();
    s.cancel();
    vi.advanceTimersByTime(100);
    expect(run).toHaveBeenCalledTimes(2);
  });
});

describe('render hygiene static invariants', () => {
  it('keeps haul_pose free of full Yjs syncWorldView rebuilds and ActorMesh free of full artifacts array subscription', () => {
    const actorMesh = readFileSync(resolve(process.cwd(), 'src/world/ActorMesh.tsx'), 'utf8');
    const townClient = readFileSync(resolve(process.cwd(), 'src/app/townClient.ts'), 'utf8');
    const buildings = readFileSync(resolve(process.cwd(), 'src/world/BuildingsLayer.tsx'), 'utf8');

    expect(actorMesh).not.toContain('useTownStore((s) => s.artifacts)');
    expect(actorMesh).toContain('acquireAvatar');
    expect(actorMesh).toContain('releaseAvatar');
    expect(buildings).toContain('memo(');
    expect(buildings).not.toContain('useTownStore((s) => s.artifacts);');

    const haulPoseIdx = townClient.indexOf("case 'haul_pose':");
    expect(haulPoseIdx).toBeGreaterThan(-1);
    const haulPoseBlock = townClient.slice(haulPoseIdx, haulPoseIdx + 700);
    expect(haulPoseBlock).not.toContain('syncWorldView()');
    expect(townClient).toContain('onChange: () => remoteWorldSync.schedule()');
  });
});
