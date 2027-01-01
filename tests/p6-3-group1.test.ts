import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  ARTIFACT_FORGET_MS,
  CRDT_COLLECTIONS,
  PROTOCOL_VERSION,
  bytesToBase64,
  canHaulArtifact,
  chunkTopic,
  createSigner,
  enforceReadCaps,
  generateSecretKeyHex,
  globalPulseTopic,
  isArtifactSolid,
  resolveArtifactCollider,
  resolveArtifactPhysics,
  topicHash,
  writeCollectionEntry,
} from '../packages/core/src/index';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';
import { createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import type { ExtendedTransportAdapter } from '../packages/daemon/src/adapters/webrtc';
import { createStager } from '../src/world/propStages';
import { artifactToPlacedProp } from '../src/state/artifactProps';
import { isValidPose } from '../src/state/overlays';
import { seatSpotsForArtifact } from '../src/app/seats';
import { portalForArtifact } from '../src/app/portals';
import { isBuildable } from '../src/world/layout';
import { resolveCrosshairTarget } from '../src/world/crosshairTarget';
import { cleanupLegacyV1Storage } from '../src/state/legacyCleanup';
import { wipeLocalWorld } from '../src/state/yjsWorld';
import { kvGet, kvSet } from '../src/crypto/idb';
import type { PortalAnchor, SemanticArtifact } from '../src/types/protocol';

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');
const PEER = 'a'.repeat(64);

const makeArtifact = (over: Partial<SemanticArtifact> & { artifactId: string }): SemanticArtifact => ({
  name: over.artifactId,
  parentKind: 'chunk_ground',
  parentId: '1_0',
  pos: { x: 58, y: 0, z: 20 },
  rot: 0,
  creatorPeerId: PEER,
  holderPeerId: PEER,
  stateText: 'idle',
  accessRule: 'public',
  portable: false,
  createdAt: Date.now() - 1000,
  lastMutatedAt: Date.now() - 1000,
  lastWitnessedAt: Date.now() - 1000,
  recentWitnesses: [],
  historyTail: [],
  ...over,
} as SemanticArtifact);

const openDb = (name: string) => new Promise<void>((resolve, reject) => {
  const req = indexedDB.open(name, 1);
  req.onupgradeneeded = () => { req.result.createObjectStore('kv'); };
  req.onsuccess = () => { req.result.close(); resolve(); };
  req.onerror = () => reject(req.error);
});

const dbNames = async (): Promise<string[]> => (await indexedDB.databases()).map((d) => d.name ?? '');

const localMock = () => {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); },
    clear: () => { map.clear(); },
  };
};

describe('P2-1 lamp projection and batching', () => {
  it('derives live lamps strictly from artifacts and preserves activityKind', () => {
    const art = makeArtifact({
      artifactId: 'prop_lamp_1', propKind: 'lamp', activityKind: 'off', stateText: 'off',
      colorHex: '#123456', originPos: { x: 58, y: 0, z: 20 }, movedBy: 'actor-1',
    });
    const row = artifactToPlacedProp(art)!;
    expect(row).toMatchObject({ activityKind: 'off', colorHex: '#123456', originPos: { x: 58, y: 0, z: 20 }, movedBy: 'actor-1' });
    const stager = createStager();
    const lit = stager([{ ...row, activityKind: 'lit' }], 100);
    const off = stager([{ ...row, activityKind: 'off' }], 200);
    expect(off.hasChanged).toBe(true);
    expect(off.stages[0]!.signature).not.toBe(lit.stages[0]!.signature);
    const lampLight = read('src/world/LampLight.tsx');
    expect(lampLight).not.toMatch(/useTownStore\(\(s\) => s\.props\)|lampOf/);
    expect(lampLight).toContain('s.artifacts');
    expect(lampLight).toContain('isArtifactSolid');
    const layer = read('src/world/ArtifactPropsLayer.tsx');
    expect(layer).toContain('isLampOff(prop)');
    expect(read('src/world/propStages.ts')).toContain('p.activityKind');
  });
});

describe('P2-5 v1 residue cleanup', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('silently removes old localStorage, room KV and v1 IndexedDB namespaces without touching v2', async () => {
    const ls = localMock();
    vi.stubGlobal('localStorage', ls);
    ls.setItem('tabtown-player-v1:town:actor', '{}');
    ls.setItem('tabtown-output-redeemed:town', '[]');
    ls.setItem('tabtown-player-v2:town:actor', '{}');
    await openDb('town-v1-chunk-0_0');
    await openDb('town-v1-room-qa-chunk-0_0');
    await openDb('town-v2-chunk-0_0');
    await kvSet('town:claims', { old: true });
    await kvSet('v2:town:claims', { fresh: true });
    await cleanupLegacyV1Storage();
    expect(ls.getItem('tabtown-player-v1:town:actor')).toBeNull();
    expect(ls.getItem('tabtown-output-redeemed:town')).toBeNull();
    expect(ls.getItem('tabtown-player-v2:town:actor')).toBe('{}');
    const names = await dbNames();
    expect(names).not.toContain('town-v1-chunk-0_0');
    expect(names).not.toContain('town-v1-room-qa-chunk-0_0');
    expect(names).toContain('town-v2-chunk-0_0');
    expect(await kvGet('town:claims')).toBeUndefined();
    expect(await kvGet('v2:town:claims')).toEqual({ fresh: true });
  });

  it('wipeLocalWorld also removes residual v1 databases and App invokes cleanup at boot', async () => {
    await openDb('town-v1-room-old-chunk-3_0');
    await openDb('town-v2-room-old-chunk-3_0');
    await wipeLocalWorld();
    const names = await dbNames();
    expect(names).not.toContain('town-v1-room-old-chunk-3_0');
    expect(names).not.toContain('town-v2-room-old-chunk-3_0');
    expect(read('src/App.tsx')).toContain('cleanupLegacyV1Storage()');
  });
});

