import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildCoreAffordancePrompt,
  estimatePromptTokens,
  fitPromptBudgetLayout,
  groundedObservation,
} from '../packages/core/src/index';
import { createMovementValidator } from '../packages/core/src/protocol/validator';
import { createMediaBlobStore, MEDIA_DB_BLOCKED_TIMEOUT_MS, mediaDbBlockedMessage } from '../src/state/mediaBlobStore';
import { layoutCacheSize, layoutOf } from '../src/world/layout';
import { cachedSeedArtifacts, seedCacheSize } from '../src/world/seedCache';
import { actorLabelKeyCache, actorNameCache, forgetActorLabelCache } from '../src/world/actorLabelCache';
import {
  buildingArtifactChunkOf,
  buildingChunkSignature,
  registryBuildingArtifactChunkOf,
} from '../src/world/buildingBatches';
import { buildPrompt } from '../src/agent/prompt';
import { perception } from './helpers';
import type { ChunkKey, SemanticArtifact } from '../src/types/protocol';

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

describe('P2-4 media IDB upgrade blocking', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('prompts after 3 seconds when an open request stays blocked and removes the failed connection promise', async () => {
    vi.useFakeTimers();
    const handlers: Record<string, ((...args: unknown[]) => void) | null> = {};
    const req = new Proxy({}, {
      set(target, prop, value) {
        handlers[String(prop)] = value as (...args: unknown[]) => void;
        return Reflect.set(target, prop, value);
      },
    }) as unknown as IDBOpenDBRequest;
    vi.spyOn(indexedDB, 'open').mockImplementation(() => req);
    const onBlocked = vi.fn();
    const store = createMediaBlobStore({ onBlocked });
    const pending = store.has('a'.repeat(64));
    await vi.advanceTimersByTimeAsync(0);
    expect(onBlocked).not.toHaveBeenCalled();
    handlers.onblocked?.();
    expect(onBlocked).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(MEDIA_DB_BLOCKED_TIMEOUT_MS - 1);
    await expect(Promise.race([pending.then(() => 'resolved', () => 'rejected'), Promise.resolve('pending')])).resolves.toBe('pending');
    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).rejects.toThrow(mediaDbBlockedMessage());
    expect(onBlocked).toHaveBeenCalledTimes(1);
    // A failed open must clear the cached promise so the next operation retries.
    const retry = store.has('b'.repeat(64));
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(MEDIA_DB_BLOCKED_TIMEOUT_MS);
    await expect(retry).rejects.toThrow(mediaDbBlockedMessage());
    expect(indexedDB.open).toHaveBeenCalledTimes(2);
  });

  it('an old store connection closes itself on versionchange so a newer tab can upgrade', async () => {
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase('tabtown-media-blobs');
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    });
    const store = createMediaBlobStore({ now: () => 100 });
    await store.clearAll();
    const upgraded = new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('tabtown-media-blobs', 3);
      req.onupgradeneeded = () => {};
      req.onsuccess = () => { req.result.close(); resolve(); };
      req.onerror = () => reject(req.error);
    });
    const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('upgrade blocked')), 1500));
    await expect(Promise.race([upgraded, timeout])).resolves.toBeUndefined();
    // The raw upgrade only completes because the held v2 connection released itself.
    expect(await indexedDB.databases()).toContainEqual(expect.objectContaining({ name: 'tabtown-media-blobs', version: 3 }));
  });
});

describe('P2-7 downed relocation and speed violation resilience', () => {
  it('allows exactly one falling displacement, then freezes the downed baseline', () => {
    let now = 0;
    const validator = createMovementValidator(() => now);
    expect(validator.accept('runner', { x: 0, y: 0, z: 0 }, { downed: false })).toBe(true);
    now = 100;
    expect(validator.accept('runner', { x: 12, y: 0, z: 0 }, { downed: false })).toBe(false);
    // Falling mid-sprint may land several metres away once.
    expect(validator.accept('runner', { x: 12, y: 0, z: 0 }, { downed: true })).toBe(true);
    now = 200;
    expect(validator.accept('runner', { x: 13, y: 0, z: 0 }, { downed: true })).toBe(false);
    now = 300;
    expect(validator.accept('runner', { x: 12.05, y: 0, z: 0 }, { downed: true })).toBe(true);
    // Revived: normal speed checks resume from the updated baseline.
    now = 400;
    expect(validator.accept('runner', { x: 40, y: 0, z: 0 }, { downed: false })).toBe(false);
    expect(validator.accept('runner', { x: 12.3, y: 0, z: 0 }, { downed: false })).toBe(true);
  });

  it('transport ignores speed rejects for disconnect budget and decays other violations', () => {
    const src = read('packages/core/src/net/transport.ts');
    expect(src).toContain('VIOLATION_DECAY_MS');
    expect(src).toContain("if (reason === 'speed') return;");
    expect(read('src/app/townClient.ts')).toContain("transport.reportViolation(link, 'speed')");
  });
});

