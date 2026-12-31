import { describe, expect, test } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as Y from 'yjs';
import { chunkStatePath } from '../packages/daemon/src/adapters/chunkStore';
import { createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';
import {
  DESTROYED_LANDMARK_TTL_MS,
  artifactToLandmarkBase,
  composeLandmarks,
  createKnownLandmarkStore,
  createSigner,
  destroyLandmarkInDoc,
  generateSecretKeyHex,
  mapAffordanceToTapTool,
  proposeLandmarkNameInDoc,
  readLandmarksFromDoc,
  syncLandmarkToDoc,
  type LandmarkBaseEntry,
  type PeerId,
  type SemanticArtifact,
  type SemanticLandmark,
} from '../packages/core/src/index';
import { createYjsWorld } from '../src/state/yjsWorld';
import { verifyChunkUpdateOnce } from './helpers';

const signer = () => createSigner(generateSecretKeyHex());

const base = (ownerId?: PeerId): LandmarkBaseEntry => ({
  entryKind: 'base',
  id: 'lm_owned',
  landmarkId: 'lm_owned',
  kind: 'cafe',
  chunk: '0_0',
  pos: { x: 1, y: 0, z: 2 },
  ...(ownerId ? { ownerId } : {}),
  source: ownerId ? 'built' : 'natural',
  initialName: 'Old Cafe',
  namedBy: ownerId ? ownerId : 'alice',
  namedAt: 100,
  createdAt: 100,
});

describe('P2.1 landmark live coordinates, ownership LWW and lifecycle', () => {
  test('live SemanticArtifact position overrides the stored landmark base position', () => {
    const lm = readLandmarksFromDoc((() => {
      const doc = new Y.Doc();
      syncLandmarkToDoc(doc, base('a'.repeat(64) as PeerId));
      return doc;
    })());
    const composed = composeLandmarks(
      [{ ...base('a'.repeat(64) as PeerId) }],
      lm,
      [{ artifactId: 'lm_owned', pos: { x: 42, y: 0, z: -7 } } as SemanticArtifact],
    );
    expect(composed.find((l) => l.id === 'lm_owned')?.pos).toEqual({ x: 42, y: 0, z: -7 });
  });

  test('open chunks merge cross-64m artifact moves and dismantled status into the landmark', async () => {
    const owner = createSigner(generateSecretKeyHex());
    const world = createYjsWorld({
      signer: owner, links: () => [], send: () => {}, onChange: () => {}, roomId: `p2-cross-${Date.now()}`,
    });
    try {
      world.setWindow(['0_0', '1_0']);
      world.flushView();
      const artifact: SemanticArtifact = {
        artifactId: 'art_cross', name: 'Cross Chunk Cafe', propKind: 'party_table',
        parentKind: 'chunk_ground', parentId: '0_0', pos: { x: 5, y: 0, z: 2 },
        creatorPeerId: owner.peerId, holderPeerId: owner.peerId, stateText: 'open', accessRule: 'public',
        portable: false, createdAt: 10, lastMutatedAt: 10, lastWitnessedAt: 10, recentWitnesses: [], historyTail: [],
        physics: { massKg: 4_000, durability: 1_000, maxDurability: 1_000, hardness: 3, footprintRadiusM: 1 },
      };
      const landmarkBase = artifactToLandmarkBase(artifact, '0_0', { source: 'built' })!;
      expect(world.putArtifact('0_0', artifact)).toBe(true);
      expect(world.putLandmark('0_0', landmarkBase)).toBe(true);
      expect(world.proposeLandmarkName('0_0', {
        landmarkId: artifact.artifactId, name: 'Named Cafe', namedBy: 'owner', namedAt: 20,
      })).not.toBeNull();
      world.flushView();
      expect(world.allLandmarks().find((l) => l.id === artifact.artifactId)).toMatchObject({
        pos: { x: 5, y: 0, z: 2 }, canonical_name: 'Named Cafe',
      });

      const moved: SemanticArtifact = {
        ...artifact, parentId: '1_0', pos: { x: 70, y: 0, z: 8 }, lastMutatedAt: 50,
      };
      expect(world.putArtifact('1_0', moved)).toBe(true);
      world.flushView();
      expect(world.allLandmarks().find((l) => l.id === artifact.artifactId)).toMatchObject({
        pos: { x: 70, y: 0, z: 8 }, chunk: '1_0', status: 'active', canonical_name: 'Named Cafe',
      });

      expect(world.putArtifact('1_0', {
        ...moved, dismantled: true, lastMutatedAt: 80, physics: { ...moved.physics!, durability: 0 },
      })).toBe(true);
      world.flushView();
      expect(world.allLandmarks().find((l) => l.id === artifact.artifactId)).toMatchObject({
        pos: { x: 70, y: 0, z: 8 }, status: 'destroyed', destroyed_at: 80,
      });
    } finally {
      await world.close();
    }
  });

  test('owner renames are LWW by named_at while non-owner names stay aliases', () => {
    const owner = signer();
    const stranger = signer();
    const doc = new Y.Doc();
    expect(syncLandmarkToDoc(doc, base(owner.peerId), (p) => owner.sign(p))).toBe(true);
    expect(proposeLandmarkNameInDoc(doc, {
      landmarkId: 'lm_owned', name: 'Owner First', namedBy: owner.peerId, peerId: owner.peerId, namedAt: 200,
    }, (p) => owner.sign(p))).not.toBeNull();
    expect(proposeLandmarkNameInDoc(doc, {
      landmarkId: 'lm_owned', name: 'Stranger Name', namedBy: stranger.peerId, peerId: stranger.peerId, namedAt: 300,
    }, (p) => stranger.sign(p))).not.toBeNull();
    expect(proposeLandmarkNameInDoc(doc, {
      landmarkId: 'lm_owned', name: 'Owner Latest', namedBy: owner.peerId, peerId: owner.peerId, namedAt: 400,
    }, (p) => owner.sign(p))).not.toBeNull();
    const lm = readLandmarksFromDoc(doc).find((l) => l.id === 'lm_owned')!;
    expect(lm.canonical_name).toBe('Owner Latest');
    expect(lm.aliases[stranger.peerId]).toBe('Stranger Name');
    expect(lm.aliases[owner.peerId]).toBe('Old Cafe');
  });

  test('destroyed landmarks reject later rename claims and ignore post-destruction names', () => {
    const owner = signer();
    const doc = new Y.Doc();
    syncLandmarkToDoc(doc, base(owner.peerId), (p) => owner.sign(p));
    destroyLandmarkInDoc(doc, { landmarkId: 'lm_owned', destroyedBy: owner.peerId, destroyedAt: 250 });
    expect(proposeLandmarkNameInDoc(doc, {
      landmarkId: 'lm_owned', name: 'Too Late', namedBy: owner.peerId, peerId: owner.peerId, namedAt: 300,
    }, (p) => owner.sign(p))).toBeNull();
    const stale = composeLandmarks([
      { ...base(owner.peerId) },
      { entryKind: 'tombstone', id: 'tomb', landmarkId: 'lm_owned', destroyed_by: owner.peerId, destroyed_at: 250 },
      {
        entryKind: 'name', id: 'stale', landmarkId: 'lm_owned',
        name: 'Stale', named_by: owner.peerId, peerId: owner.peerId, named_at: 260,
      },
    ]);
    expect(stale[0]?.status).toBe('destroyed');
    expect(stale[0]?.canonical_name).toBe('Old Cafe');
  });

  test('validates built base ownership and rejects a signer that does not own it', () => {
    const owner = signer();
    const other = signer();
    const badNoOwner: LandmarkBaseEntry = {
      entryKind: 'base', id: 'bad', landmarkId: 'bad', kind: 'cafe', chunk: '0_0',
      pos: { x: 0, y: 0, z: 0 }, source: 'built', createdAt: 1,
    };
    const spoofed: LandmarkBaseEntry = { ...badNoOwner, id: 'spoof', landmarkId: 'spoof', ownerId: owner.peerId };
    const doc = new Y.Doc();
    expect(syncLandmarkToDoc(doc, badNoOwner)).toBe(false);
    expect(syncLandmarkToDoc(doc, spoofed, (p) => other.sign(p))).toBe(false);
    expect(doc.getMap('landmarks').size).toBe(0);
  });

  test('ownerless natural base and first resident name pass the ChunkFirewall and merge as LWW', () => {
    const resident = signer();
    const incoming = new Y.Doc();
    const natural: LandmarkBaseEntry = {
      entryKind: 'base', id: 'lm_nat_first', landmarkId: 'lm_nat_first', kind: 'elder', chunk: '0_0',
      pos: { x: 3, y: 0, z: 4 }, source: 'natural', createdAt: 0,
    };
    expect(syncLandmarkToDoc(incoming, natural, (p) => resident.sign(p))).toBe(true);
    expect(proposeLandmarkNameInDoc(incoming, {
      landmarkId: 'lm_nat_first', name: '晨风古树', namedBy: 'resident', peerId: resident.peerId, namedAt: 100,
    }, (p) => resident.sign(p))).not.toBeNull();
    const live = new Y.Doc();
    const verdict = verifyChunkUpdateOnce(live, Y.encodeStateAsUpdate(incoming));
    expect(verdict).toMatchObject({ ok: true });
    expect(readLandmarksFromDoc(live).find((l) => l.id === 'lm_nat_first')).toMatchObject({
      canonical_name: '晨风古树', status: 'active', source: 'natural',
    });
    incoming.destroy();
    live.destroy();
  });

  test('known landmark store expires destroyed entries and evicts oldest entries at capacity', () => {
    expect(DESTROYED_LANDMARK_TTL_MS).toBeGreaterThan(0);
    const store = createKnownLandmarkStore([
      { id: 'dead', sources: ['seen'], lastSeenAt: 1 },
      { id: 'a', sources: ['seen'], lastSeenAt: 5 },
      { id: 'b', sources: ['seen'], lastSeenAt: 10 },
      { id: 'c', sources: ['seen'], lastSeenAt: 15 },
    ]);
    const dead: SemanticLandmark = {
      id: 'dead', kind: 'cafe', chunk: '0_0', pos: { x: 0, y: 0, z: 0 }, source: 'built',
      canonical_name: null, aliases: {}, named_by: null, named_at: null, status: 'destroyed',
      destroyed_at: 100, updated_at: 100,
    };
    expect(store.prune([dead], { now: 100 + DESTROYED_LANDMARK_TTL_MS + 1, maxEntries: 99 })).toBe(1);
    expect(store.has('dead')).toBe(false);
    expect(store.prune([], { maxEntries: 2 })).toBeGreaterThan(0);
    expect(store.knownIds().sort()).toEqual(['b', 'c']);
  });

  test('create_artifact affordance mapping uses the actor chunk instead of hardcoded 0_0', () => {
    const mapped = mapAffordanceToTapTool(
      { kind: 'create_artifact', index: 0, label: 'Build waystone', available: true, source: 'world' } as never,
      '',
      { x: 40, y: 0, z: -80 },
    );
    expect(mapped?.tool).toBe('create_artifact');
    expect(mapped?.args.parentId).toBe('1_-1');
  });

  test('Daemon name_landmark writes the claim to the target landmark chunk, not its currentChunk', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tabtown-p2-landmark-'));
    const room = 'p2-name-room';
    const secret = generateSecretKeyHex();
    const citizen = await createDaemonCitizen({
      secretKeyHex: secret, displayName: 'CrossChunk', chunks: ['0_0', '1_0'], storage: createMemoryStorage(),
      transport: {
        kind: 'node-datachannel', appId: 'test-app', roomId: room,
        start: async () => {}, stop: async () => {}, setChunks: () => {}, send: () => {}, broadcast: () => {},
        onMessage: () => () => {}, peers: () => [], peerMeta: () => undefined,
      } as never,
      dataDir: dir, roomId: room, nativeStepMs: 0, antiEntropyMs: 0,
    });
    let stopped = false;
    const readChunkDoc = (chunk: '0_0' | '1_0') => {
      const doc = new Y.Doc();
      const path = chunkStatePath(dir, room, chunk);
      if (existsSync(path)) Y.applyUpdate(doc, new Uint8Array(readFileSync(path)));
      return doc;
    };
    const payloads = (doc: Y.Doc, mapName: string): Array<Record<string, unknown>> =>
      [...doc.getMap(mapName).values()].map((raw) => {
        const value = raw as { payload?: unknown };
        return (value?.payload ?? raw) as Record<string, unknown>;
      });
    try {
      await citizen.start();
      const built = await citizen.callTool('create_artifact', {
        name: '跨区块地标', catalogId: 'party_table', parentKind: 'chunk_ground', parentId: '0_0',
        pos: { x: -18, y: 0, z: 0 }, stateText: 'Quiet cross-chunk table', accessRule: 'public',
      });
      expect(built.ok).toBe(true);
      const landmarkId = (built.data as { artifactId: string }).artifactId;

      const moved = await citizen.callTool('travel_chunk', { cx: 1, cz: 0 });
      expect(moved.ok).toBe(true);
      expect((citizen.readResource('town://self') as { chunk: string }).chunk).toBe('1_0');
      const renamed = await citizen.callTool('name_landmark', { landmarkId, name: '新区名' });
      expect(renamed.ok).toBe(true);
      expect((renamed.data as SemanticLandmark).canonical_name).toBe('新区名');
      await citizen.stop();
      stopped = true;

      const target = readChunkDoc('0_0');
      expect(payloads(target, 'landmarks')).toEqual(expect.arrayContaining([
        expect.objectContaining({ entryKind: 'name', landmarkId, name: '新区名' }),
      ]));
      const current = readChunkDoc('1_0');
      expect(payloads(current, 'landmarks').some((p) => p.entryKind === 'name' && p.landmarkId === landmarkId)).toBe(false);
      target.destroy();
      current.destroy();
    } finally {
      if (!stopped) await citizen.stop().catch(() => {});
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('Daemon create_artifact in a non-0_0 chunk generates the correct parentId', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tabtown-p2-create-'));
    const room = 'p2-create-room';
    const secret = generateSecretKeyHex();
    const citizen = await createDaemonCitizen({
      secretKeyHex: secret, displayName: 'ChunkOne', chunks: ['1_0'], storage: createMemoryStorage(),
      transport: {
        kind: 'node-datachannel', appId: 'test-app', roomId: room,
        start: async () => {}, stop: async () => {}, setChunks: () => {}, send: () => {}, broadcast: () => {},
        onMessage: () => () => {}, peers: () => [], peerMeta: () => undefined,
      } as never,
      dataDir: dir, roomId: room, nativeStepMs: 0, antiEntropyMs: 0,
    });
    let stopped = false;
    try {
      await citizen.start();
      const built = await citizen.callTool('create_artifact', {
        name: '新区物件', catalogId: 'party_table', parentKind: 'chunk_ground',
        pos: { x: 40, y: 0, z: 10 }, stateText: 'Built in chunk one', accessRule: 'public',
      });
      expect(built.ok).toBe(true);
      const artifactId = (built.data as { artifactId: string }).artifactId;
      await citizen.stop();
      stopped = true;
      const doc = new Y.Doc();
      const path = chunkStatePath(dir, room, '1_0');
      expect(existsSync(path)).toBe(true);
      Y.applyUpdate(doc, new Uint8Array(readFileSync(path)));
      const artifacts = [...doc.getMap('artifacts').values()].map((raw) => {
        const value = raw as { payload?: unknown };
        return (value?.payload ?? raw) as { artifactId?: string; parentKind?: string; parentId?: string };
      });
      expect(artifacts.find((a) => a.artifactId === artifactId)).toMatchObject({ parentKind: 'chunk_ground', parentId: '1_0' });
      doc.destroy();
    } finally {
      if (!stopped) await citizen.stop().catch(() => {});
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