describe('P2-6 protocol v2 boundary', () => {
  it('uses town-v2 signaling topics and removes props/poses from the CRDT whitelist', () => {
    expect(PROTOCOL_VERSION).toBe(2);
    expect(chunkTopic('0_0')).toBe(topicHash('town-v2-chunk-0-0'));
    expect(globalPulseTopic()).toBe(topicHash('town-v2-global-pulse'));
    expect(CRDT_COLLECTIONS).not.toContain('props');
    expect(CRDT_COLLECTIONS).not.toContain('poses');
    const signer = createSigner(generateSecretKeyHex());
    const doc = new Y.Doc();
    expect(writeCollectionEntry(doc, 'props' as never, 'legacy', signer.sign({ id: 'legacy' }), { author: signer.peerId })).toBe(false);
    expect(writeCollectionEntry(doc, 'poses' as never, 'legacy', signer.sign({ id: 'legacy' }), { author: signer.peerId })).toBe(false);
    doc.destroy();
  });
});

describe('P2-8 single solidity predicate', () => {
  const now = 1_800_000_000_000;
  const chair = makeArtifact({
    artifactId: 'chair_solid', propKind: 'chair', parentId: '0_0', pos: { x: 0, y: 0, z: -1.5 },
    createdAt: now, lastMutatedAt: now, lastWitnessedAt: now,
  });

  it('rejects dismantled, depleted, hidden and 168h-forgotten artifacts in every consumer', () => {
    expect(isArtifactSolid(chair, now)).toBe(true);
    expect(isArtifactSolid(chair, now + ARTIFACT_FORGET_MS - 1)).toBe(true);
    expect(isArtifactSolid(chair, now + ARTIFACT_FORGET_MS)).toBe(false);
    expect(isArtifactSolid({ ...chair, dismantled: true }, now)).toBe(false);
    expect(isArtifactSolid({ ...chair, physics: { ...resolveArtifactPhysics(chair), durability: 0 } }, now)).toBe(false);
    expect(isArtifactSolid(chair, now, new Set([chair.artifactId]))).toBe(false);

    expect(resolveArtifactCollider(chair, now).solid).toBe(true);
    expect(resolveArtifactCollider(chair, now + ARTIFACT_FORGET_MS).solid).toBe(false);
    expect(seatSpotsForArtifact(chair, now)).toHaveLength(1);
    expect(seatSpotsForArtifact(chair, now + ARTIFACT_FORGET_MS)).toEqual([]);
    const ray = { origin: { x: 0, y: 0.5, z: 0 }, direction: { x: 0, y: 0, z: -1 } };
    const target = (at: number) => resolveCrosshairTarget({
      ray, playerPos: { x: 0, y: 0, z: 0 }, artifacts: [chair], actors: [], crops: [], animals: [], now: at,
    });
    expect(target(now)).toMatchObject({ kind: 'artifact', id: 'chair_solid' });
    expect(target(now + ARTIFACT_FORGET_MS)).toBeNull();
    const collisionSource = read('packages/core/src/protocol/collision.ts');
    const seatSource = read('src/app/seats.ts');
    const raySource = read('src/world/crosshairTarget.ts');
    expect(collisionSource).toContain('isArtifactSolid');
    expect(seatSource).toContain('isArtifactSolid');
    expect(raySource).toContain('isArtifactSolid');
    expect(read('packages/daemon/src/daemon.ts')).toContain('resolveArtifactCollider');
  });
});

describe('P2-9 portal gate physics and anchor ownership', () => {
  it('uses heavy fixed physics and resolves its plaza anchor for every removal path', () => {
    const gate = makeArtifact({ artifactId: 'prop_gate1', propKind: 'portal_gate', creatorPeerId: PEER, pos: { x: 50, y: 0, z: 10 } });
    const physics = resolveArtifactPhysics(gate);
    expect(physics).toMatchObject({ massKg: 25_000, maxDurability: 6_400, hardness: 3.8, haulable: false });
    expect(canHaulArtifact(gate)).toBe(false);
    const anchors: PortalAnchor[] = [{
      id: 'a1', propId: 'gate1', label: 'Gate', sourceChunk: '1_0', sourcePos: { x: 50, y: 0, z: 10 },
      targetChunk: '0_0', targetPos: { x: 11, y: 0, z: 10 }, creatorPeerId: PEER, createdAt: 1,
    }];
    expect(portalForArtifact(gate, anchors)?.id).toBe('a1');
    expect(portalForArtifact({ ...gate, propKind: 'bench' }, anchors)).toBeUndefined();
    const town = read('src/app/townClient.ts');
    expect(town).toContain('removePortalForArtifact(artifact);');
    expect(town.match(/removePortalForArtifact\(artifact\);/g)?.length).toBeGreaterThanOrEqual(2);
    expect(town).toContain('canHaulArtifact(artifact)');
    expect(read('packages/daemon/src/daemon.ts').match(/removePortalForArtifact\(art\);/g)?.length).toBeGreaterThanOrEqual(2);
  });
});

