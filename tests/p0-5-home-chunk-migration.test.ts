import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import {
  composeArtifacts,
  createSigner,
  generateSecretKeyHex,
  homeChunkOf,
  toMigrationMarkerRecord,
  toMigrationSnapshotRecord,
  toStateRecord,
  type SemanticArtifact,
} from '../packages/core/src/index';
import { createYjsWorld } from '../src/state/yjsWorld';

const A = createSigner(generateSecretKeyHex());
const B = createSigner(generateSecretKeyHex());
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const cup = (): SemanticArtifact => ({
  artifactId: 'cup-1',
  name: 'Cup',
  parentKind: 'chunk_ground',
  parentId: '0_0',
  pos: { x: 4, y: 0, z: 4 },
  creatorPeerId: A.peerId,
  holderPeerId: A.peerId,
  stateText: 'empty',
  accessRule: 'public',
  portable: true,
  createdAt: 100,
  lastMutatedAt: 100,
  lastWitnessedAt: 100,
  recentWitnesses: [],
  historyTail: [],
});

describe('P0-5 homeChunkOf', () => {
  test('persisted homeChunk wins, otherwise ground parent / position / default resolve deterministically', () => {
    expect(homeChunkOf({ homeChunk: '1_0', parentKind: 'chunk_ground', parentId: '0_0', pos: { x: -70, y: 0, z: 0 } })).toBe('1_0');
    expect(homeChunkOf({ parentKind: 'chunk_ground', parentId: '1_0', pos: { x: 0, y: 0, z: 0 } })).toBe('1_0');
    expect(homeChunkOf({ parentKind: 'actor_inventory', parentId: A.peerId, pos: { x: -70, y: 0, z: 0 } })).toBe('-1_0');
    expect(homeChunkOf({ parentKind: 'actor_inventory', parentId: A.peerId })).toBe('0_0');
  });

  test('compose keeps an origin marker dismantled and restores the destination from a complete migrated snapshot', () => {
    const base = cup();
    const originals = [{ ...base, id: base.artifactId, homeChunk: '0_0' as const }];
    const moved = { ...base, parentKind: 'chunk_ground' as const, parentId: '1_0', homeChunk: '1_0' as const, pos: { x: 70, y: 0, z: 0 } };
    const targetSnapshot = toMigrationSnapshotRecord(moved, '1_0', B.peerId, 200);
    const originMarker = toMigrationMarkerRecord(base, '1_0', B.peerId, 200);
    const targetArtifacts = composeArtifacts([], [targetSnapshot], []);
    expect(targetArtifacts).toHaveLength(1);
    expect(targetArtifacts[0]).toMatchObject({ artifactId: 'cup-1', parentId: '1_0', homeChunk: '1_0', pos: { x: 70, y: 0, z: 0 } });
    const originArtifacts = composeArtifacts(originals, [originMarker], []);
    expect(originArtifacts[0]?.dismantled).toBe(true);

    // Later state updates land on top of the migration snapshot in the new home chunk.
    const edited = toStateRecord({ ...moved, stateText: 'full', lastMutatedAt: 300 }, B.peerId);
    const afterEdit = composeArtifacts([], [targetSnapshot, edited], []);
    expect(afterEdit[0]).toMatchObject({ stateText: 'full', homeChunk: '1_0', parentId: '1_0' });
  });
});

