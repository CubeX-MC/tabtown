import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import * as Y from 'yjs';
import { createSigner, generateSecretKeyHex } from '../packages/core/src/crypto/signing';
import { artifactMutatePayload } from '../packages/core/src/protocol/artifactMutate';
import { LANDMARKS_MAP_NAME, readLandmarksFromDoc } from '../packages/core/src/protocol/landmarks';
import type { PeerId, SignedEnvelope } from '../packages/core/src/protocol/types';
import { createWorldSeeds, generateAllSeedArtifacts as coreSeeds } from '../packages/core/src/seeds/worldSeeds';
import { createBuildingRegistry } from '../packages/core/src/seeds/townBuildings';
import { chunkStatePath } from '../packages/daemon/src/adapters/chunkStore';
import type { ExtendedTransportAdapter } from '../packages/daemon/src/adapters/webrtc';
import { createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';
import { cachedSeedArtifacts } from '../src/world/seedCache';
import { naturalWonderLandmarks } from '../src/world/worldSeeds';

const stops: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  while (stops.length) await stops.pop()!().catch(() => {});
});

const bootDaemon = async (
  saved?: { chunkKey: string; pos: { x: number; y: number; z: number } },
  persist: { dataDir?: string } = {},
) => {
  const storage = createMemoryStorage();
  if (saved) await storage.set('state:citizen', { ...saved, lastSavedAt: 0 });
  let handler: ((env: SignedEnvelope<unknown>, from: PeerId) => void) | null = null;
  const transport = {
    kind: 'loopback', appId: 'tabtown', roomId: 'seed-parity',
    start: async () => {}, stop: async () => {}, setChunks: () => {}, send: () => {}, broadcast: () => {},
    onMessage: (next: (env: SignedEnvelope<unknown>, from: PeerId) => void) => { handler = next; return () => { handler = null; }; },
    peers: () => [],
    peerMeta: () => ({ chunk: '0_0', interest: ['0_0'], device: 'dev' }),
    sendTransform: () => {},
  } as unknown as ExtendedTransportAdapter;
  const daemon = await createDaemonCitizen({
    displayName: 'Keeper', chunks: ['0_0'], storage, transport, nativeStepMs: 0, antiEntropyMs: 0,
    ...(persist.dataDir ? { dataDir: persist.dataDir, roomId: 'seed-parity' } : {}),
  });
  await daemon.start();
  stops.push(() => daemon.stop());
  const call = (name: string, args: Record<string, unknown>) =>
    daemon.callTool(name, args) as Promise<{ ok: boolean; error?: string; data?: unknown }>;
  const artifacts = () => daemon.readResource('town://artifacts') as Array<{ artifactId: string; stateText: string }>;
  const remote = createSigner(generateSecretKeyHex());
  const receive = async (payload: unknown) => {
    handler?.(remote.sign(payload) as SignedEnvelope<unknown>, remote.peerId);
    await new Promise((resolve) => setTimeout(resolve, 100));
  };
  const remoteActorId = `${remote.peerId.slice(0, 24)}:self`;
  return { call, artifacts, receive, remoteActorId, stop: () => daemon.stop() };
};

const idsOf = (list: ReadonlyArray<{ artifactId: string }>) => list.map((a) => a.artifactId).sort();

