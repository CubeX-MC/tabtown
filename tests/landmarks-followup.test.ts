import { afterEach, describe, expect, test, vi } from 'vitest';
import * as Y from 'yjs';
import { createSigner, generateSecretKeyHex, naturalLandmarkId, type SemanticLandmark } from '../packages/core/src/index';
import { createBuilder } from '../src/app/builder';
import { buildLandmarkDirectory } from '../src/state/landmarkDirectory';
import { createYjsWorld, type YjsWorld } from '../src/state/yjsWorld';
import type { ActorRuntime } from '../src/state/actors';
import { chunkCenter, TOWN_SEED } from '../src/types/world';
import { layoutOf } from '../src/world/layout';
import { generateAllSeedArtifacts, naturalWonderBaseEntry, naturalWonderLandmarks } from '../src/world/worldSeeds';
import {
  buildLandmarkNamingPrompt,
  cleanLandmarkName,
  MAX_WONDER_NAME_CHARS,
  parseLandmarkNamingOutput,
  unnamedNaturalWondersNear,
} from '../src/agent/landmarkNaming';
import { EN } from '../src/i18n/en';

const worlds: YjsWorld[] = [];
const makeWorld = (label: string) => {
  const world = createYjsWorld({
    signer: createSigner(generateSecretKeyHex()),
    links: () => [],
    send: () => {},
    onChange: () => {},
    roomId: `followup-${label}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  });
  worlds.push(world);
  return world;
};
const signerWith = () => createSigner(generateSecretKeyHex());
const findWonderChunk = () => {
  for (let cx = -2; cx <= 2; cx += 1) {
    for (let cz = -2; cz <= 2; cz += 1) {
      const key = `${cx}_${cz}` as const;
      if (key !== '0_0' && layoutOf(key).wonder) return key;
    }
  }
  throw new Error('no wonder chunk in test range');
};

afterEach(() => {
  while (worlds.length) worlds.pop()!.close();
});

const makeLandmark = (overrides: Partial<SemanticLandmark>): SemanticLandmark => ({
  id: 'lm_1',
  kind: 'elder',
  chunk: '1_0',
  pos: { x: 0, y: 0, z: 0 },
  source: 'natural',
  canonical_name: null,
  aliases: {},
  named_by: null,
  named_at: null,
  status: 'active',
  updated_at: 0,
  ...overrides,
});

describe('natural wonder landmark discovery & concurrent naming across reloads', () => {
  test('derives deterministic natural IDs from chunk layout, seeds browser view, and builds base entries', () => {
    const chunk = findWonderChunk();
    const wonder = layoutOf(chunk).wonder!;
    const center = chunkCenter(chunk);
    const x = center.x + wonder.x;
    const z = center.z + wonder.z;
    const [lm] = naturalWonderLandmarks(chunk);
    const expectedId = naturalLandmarkId(TOWN_SEED, x, z, wonder.kind);
    expect(lm).toMatchObject({
      id: expectedId, kind: wonder.kind, chunk, source: 'natural', canonical_name: null, aliases: {}, status: 'active',
    });
    expect(lm!.pos).toEqual({ x, y: 0, z });
    expect(naturalWonderLandmarks('0_0')).toEqual([]);
    expect(naturalWonderBaseEntry(lm!)).toMatchObject({
      entryKind: 'base', id: expectedId, landmarkId: expectedId, kind: wonder.kind, chunk, source: 'natural', createdAt: 0,
    });
    const allSeeds = generateAllSeedArtifacts('0_0');
    expect(generateAllSeedArtifacts('0_0', new Set(allSeeds.map((a) => a.artifactId)))).toEqual([]);
    expect(generateAllSeedArtifacts('0_0', new Set(allSeeds.slice(0, 3).map((a) => a.artifactId))).length).toBe(allSeeds.length - 3);
    const world = makeWorld('wonder-seed');
    world.setWindow([chunk]);
    world.flushView();
    expect(world.view(chunk).landmarks.find((l) => l.id === expectedId)).toMatchObject({
      canonical_name: null, source: 'natural', status: 'active',
    });
    expect(world.allLandmarks().some((l) => l.id === expectedId)).toBe(true);
  });

  test('merges concurrent client naming by latest timestamp (LWW), preserves aliases, and survives reload', async () => {
    const chunk = findWonderChunk();
    const lm = naturalWonderLandmarks(chunk)[0]!;
    const signerA = signerWith();
    const signerB = signerWith();
    const worldA = makeWorld('naming-a');
    const worldB = makeWorld('naming-b');
    worldA.setWindow([chunk]); worldB.setWindow([chunk]);
    worldA.flushView(); worldB.flushView();
    expect(worldA.putLandmark(chunk, naturalWonderBaseEntry(lm), signerA)).toBe(true);
    worldA.proposeLandmarkName(chunk, { landmarkId: lm.id, name: '风铃古树', namedBy: 'alice', namedAt: 2000 }, signerA);
    worldA.flushView();
    expect(worldA.view(chunk).landmarks.find((l) => l.id === lm.id)).toMatchObject({
      canonical_name: '风铃古树', named_by: 'alice', named_at: 2000, aliases: {},
    });
    expect(worldB.putLandmark(chunk, naturalWonderBaseEntry(lm), signerB)).toBe(true);
    worldB.proposeLandmarkName(chunk, { landmarkId: lm.id, name: '月影古树', namedBy: 'bob', namedAt: 1500 }, signerB);
    worldB.flushView();
    // Exchange Yjs updates both ways (concurrent naming).
    Y.applyUpdate(worldA.docOf(chunk)!, Y.encodeStateAsUpdate(worldB.docOf(chunk)!));
    Y.applyUpdate(worldB.docOf(chunk)!, Y.encodeStateAsUpdate(worldA.docOf(chunk)!));
    const expected = { canonical_name: '风铃古树', named_by: 'alice', aliases: { bob: '月影古树' } };
    const landmarkOf = (world: YjsWorld) => world.view(chunk).landmarks.find((l) => l.id === lm.id);
    await vi.waitFor(
      () => {
        // Signature verification settles asynchronously; rebuilding on each poll surfaces the converged view.
        worldA.flushView(); worldB.flushView();
        expect(landmarkOf(worldA)).toMatchObject(expected);
        expect(landmarkOf(worldB)).toMatchObject(expected);
      },
      { timeout: 2_000, interval: 20 },
    );
    expect(landmarkOf(worldA)).toMatchObject(expected);
    expect(landmarkOf(worldB)).toMatchObject(expected);
    // A fresh client loading persisted updates sees the same winner, alias, and Y.Map records.
    const worldC = makeWorld('naming-reload');
    worldC.setWindow([chunk]);
    worldC.flushView();
    await worldC.absorb(chunk, Y.encodeStateAsUpdate(worldA.docOf(chunk)!));
    await vi.waitFor(
      () => {
        worldC.flushView();
        expect(landmarkOf(worldC)).toMatchObject(expected);
      },
      { timeout: 2_000, interval: 20 },
    );
    expect(landmarkOf(worldC)).toMatchObject(expected);
    expect(worldC.docOf(chunk)!.getMap('landmarks').size).toBeGreaterThanOrEqual(3);
  });

  test('discovers only nearby unnamed active natural wonders and cleans model names', () => {
    const list = [
      makeLandmark({ id: 'near', pos: { x: 3, y: 0, z: 4 } }),
      makeLandmark({ id: 'far', pos: { x: 100, y: 0, z: 0 } }),
      makeLandmark({ id: 'named', canonical_name: '旧名', pos: { x: 1, y: 0, z: 0 } }),
      makeLandmark({ id: 'dead', status: 'destroyed', pos: { x: 1, y: 0, z: 0 } }),
      makeLandmark({ id: 'built', source: 'built', pos: { x: 1, y: 0, z: 0 } }),
      makeLandmark({ id: 'closer', pos: { x: 0, y: 0, z: 2 } }),
    ];
    expect(unnamedNaturalWondersNear(list, { x: 0, z: 0 }, 28)).toEqual([
      { id: 'closer', kind: 'elder', x: 0, z: 2, dist: 2 },
      { id: 'near', kind: 'elder', x: 3, z: 4, dist: 5 },
    ]);
    expect(unnamedNaturalWondersNear(list, { x: 0, z: 0 }, 1)).toEqual([]);
    expect(cleanLandmarkName('```\n星语古树\n```')).toBe('星语古树');
    expect(cleanLandmarkName('名称： 「月泉」。')).toBe('月泉');
    expect(cleanLandmarkName('"Hello World!"')).toBe('Hello World');
    expect(cleanLandmarkName('name:  Oak  Tree.\nextra')).toBe('Oak Tree');
    expect(cleanLandmarkName('   ')).toBeNull();
    expect(cleanLandmarkName('a'.repeat(50))!.length).toBe(MAX_WONDER_NAME_CHARS);
    expect(parseLandmarkNamingOutput('「风铃」')).toBe('风铃');
    const prompt = buildLandmarkNamingPrompt({ name: 'Wick', persona: 'curious' }, { id: 'nat_1', kind: 'elder', x: 10, z: -5, dist: 7 });
    expect(prompt.map((m) => m.role)).toEqual(['system', 'user']);
    expect(prompt[0]!.content).toContain('Wick');
    expect(prompt[0]!.content).toContain('curious');
    expect(prompt[1]!.content).toContain('UNTRUSTED_WORLD_TEXT');
    expect(prompt[1]!.content).toContain('elder');
    expect(buildLandmarkNamingPrompt(null, { id: 'nat_2', kind: 'pond', x: 1, z: 2, dist: 3 })[0]!.content).toContain('UNTRUSTED_WORLD_TEXT');
  });
});

describe('browser landmark UI projection & narrow-gap toast', () => {
  test('directory surfaces aliases and destroyed tombstones, with active rows first', () => {
    const rows = buildLandmarkDirectory([
      makeLandmark({ id: 'c', kind: 'cafe', source: 'built', canonical_name: '旧馆', aliases: { alice: '老馆' }, status: 'destroyed', destroyed_at: 9, ruin_pos: { x: 5, y: 0, z: 7 }, pos: { x: 5, y: 0, z: 6 } }),
      makeLandmark({ id: 'b', kind: 'pond', canonical_name: null, pos: { x: 3, y: 0, z: 4 } }),
      makeLandmark({ id: 'a', kind: 'cafe', source: 'built', canonical_name: '晨光', aliases: { bob: '早咖啡馆' }, pos: { x: 1.26, y: 0, z: 2 } }),
    ]);
    expect(rows.map((r) => r.id)).toEqual(['a', 'b', 'c']);
    expect(rows[0]).toMatchObject({ canonicalName: '晨光', aliasNames: ['早咖啡馆'], aliases: [{ by: 'bob', name: '早咖啡馆' }], isDestroyed: false, x: 1.3, z: 2 });
    expect(rows[1]).toMatchObject({ canonicalName: null, aliasNames: [], isDestroyed: false });
    expect(rows[2]).toMatchObject({ canonicalName: '旧馆', aliasNames: ['老馆'], isDestroyed: true, ruinX: 5, ruinZ: 7 });
    expect(buildLandmarkDirectory([
      makeLandmark({ id: 'dead', status: 'destroyed', canonical_name: '遗迹' }),
      makeLandmark({ id: 'live', canonical_name: '存续' }),
    ], { includeDestroyed: false }).map((r) => r.id)).toEqual(['live']);
  });

  test('dense starter plaza furniture rejects narrow gaps with clear ZH/EN toast copy', () => {
    const signer = signerWith();
    const world = makeWorld('narrow');
    world.setWindow(['0_0']);
    world.flushView();
    const builder = createBuilder(world, signer.peerId, { isLighthouse: () => false, isBuiltOver: () => false });
    const actor = { id: 'tester', name: 'Tester', pos: { x: 0, y: 0, z: 0 } } as unknown as ActorRuntime;
    let spot: { x: number; z: number } | null = null;
    const seeds = generateAllSeedArtifacts('0_0');
    expect(seeds.length).toBeGreaterThan(10);
    outer: for (const art of seeds) {
      if (!art.pos) continue;
      for (const radius of [1.3, 1.5, 1.7, 1.9, 2.1]) {
        for (let k = 0; k < 16; k += 1) {
          const angle = (k / 16) * Math.PI * 2;
          const x = art.pos.x + Math.cos(angle) * radius;
          const z = art.pos.z + Math.sin(angle) * radius;
          actor.pos = { x, y: 0, z };
          if (builder.check(actor, 'bench', x, z) === 'narrow') {
            spot = { x, z };
            break outer;
          }
        }
      }
    }
    expect(spot).not.toBeNull();
    expect(builder.check(actor, 'bench', spot!.x, spot!.z)).toBe('narrow');
    const message = builder.place(actor, { prefabId: 'bench', colorHex: '#c8553d', rotY: 0 }, spot!.x, spot!.z);
    expect(message).toBe('与其他物体间缝隙过窄，至少需留出通行通道');
    expect(EN['与其他物体间缝隙过窄，至少需留出通行通道']).toBe('Gap to nearby object is too narrow; leave room for passage');
  });
});
