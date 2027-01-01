import { describe, expect, test } from 'vitest';
import * as Y from 'yjs';
import {
  ARTIFACT_RECORD_MAX_FUTURE_MS,
  composeArtifacts,
  createSigner,
  generateSecretKeyHex,
  isArtifactRecordFromFuture,
  validateAndCreateArtifact,
} from '../packages/core/src/index';
import { toStateRecord } from '../packages/core/src/protocol/artifactSync';
import { verifyChunkUpdateOnce } from './helpers';

const remote = createSigner(generateSecretKeyHex());

const makeBoard = (now: number) => {
  const created = validateAndCreateArtifact({
    artifactId: 'notice-board', name: 'Notice', parentKind: 'chunk_ground', parentId: '0_0',
    pos: { x: 4, y: 0, z: 4 }, creatorPeerId: remote.peerId, stateText: 'Blank', accessRule: 'public',
    traits: ['signboard'], now,
  }, []);
  if (!created.ok) throw new Error(created.error);
  return created.artifact;
};

describe('#51 artifact record clock tolerance is shared by compose, firewall and daemon', () => {
  const NOW = 1_700_000_000_000;

  test('isArtifactRecordFromFuture: exactly at the tolerance is accepted, beyond is not', () => {
    expect(isArtifactRecordFromFuture(NOW, NOW)).toBe(false);
    expect(isArtifactRecordFromFuture(NOW + ARTIFACT_RECORD_MAX_FUTURE_MS, NOW)).toBe(false);
    expect(isArtifactRecordFromFuture(NOW + ARTIFACT_RECORD_MAX_FUTURE_MS + 1, NOW)).toBe(true);
    expect(isArtifactRecordFromFuture(NOW + 5_001, NOW, 5_000)).toBe(true);
    expect(isArtifactRecordFromFuture(Number.NaN, NOW)).toBe(true);
  });

  test('composeArtifacts ignores far-future records and keeps the legitimate newer state', () => {
    const board = makeBoard(NOW - 10_000);
    const mk = (createdAt: number, text: string, actor = remote) => toStateRecord(
      { ...board, stateText: text, lastMutatedAt: createdAt }, actor.peerId,
    );
    const good = { ...mk(NOW - 1_000, 'Legit'), createdAt: NOW - 1_000 };
    const future = { ...mk(NOW + 11 * 60_000, 'Poison'), createdAt: NOW + 11 * 60_000, id: 'notice-board:other' };
    const composed = composeArtifacts([{ ...board, id: board.artifactId }], [good, future], [], undefined, { now: NOW });
    expect(composed[0]?.stateText).toBe('Legit');
    const edge = { ...good, createdAt: NOW + ARTIFACT_RECORD_MAX_FUTURE_MS, stateText: 'Edge' };
    expect(composeArtifacts([{ ...board, id: board.artifactId }], [edge], [], undefined, { now: NOW })[0]?.stateText).toBe('Edge');
    // Custom tolerance is honoured.
    expect(composeArtifacts([{ ...board, id: board.artifactId }], [edge], [], undefined, { now: NOW, maxFutureMs: 1_000 })[0]?.stateText).toBe('Blank');
  });

  test('inbound firewall rejects a record whose own createdAt is beyond tolerance even if the envelope is current', () => {
    const board = makeBoard(NOW - 10_000);
    const stamp = (createdAt: number) => {
      const doc = new Y.Doc();
      const key = `${board.artifactId}:${remote.peerId.slice(0, 12)}`;
      const record = toStateRecord({ ...board, stateText: 'x', lastMutatedAt: createdAt }, remote.peerId);
      doc.getMap('artifactStates').set(key, remote.sign({ ...record, createdAt }));
      return doc;
    };
    const run = (createdAt: number) => {
      const live = new Y.Doc();
      return verifyChunkUpdateOnce(live, Y.encodeStateAsUpdate(stamp(createdAt)), { now: () => Date.now() });
    };
    expect(run(Date.now()).ok).toBe(true);
    expect(run(Date.now() + 11 * 60_000).ok).toBe(false);
  });
});