describe('seed artifact parity between browser and daemon', () => {
  test.each(['0_0', '2_1', '-3_4', '12_-12'] as const)('daemon exposes the browser seed set of chunk %s', async (chunk) => {
    const d = await bootDaemon();
    const [cx, cz] = chunk.split('_').map(Number);
    expect(await d.call('travel_chunk', { cx, cz })).toMatchObject({ ok: true });

    const browser = idsOf(cachedSeedArtifacts(chunk));

    expect(browser.some((id) => id.startsWith('bld:'))).toBe(true);
    expect(idsOf(d.artifacts())).toEqual(browser);
  }, 30_000);

  test('a translated registry changes text but never artifact ids', () => {
    const translated = createWorldSeeds(createBuildingRegistry((key) => `en:${key}`));

    const english = translated.generateAllSeedArtifacts('0_0');
    const source = coreSeeds('0_0');

    expect(idsOf(english)).toEqual(idsOf(source));
    expect(english.find((a) => a.artifactId === 'bld:0_0:b10:canteen:soup')?.name).toBe('en:今日菜单');
    expect(source.find((a) => a.artifactId === 'bld:0_0:b10:canteen:soup')?.name).toBe('今日菜单');
  });

  test('fills house numbers in canonical source names', () => {
    const { buildingsOfChunk } = createBuildingRegistry();

    const houses = buildingsOfChunk('2_1').filter((b) => b.role === 'house');

    expect(houses.map((b) => b.name)).toEqual(houses.map((_, i) => `${i + 1}号住宅`));
  });

  test('daemon can rewrite a building interior only from within reach', async () => {
    const d = await bootDaemon();
    const artifactId = 'bld:0_0:b10:canteen:soup';
    const mutate = () => d.call('mutate_artifact', { artifactId, actionVerb: 'write', newStateText: '今日加了蘑菇汤' });

    expect(await mutate()).toMatchObject({ ok: false, error: 'too_far' });
  }, 30_000);

  test('daemon rewrites a building interior it is standing next to', async () => {
    const soup = coreSeeds('0_0').find((a) => a.artifactId === 'bld:0_0:b10:canteen:soup')!;
    const d = await bootDaemon({ chunkKey: '0_0', pos: soup.pos! });

    const res = await d.call('mutate_artifact', { artifactId: soup.artifactId, actionVerb: 'write', newStateText: '今日加了蘑菇汤' });

    expect(res).toMatchObject({ ok: true });
    expect(d.artifacts().find((a) => a.artifactId === soup.artifactId)?.stateText).toContain('今日加了蘑菇汤');
  }, 30_000);

  test.each([
    { where: 'next to it', offsetM: 1, isApplied: true },
    { where: 'far away', offsetM: 30, isApplied: false },
  ])('daemon applies a remote interior rewrite from $where: $isApplied', async ({ offsetM, isApplied }) => {
    const soup = coreSeeds('0_0').find((a) => a.artifactId === 'bld:0_0:b10:canteen:soup')!;
    const d = await bootDaemon();
    await d.receive({ type: 'move', actorId: d.remoteActorId, pos: { ...soup.pos!, x: soup.pos!.x + offsetM } });

    await d.receive(artifactMutatePayload(soup, '0_0', { actionVerb: 'write', newStateText: '访客写下的菜单' }));

    const text = d.artifacts().find((a) => a.artifactId === soup.artifactId)!.stateText;
    expect(text.includes('访客写下的菜单')).toBe(isApplied);
  }, 30_000);
});

const wonderChunks = Array.from({ length: 7 }, (_, x) => Array.from({ length: 7 }, (_, z) => `${x - 3}_${z - 3}` as const))
  .flat()
  .filter((chunk) => naturalWonderLandmarks(chunk).length > 0)
  .slice(0, 3);

describe('natural wonder landmark parity between browser and daemon', () => {
  test.each(wonderChunks)('daemon names the wonder of chunk %s under the browser id', async (chunk) => {
    const [wonder] = naturalWonderLandmarks(chunk);
    const d = await bootDaemon();
    const [cx, cz] = chunk.split('_').map(Number);
    await d.call('travel_chunk', { cx, cz });

    const res = await d.call('name_landmark', { landmarkId: wonder!.id, name: '回声石' });

    expect(res).toMatchObject({
      ok: true,
      data: { id: wonder!.id, kind: wonder!.kind, chunk, pos: wonder!.pos, source: 'natural', canonical_name: '回声石' },
    });
  }, 30_000);

  test('a daemon name stays readable to a peer that derives no seeds for that chunk', async () => {
    const chunk = wonderChunks[0]!;
    const [wonder] = naturalWonderLandmarks(chunk);
    const dataDir = mkdtempSync(join(tmpdir(), 'tabtown-wonder-'));
    try {
      const d = await bootDaemon(undefined, { dataDir });
      const [cx, cz] = chunk.split('_').map(Number);
      await d.call('travel_chunk', { cx, cz });
      await d.call('name_landmark', { landmarkId: wonder!.id, name: '回声石' });
      await d.stop();

      const doc = new Y.Doc();
      const path = chunkStatePath(dataDir, 'seed-parity', chunk);
      if (existsSync(path)) Y.applyUpdate(doc, new Uint8Array(readFileSync(path)));

      expect(doc.getMap(LANDMARKS_MAP_NAME).has(wonder!.id)).toBe(true);
      expect(readLandmarksFromDoc(doc)).toMatchObject([{ id: wonder!.id, source: 'natural', canonical_name: '回声石' }]);
      doc.destroy();
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  }, 30_000);
});