describe('P2-10 public furniture origin and mover snapshot', () => {
  it('projects originPos/movedBy without losing them and enforces the 4m bound', () => {
    let origin = { x: 58, y: 0, z: 20 };
    outer: for (let x = 36; x <= 60; x += 1) {
      for (let z = -28; z <= 28; z += 1) {
        if (isBuildable(x, z, 0.9) && isBuildable(x + 4, z, 0.9)) { origin = { x, y: 0, z }; break outer; }
      }
    }
    expect(isBuildable(origin.x, origin.z, 0.9)).toBe(true);
    const bench = makeArtifact({
      artifactId: 'prop_bench_move', propKind: 'bench', pos: { x: origin.x + 1, y: 0, z: origin.z },
      originPos: origin, movedBy: 'human-actor',
      createdAt: Date.now() - 1000, lastMutatedAt: Date.now() - 500, lastWitnessedAt: Date.now() - 500,
    });
    const row = artifactToPlacedProp(bench)!;
    expect(row.originPos).toEqual(origin);
    expect(row.movedBy).toBe('human-actor');
    expect(isValidPose(row, { pos: { x: origin.x + 4, y: 0, z: origin.z } })).toBe(true);
    expect(isValidPose(row, { pos: { x: origin.x + 4.2, y: 0, z: origin.z } })).toBe(false);
    const builder = read('src/app/builder.ts');
    expect(builder).toContain('originPos: artifact.originPos ??');
    expect(builder).toContain('movedBy: actor.id');
    expect(read('packages/core/src/protocol/artifactSync.ts')).toContain('...(record.originPos && { originPos: record.originPos })');
  });
});

describe('Daemon readCaps parity', () => {
  it('caps notes deterministically at 100 before exposing them', async () => {
    let msgHandler: ((env: never, from: string) => void) | null = null;
    const remote = createSigner(generateSecretKeyHex());
    const transport = {
      kind: 'node-datachannel', appId: 'tabtown', roomId: 'p63-caps',
      start: async () => {}, stop: async () => {}, setChunks: () => {},
      send: () => {}, broadcast: () => {},
      onMessage: (h: (env: never, from: string) => void) => { msgHandler = h; return () => { msgHandler = null; }; },
      peers: () => [remote.peerId], peerMeta: () => ({ chunk: '0_0', interest: ['0_0'], device: 'dev' }),
      sendTransform: () => {},
    } as unknown as ExtendedTransportAdapter;
    const daemon = await createDaemonCitizen({
      displayName: 'CapBot', chunks: ['0_0'], storage: createMemoryStorage(), transport, nativeStepMs: 0, antiEntropyMs: 0,
    });
    await daemon.start();
    try {
      const doc = new Y.Doc();
      for (let i = 0; i < 110; i += 1) {
        const note = {
          id: `cap-note-${i}`, title: `Cap ${i}`, body: 'body', authorPeerId: remote.peerId,
          authorName: 'Remote', authorKind: 'human' as const, createdAt: 10_000 + i, tags: [],
        };
        doc.getMap('notes').set(note.id, remote.sign(note));
      }
      msgHandler!(remote.sign({ type: 'crdt_update', chunk: '0_0', update: bytesToBase64(Y.encodeStateAsUpdate(doc)) }) as never, remote.peerId);
      await vi.waitFor(() => {
        const board = daemon.readResource('town://board') as Array<{ id: string }>;
        const mine = board.map((n) => n.id).filter((id) => id.startsWith('cap-note-'));
        expect(mine).toContain('cap-note-90');
        expect(mine).not.toContain('cap-note-89');
        expect(mine).not.toContain('cap-note-0');
      });
      doc.destroy();
    } finally {
      await daemon.stop();
    }
  });

  it('applies shared read caps to notes, witness, activations, portals, disputes and relics', () => {
    const src = read('packages/daemon/src/daemon.ts');
    for (const collection of ['notes', 'witness', 'activations', 'portals', 'disputes', 'relics']) {
      expect(src).toContain(`collection: '${collection}'`);
    }
    const records = [1, 2, 3, 4, 5].map((i) => ({ id: `n${i}`, author: i % 2 ? 'a' : 'b', at: i, ts: i }));
    const capped = enforceReadCaps(records, { collection: 'notes', authorOf: (r) => r.author, timestampOf: (r) => r.ts, idOf: (r) => r.id });
    expect(capped.map((r) => r.id)).toEqual(['n5', 'n4', 'n3', 'n2', 'n1']);
  });
});