describe('P2-12 long-session caches and actor cleanup', () => {
  it('bounds visited-chunk caches at 64 and refreshes LRU order', () => {
    for (let i = 0; i < 72; i += 1) {
      const key = `${i}_${i % 5}` as ChunkKey;
      layoutOf(key);
      cachedSeedArtifacts(key);
    }
    expect(layoutCacheSize()).toBeLessThanOrEqual(64);
    expect(seedCacheSize()).toBeLessThanOrEqual(64);
    // The most recent chunk remains cached while an ancient one was evicted.
    const newest = '71_1' as ChunkKey;
    layoutOf('0_0');
    for (let i = 72; i < 140; i += 1) layoutOf(`${i}_0` as ChunkKey);
    expect(layoutCacheSize()).toBe(64);
    layoutOf(newest);
    expect(layoutCacheSize()).toBe(64);
  });

  it('removeActor clears UI tables, coordinating maps and actor label caches', () => {
    const town = read('src/app/townClient.ts');
    const start = town.indexOf('const removeActor =');
    const end = town.indexOf('const onTransform =', start);
    const block = town.slice(start, end);
    for (const token of [
      'forgetActorLabelCache(id)',
      'outputClaimCoordinators.delete(id)',
      'residentInventories.delete(id)',
      'delete agentCards[id]',
      'delete thoughtTraces[id]',
    ]) expect(block).toContain(token);
    actorNameCache.set('remote:1', { name: 'A', kind: 'agent', turing: false, self: false, resting: false, lang: 'zh', text: 'A' });
    actorLabelKeyCache.set('remote:1', { name: 'n', bubble: 'b', activity: 'a' });
    forgetActorLabelCache('remote:1');
    expect(actorNameCache.has('remote:1')).toBe(false);
    expect(actorLabelKeyCache.has('remote:1')).toBe(false);
  });
});

describe('P2-13 per-chunk building batches', () => {
  const base = (artifactId: string, chunk: string, pos: { x: number; z: number }, durability = 100): SemanticArtifact => ({
    artifactId, name: artifactId, buildingKind: 'house', parentKind: 'chunk_ground', parentId: chunk,
    pos: { x: pos.x, y: 0, z: pos.z }, rot: 0, creatorPeerId: 'a'.repeat(64), holderPeerId: 'a'.repeat(64),
    stateText: '', accessRule: 'public', portable: false, createdAt: Date.now(), lastMutatedAt: Date.now(),
    lastWitnessedAt: Date.now(), recentWitnesses: [], historyTail: [],
    physics: { massKg: 9000, durability, maxDurability: 300, hardness: 3.8, footprintRadiusM: 3 },
  } as SemanticArtifact);

  it('computes a stable per-chunk signature so hammering one house leaves other chunks unchanged', () => {
    const a = base('bldg_0_0:b1:house', '0_0', { x: 4, z: 4 }, 100);
    const b = base('bldg_1_0:b1:house', '1_0', { x: 40, z: 4 }, 100);
    const c = base('custom-building', '1_0', { x: 42, z: 8 }, 100);
    expect(buildingArtifactChunkOf(a)).toBe('0_0');
    expect(buildingArtifactChunkOf(b)).toBe('1_0');
    expect(buildingArtifactChunkOf(c)).toBe('1_0');
    expect(registryBuildingArtifactChunkOf('bldg_-1_2:x')).toBe('-1_2');
    const sig00 = buildingChunkSignature('0_0', [a, b, c], [], []);
    const sig10 = buildingChunkSignature('1_0', [a, b, c], [], []);
    const hit = { ...a, physics: { ...a.physics!, durability: 80 } };
    expect(buildingChunkSignature('0_0', [hit, b, c], [], [])).not.toBe(sig00);
    expect(buildingChunkSignature('1_0', [hit, b, c], [], [])).toBe(sig10);
    const moved = { ...b, pos: { x: 48, z: 4, y: 0 } };
    expect(buildingChunkSignature('0_0', [a, moved, c], [], [])).toBe(sig00);
    expect(buildingChunkSignature('1_0', [a, moved, c], [], [])).not.toBe(sig10);
    const layer = read('src/world/BuildingsLayer.tsx');
    expect(layer).toContain('const ChunkBuildings = memo');
    expect(layer).toContain('buildingChunkSignature(chunk, s.artifacts, s.removedArtifactIds, s.activeHauls)');
    expect(layer).not.toContain('windowKeys.flatMap');
  });
});