describe('P0-5 cross-chunk placement migration', () => {
  test('moves a non-author artifact with target snapshot + origin marker, surviving reload with no duplicate', async () => {
    const roomId = `p0-5-room-${Date.now()}-${Math.random()}`;
    const w1 = createYjsWorld({ signer: A, links: () => [], send: () => {}, onChange: () => {}, roomId });
    try {
      w1.setWindow(['0_0', '1_0']);
      await wait(60);
      const base = cup();
      expect(w1.putArtifact('0_0', base, A)).toBe(true);
      w1.flushView();
      const seen = w1.view('0_0').artifacts.find((a) => a.artifactId === 'cup-1')!;
      expect(seen.homeChunk).toBe('0_0');
      // B picks the cup up (state record in home chunk), carries it to chunk 1_0, and drops it.
      const picked = { ...seen, parentKind: 'actor_inventory' as const, parentId: B.peerId, pos: undefined, lastMutatedAt: 150 };
      expect(w1.putArtifact('0_0', picked, B)).toBe(true);
      w1.flushView();
      const held = w1.view('0_0').artifacts.find((a) => a.artifactId === 'cup-1')!;
      expect(held.homeChunk).toBe('0_0');
      const dropped = { ...held, parentKind: 'chunk_ground' as const, parentId: '1_0', pos: { x: 70, y: 0, z: 0 }, lastMutatedAt: 200 };
      expect(w1.migrateArtifact('1_0', dropped, B)).toBe(true);
      w1.flushView();
      const inOrigin = w1.view('0_0').artifacts.find((a) => a.artifactId === 'cup-1');
      expect(inOrigin?.dismantled).toBe(true);
      const inTarget = w1.view('1_0').artifacts.find((a) => a.artifactId === 'cup-1')!;
      expect(inTarget).toMatchObject({ homeChunk: '1_0', parentId: '1_0', pos: { x: 70, y: 0, z: 0 } });
      expect(inTarget.dismantled).not.toBe(true);
    } finally {
      await w1.close();
    }
    const w2 = createYjsWorld({ signer: A, links: () => [], send: () => {}, onChange: () => {}, roomId });
    try {
      w2.setWindow(['0_0', '1_0']);
      await wait(160);
      w2.flushView();
      expect(w2.view('0_0').artifacts.find((a) => a.artifactId === 'cup-1')?.dismantled).toBe(true);
      const inTarget = w2.view('1_0').artifacts.find((a) => a.artifactId === 'cup-1')!;
      expect(inTarget).toMatchObject({ homeChunk: '1_0', pos: { x: 70, y: 0, z: 0 } });
    } finally {
      await w2.close();
    }
  });

  test('carrying an artifact more than one chunk away keeps its home doc pinned until migration finishes', async () => {
    const roomId = `p0-5-far-${Date.now()}-${Math.random()}`;
    const w1 = createYjsWorld({ signer: A, links: () => [], send: () => {}, onChange: () => {}, roomId });
    try {
      w1.setWindow(['0_0']);
      await wait(60);
      expect(w1.putArtifact('0_0', cup(), A)).toBe(true);
      w1.flushView();
      const picked = {
        ...cup(),
        homeChunk: '0_0' as const,
        parentKind: 'actor_inventory' as const,
        parentId: B.peerId,
        pos: undefined,
        lastMutatedAt: 150,
      };
      expect(w1.putArtifact('0_0', picked, B)).toBe(true);
      w1.flushView();
      // The carrier teleports to 3_0: 0_0 is neither in the new window nor exposed through aggregates,
      // but it stays open as the migration source.
      w1.setPinnedChunks(['0_0']);
      w1.setWindow(['3_0']);
      await wait(120);
      w1.flushView();
      expect(w1.openChunks()).toEqual(expect.arrayContaining(['0_0', '3_0']));
      expect(w1.allArtifacts().some((a) => a.artifactId === 'cup-1')).toBe(false);
      const carried = w1.view('0_0').artifacts.find((a) => a.artifactId === 'cup-1')!;
      expect(carried.parentKind).toBe('actor_inventory');
      const dropped = {
        ...carried,
        parentKind: 'chunk_ground' as const,
        parentId: '3_0',
        pos: { x: 200, y: 0, z: 0 },
        lastMutatedAt: 200,
      };
      expect(w1.migrateArtifact('3_0', dropped, B)).toBe(true);
      w1.flushView();
      expect(w1.allArtifacts().filter((a) => a.artifactId === 'cup-1')).toHaveLength(1);
      expect(w1.view('3_0').artifacts.find((a) => a.artifactId === 'cup-1')).toMatchObject({
        homeChunk: '3_0', parentId: '3_0', pos: { x: 200, y: 0, z: 0 },
      });
      expect(w1.view('0_0').artifacts.find((a) => a.artifactId === 'cup-1')?.dismantled).toBe(true);
      w1.setPinnedChunks([]);
      await wait(160);
      expect(w1.openChunks()).not.toContain('0_0');
    } finally {
      await w1.close();
    }
    const w2 = createYjsWorld({ signer: A, links: () => [], send: () => {}, onChange: () => {}, roomId });
    try {
      w2.setWindow(['3_0']);
      await wait(180);
      w2.flushView();
      expect(w2.view('3_0').artifacts.find((a) => a.artifactId === 'cup-1')?.dismantled).not.toBe(true);
      w2.setWindow(['0_0', '3_0']);
      await wait(180);
      w2.flushView();
      expect(w2.view('0_0').artifacts.find((a) => a.artifactId === 'cup-1')?.dismantled).toBe(true);
      expect(w2.view('3_0').artifacts.find((a) => a.artifactId === 'cup-1')).toMatchObject({ homeChunk: '3_0' });
    } finally {
      await w2.close();
    }
    const worldSource = readFileSync(new URL('../src/state/yjsWorld.ts', import.meta.url), 'utf8');
    const clientSource = readFileSync(new URL('../src/app/townClient.ts', import.meta.url), 'utf8');
    expect(worldSource).toContain('setPinnedChunks:');
    expect(worldSource).toContain('const scopedEntries');
    expect(clientSource).toContain('carriedArtifactCache');
    expect(clientSource).toContain('updateCarriedPins();');
  });
});
