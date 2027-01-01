import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import * as Y from 'yjs';
import {
  createSigner,
  generateSecretKeyHex,
  isProtectedTombstone,
  writeCollectionEntryResult,
  type SemanticArtifact,
} from '../packages/core/src/index';
import { createYjsWorld } from '../src/state/yjsWorld';

const A = createSigner(generateSecretKeyHex());
const B = createSigner(generateSecretKeyHex());
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const artifact = (id: string, creator = A.peerId, createdAt = 10): SemanticArtifact => ({
  artifactId: id,
  name: id,
  parentKind: 'chunk_ground',
  parentId: '0_0',
  pos: { x: 2, y: 0, z: 2 },
  creatorPeerId: creator,
  holderPeerId: creator,
  stateText: 'idle',
  accessRule: 'public',
  portable: true,
  createdAt,
  lastMutatedAt: createdAt,
  lastWitnessedAt: createdAt,
  recentWitnesses: [],
  historyTail: [],
});

describe('P0-4 quota rejects explicitly instead of silently deleting works', () => {
  test('33rd artifact is rejected full_author with pruneOwn:false and the first 32 survive', () => {
    const doc = new Y.Doc();
    for (let i = 0; i < 32; i += 1) {
      const id = `quota_${i}`;
      const env = A.sign({ id, artifactId: id, creatorPeerId: A.peerId, createdAt: i + 1 });
      expect(writeCollectionEntryResult(doc, 'artifacts', id, env, { author: A.peerId, pruneOwn: false }))
        .toEqual({ ok: true });
    }
    const over = A.sign({ id: 'quota_33', artifactId: 'quota_33', creatorPeerId: A.peerId, createdAt: 99 });
    expect(writeCollectionEntryResult(doc, 'artifacts', 'quota_33', over, { author: A.peerId, pruneOwn: false }))
      .toEqual({ ok: false, reason: 'full_author' });
    const map = doc.getMap('artifacts');
    expect(map.size).toBe(32);
    expect(map.has('quota_0')).toBe(true);
    expect(map.has('quota_33')).toBe(false);
    doc.destroy();
  });

  test('full_chunk is distinct from full_author', () => {
    const doc = new Y.Doc();
    const authors = Array.from({ length: 4 }, () => createSigner(generateSecretKeyHex()));
    let n = 0;
    for (const author of authors) {
      for (let i = 0; i < 32; i += 1, n += 1) {
        const id = `chunk_${n}`;
        const env = author.sign({ id, creatorPeerId: author.peerId, createdAt: n + 1 });
        expect(writeCollectionEntryResult(doc, 'artifacts', id, env, { author: author.peerId, pruneOwn: false }).ok).toBe(true);
      }
    }
    expect(doc.getMap('artifacts').size).toBe(128);
    const extra = B.sign({ id: 'chunk_128', creatorPeerId: B.peerId, createdAt: 999 });
    expect(writeCollectionEntryResult(doc, 'artifacts', 'chunk_128', extra, { author: B.peerId, pruneOwn: false }))
      .toEqual({ ok: false, reason: 'full_chunk' });
    doc.destroy();
  });

  test('dismantled records are protected tombstones: exempt from live quota and never pruned after 200 writes', () => {
    const doc = new Y.Doc();
    const tombKey = `dead_art:${A.peerId.slice(0, 12)}`;
    const tombEnv = A.sign({
      id: tombKey, artifactId: 'dead_art', actorPeerId: A.peerId, createdAt: 1, stateText: 'gone',
      holderPeerId: A.peerId, parentKind: 'chunk_ground', parentId: '0_0', historyTail: [], dismantled: true,
    });
    expect(isProtectedTombstone('artifactStates', tombEnv)).toBe(true);
    expect(writeCollectionEntryResult(doc, 'artifactStates', tombKey, tombEnv, { author: A.peerId }).ok).toBe(true);
    let wrote = 0;
    for (let i = 0; i < 220; i += 1) {
      const key = `live_${i}:${A.peerId.slice(0, 12)}`;
      const env = A.sign({
        id: key, artifactId: `live_${i}`, actorPeerId: A.peerId, createdAt: 100 + i, stateText: 'live',
        holderPeerId: A.peerId, parentKind: 'chunk_ground', parentId: '0_0', historyTail: [],
      });
      if (writeCollectionEntryResult(doc, 'artifactStates', key, env, { author: A.peerId }).ok) wrote += 1;
    }
    const map = doc.getMap('artifactStates');
    expect(wrote).toBe(220);
    expect(map.has(tombKey)).toBe(true);
    expect(map.size).toBeLessThanOrEqual(65);
    doc.destroy();
  });
});

describe('P0-4 yjsWorld putArtifact integration', () => {
  test('builder reads the real artifact limits instead of the legacy 300-prop ceiling', () => {
    const src = readFileSync(new URL('../src/app/builder.ts', import.meta.url), 'utf8');
    expect(src).not.toContain('MAX_PROPS_PER_CHUNK');
    expect(src).toContain('COLLECTION_LIMITS.artifacts.maxTotal');
    expect(src).toContain('MAX_ARTIFACTS_PER_AUTHOR');
    expect(src).toContain("return 'full_author'");
    expect(src).toContain("return 'full_chunk'");
  });

  test('33rd putArtifact returns false/full_author; dismantling frees live quota and keeps tombstone', async () => {
    const world = createYjsWorld({
      signer: A, links: () => [], send: () => {}, onChange: () => {},
      roomId: `p0-4-room-${Date.now()}-${Math.random()}`,
    });
    try {
      world.setWindow(['0_0']);
      await wait(60);
      for (let i = 0; i < 32; i += 1) {
        expect(world.putArtifact('0_0', artifact(`a_${i}`))).toBe(true);
      }
      expect(world.putArtifact('0_0', artifact('a_32'))).toBe(false);
      expect(world.artifactWriteError()).toBe('full_author');
      world.flushView();
      const ours = () => world.view('0_0').artifacts.filter((a) => /^a_\d+$/.test(a.artifactId));
      expect(ours().filter((a) => !a.dismantled)).toHaveLength(32);
      expect(ours().some((a) => a.artifactId === 'a_0')).toBe(true);
      expect(ours().some((a) => a.artifactId === 'a_32')).toBe(false);

      // Creator dismantles the first work: state tombstone frees the live slot but remains in the CRDT.
      const first = world.view('0_0').artifacts.find((a) => a.artifactId === 'a_0')!;
      expect(world.putArtifact('0_0', { ...first, dismantled: true, lastMutatedAt: 900 })).toBe(true);
      expect(world.artifactWriteError()).toBeNull();
      expect(world.putArtifact('0_0', artifact('a_32', A.peerId, 1000))).toBe(true);
      world.flushView();
      const live = ours().filter((a) => !a.dismantled);
      expect(live).toHaveLength(32);
      expect(live.some((a) => a.artifactId === 'a_32')).toBe(true);
      expect(live.some((a) => a.artifactId === 'a_0')).toBe(false);
      expect(world.docOf('0_0')!.getMap('artifactStates').size).toBeGreaterThan(0);

      expect(world.putArtifact('0_0', artifact('a_33', A.peerId, 1100))).toBe(false);
      expect(world.artifactWriteError()).toBe('full_author');
      world.flushView();
      expect(ours().filter((a) => !a.dismantled)).toHaveLength(32);
    } finally {
      await world.close();
    }
  });
});