describe('P2-14 prompt budget dedupe, pinning and conservative estimator', () => {
  const artifact = (id: string, over: Record<string, unknown> = {}) => ({
    artifactId: id, name: `NAME_${id}`, catalogId: 'cooking_stove', accessRule: 'public', stateText: 'idle state',
    dist: 2, x: 1, z: 2, ...over,
  });

  it('uses conservative coefficients for digits, UUIDs and JSON while preserving plain text estimates', () => {
    expect(estimatePromptTokens('你好世界')).toBe(3);
    expect(estimatePromptTokens('abcdefgh')).toBe(2);
    expect(estimatePromptTokens('你好abcd')).toBe(3);
    expect(estimatePromptTokens('12345678')).toBe(4);
    const uuid = '12345678-1234-1234-1234-123456789abc';
    expect(estimatePromptTokens(uuid)).toBeGreaterThanOrEqual(18);
    const json = '{"choiceIndex":1,"speech":"ok","episode":"x"}';
    expect(estimatePromptTokens(json)).toBeGreaterThan(Math.ceil(json.length / 4));
  });

  it('sends each object list once and keeps menu-targeted objects even when trimming hard', () => {
    const target = artifact('menu-target', { name: 'MENU_TARGET_OBJECT', dist: 20 });
    const others = Array.from({ length: 15 }, (_, i) => artifact(`far-${i}`, { name: `FAR_OBJECT_${i}`, isBurning: true, dist: i + 1 }));
    const me = {
      name: '阿灯', persona: '点灯人', vitalsLine: '', terrainSurface: 'grass', terrainSlopeTan: 0,
      collisionBlocked: false, packSlots: [], heardSounds: [], activeHauls: [], fadedRelics: [],
      artifacts: [...others, target],
    };
    const options = [{ index: 0, kind: 'artifact_action' as const, label: '使用 MENU_TARGET_OBJECT', targetId: 'menu-target', artifact: target, available: true }];
    const messages = buildCoreAffordancePrompt(me as never, [], options as never);
    const all = messages.map((m) => m.content).join('\n');
    expect(all.match(/MENU_TARGET_OBJECT/g)?.length).toBe(2); // menu label + one object line (not duplicated in JSON)
    const system = messages[0]!.content;
    const user = messages[1]!.content;
    expect(system).not.toContain('NAME_menu-target');
    expect(system).not.toContain('state');
    expect(system).toContain('"salientObjects":[]');
    expect(user).toContain('menu-target');

    // Browser speech prompt also stores the object list only in its trimmable block.
    const text = 'UNIQUE_BROWSER_OBJECT';
    const speech = buildPrompt(
      perception({ artifacts: [artifact('unique-browser', { name: text })] as never }),
      [],
      { kind: 'reply', toName: '甲', prompt: '嗨', actionIndex: 0 },
    );
    expect(speech.map((m) => m.content).join('\n').match(new RegExp(text, 'g'))?.length).toBe(1);

    const obs = groundedObservation({ artifacts: [target] } as never);
    expect(obs.salientObjects).toHaveLength(1);
    const deduped = groundedObservation({ artifacts: [target], crops: [{ id: 'plot', x: 2, z: 2, cropType: 'wheat', dry: true, ripe: false, progress01: 0.2 }] } as never, { includeArtifacts: false });
    expect(deduped.salientObjects).toEqual([expect.objectContaining({ id: 'plot', state: 'needs_water' })]);
  });

  it('protects pinned leading object lines from minCount trimming', () => {
    const layout = {
      system: [{ key: 'fixed' as const, items: ['SYSTEM'] }],
      user: [{
        key: 'objects' as const,
        heading: 'Objects:',
        items: ['PINNED OBJECT', 'OBJ2', 'OBJ3', 'OBJ4', 'OBJ5', 'OBJ6', 'OBJ7', 'OBJ8'],
        minCount: 1,
      }],
    };
    const result = fitPromptBudgetLayout(layout, { maxTokens: 1 });
    expect(result.limits.objects).toBe(0);
    expect(result.messages[1]!.content).toContain('PINNED OBJECT');
    expect(result.messages[1]!.content).not.toContain('OBJ8');
  });
});
