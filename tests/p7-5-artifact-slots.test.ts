import { afterEach, describe, expect, test } from 'vitest';
import * as Y from 'yjs';
import {
  TOMBSTONE_KEEP_MAX,
  composeArtifacts,
  createSigner,
  generateSecretKeyHex,
  pruneArtifactTombstones,
  toStateRecord,
  writeCollectionEntryResult,
  type EnvelopeSigner,
  type SemanticArtifact,
} from '../packages/core/src/index';
import { toBase64 } from '../src/state/base64';
import { createYjsWorld } from '../src/state/yjsWorld';

const ME = createSigner(generateSecretKeyHex());
const VICTIM = createSigner(generateSecretKeyHex());
const T0 = Date.now() - 24 * 60 * 60_000;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const worlds: Array<ReturnType<typeof createYjsWorld>> = [];
afterEach(async () => {
  while (worlds.length) await worlds.pop()!.close();
});

const piece = (owner: EnvelopeSigner, id: string, at: number, over: Partial<SemanticArtifact> = {}): SemanticArtifact & { id: string } => ({
  id, artifactId: id, name: id, parentKind: 'chunk_ground', parentId: '0_0', homeChunk: '0_0', pos: { x: 1, y: 0, z: 1 },
  creatorPeerId: owner.peerId, holderPeerId: owner.peerId, stateText: 'idle', accessRule: 'holder_only', portable: false,
  createdAt: at, lastMutatedAt: at, lastWitnessedAt: at, recentWitnesses: [], historyTail: [], ...over,
});
const place = (doc: Y.Doc, owner: EnvelopeSigner, artifact: SemanticArtifact & { id: string }) =>
  writeCollectionEntryResult(doc, 'artifacts', artifact.id, owner.sign(artifact), { author: owner.peerId, pruneOwn: false });
const dismantle = (doc: Y.Doc, owner: EnvelopeSigner, artifact: SemanticArtifact, at: number) => {
  const record = toStateRecord({ ...artifact, dismantled: true, lastMutatedAt: at }, owner.peerId);
  return writeCollectionEntryResult(doc, 'artifactStates', record.id, owner.sign(record), { author: owner.peerId, pruneOwn: false });
};
const openWorld = async () => {
  const world = createYjsWorld({ signer: ME, links: () => [], send: () => {}, onChange: () => {}, roomId: `p75-${crypto.randomUUID().slice(0, 8)}` });
  worlds.push(world);
  world.setWindow(['0_0']);
  await wait(60);
  return world;
};
const liveOf = (world: ReturnType<typeof createYjsWorld>, owner: EnvelopeSigner) =>
  world.view('0_0').artifacts.filter((a) => a.creatorPeerId === owner.peerId && !a.dismantled);
const link = (from: EnvelopeSigner) =>
  ({ peerId: from.peerId, device: '', chunk: '0_0', interest: ['0_0'], connectedAt: Date.now() }) as never;

describe('P7.5 dismantled artifacts do not use up room', () => {
  test('place + dismantle 200 times, then a new piece can still be placed and is visible', async () => {
    const world = await openWorld();
    for (let i = 0; i < 200; i += 1) {
      const a = piece(ME, `cycle_${i}`, T0 + i * 10);
      expect(world.putArtifact('0_0', a, ME)).toBe(true);
      expect(world.putArtifact('0_0', { ...a, dismantled: true, lastMutatedAt: T0 + i * 10 + 5 }, ME)).toBe(true);
    }
    expect(world.putArtifact('0_0', piece(VICTIM, 'after_all', Date.now() - 1_000), VICTIM)).toBe(true);
    world.flushView();
    expect(liveOf(world, VICTIM).map((a) => a.artifactId)).toEqual(['after_all']);
    expect(liveOf(world, ME)).toEqual([]);
  });

  test('live limits are unchanged: 33rd own piece and 129th piece are refused', () => {
    const doc = new Y.Doc();
    const owners = [ME, VICTIM, createSigner(generateSecretKeyHex()), createSigner(generateSecretKeyHex())];
    for (const [o, owner] of owners.entries()) {
      for (let i = 0; i < 32; i += 1) expect(place(doc, owner, piece(owner, `o${o}_${i}`, T0 + i)).ok).toBe(true);
    }
    expect(place(doc, ME, piece(ME, 'own_33', T0 + 99))).toEqual({ ok: false, reason: 'full_author' });
    const fifth = createSigner(generateSecretKeyHex());
    expect(place(doc, fifth, piece(fifth, 'total_129', T0 + 99))).toEqual({ ok: false, reason: 'full_chunk' });
  });
});

describe('P7.5 a crowd cannot erase somebody else\'s pieces', () => {
  const receive = (world: ReturnType<typeof createYjsWorld>, attacker: EnvelopeSigner, fill: (doc: Y.Doc) => void) => {
    const doc = new Y.Doc();
    fill(doc);
    world.receive({ type: 'crdt_update', chunk: '0_0', update: toBase64(Y.encodeStateAsUpdate(doc)) }, link(attacker));
    world.flushView();
    doc.destroy();
  };
  const withVictim = async () => {
    const world = await openWorld();
    for (let i = 0; i < 10; i += 1) expect(world.putArtifact('0_0', piece(VICTIM, `home_${i}`, T0 + i), VICTIM)).toBe(true);
    world.flushView();
    expect(liveOf(world, VICTIM)).toHaveLength(10);
    return world;
  };

  test('four identities with 32 newer pieces each', async () => {
    const world = await withVictim();
    for (let n = 0; n < 4; n += 1) {
      const attacker = createSigner(generateSecretKeyHex());
      receive(world, attacker, (doc) => {
        for (let i = 0; i < 32; i += 1) {
          const a = piece(attacker, `flood_${n}_${i}`, T0 + 10_000 + i);
          doc.getMap('artifacts').set(a.id, attacker.sign(a));
        }
      });
    }
    expect(liveOf(world, VICTIM)).toHaveLength(10);
    expect(world.view('0_0').artifacts.filter((a) => !a.dismantled && a.artifactId.startsWith('flood_')).length).toBeLessThanOrEqual(118);
  });

  test('one identity with 130 dismantled, backdated pieces', async () => {
    const world = await withVictim();
    const attacker = createSigner(generateSecretKeyHex());
    receive(world, attacker, (doc) => {
      for (let i = 0; i < 130; i += 1) {
        const a = piece(attacker, `old_${i}`, 1_000 + i);
        doc.getMap('artifacts').set(a.id, attacker.sign(a));
        const gone = toStateRecord({ ...a, dismantled: true, lastMutatedAt: 2_000 + i }, attacker.peerId);
        doc.getMap('artifactStates').set(gone.id, attacker.sign(gone));
      }
    });
    expect(liveOf(world, VICTIM)).toHaveLength(10);
  });

  test('a fake tombstone signed by a second identity buys no extra slots', async () => {
    const world = await withVictim();
    const attacker = createSigner(generateSecretKeyHex());
    const helper = createSigner(generateSecretKeyHex());
    receive(world, attacker, (doc) => {
      for (let i = 0; i < 150; i += 1) {
        const a = piece(attacker, `fake_${i}`, 1_000 + i);
        doc.getMap('artifacts').set(a.id, attacker.sign(a));
        const fake = toStateRecord({ ...a, dismantled: true, lastMutatedAt: 2_000 + i }, helper.peerId);
        doc.getMap('artifactStates').set(fake.id, helper.sign(fake));
      }
    });
    expect(liveOf(world, VICTIM)).toHaveLength(10);
    expect(liveOf(world, attacker).length).toBeLessThanOrEqual(32);
  });

  test('backdated migration snapshots are capped like any other author', async () => {
    const world = await withVictim();
    const attacker = createSigner(generateSecretKeyHex());
    receive(world, attacker, (doc) => {
      for (let i = 0; i < 150; i += 1) {
        const a = piece(attacker, `moved_${i}`, 1_000 + i);
        const record = { ...toStateRecord(a, attacker.peerId), migratedArtifact: a };
        doc.getMap('artifactStates').set(record.id, attacker.sign(record));
      }
    });
    expect(liveOf(world, VICTIM)).toHaveLength(10);
    expect(liveOf(world, attacker).length).toBeLessThanOrEqual(64);
  });
});

describe('P7.5 old tombstones are recycled', () => {
  const fill = (count: number, at: (i: number) => number) => {
    const doc = new Y.Doc();
    for (let i = 0; i < count; i += 1) {
      const a = piece(ME, `t_${i}`, at(i));
      place(doc, ME, a);
      dismantle(doc, ME, a, at(i) + 1);
    }
    return doc;
  };

  test('only past the limit, oldest first, original and states together', () => {
    const doc = fill(TOMBSTONE_KEEP_MAX + 10, (i) => T0 + i * 10);
    const live = piece(ME, 'still_here', T0);
    expect(place(doc, ME, live).ok).toBe(true);
    const removed = pruneArtifactTombstones(doc);
    expect(removed[0]).toBe('t_0');
    expect(removed).not.toContain('still_here');
    expect(doc.getMap('artifacts').size).toBe(193);
    expect(doc.getMap('artifactStates').size).toBe(192);
    expect(pruneArtifactTombstones(doc)).toEqual([]);
  });

  test('fresh tombstones and seed tombstones (no original in this chunk) always stay', () => {
    const fresh = fill(TOMBSTONE_KEEP_MAX + 10, () => Date.now() - 1_000);
    expect(pruneArtifactTombstones(fresh)).toEqual([]);
    const seeds = new Y.Doc();
    for (let i = 0; i < TOMBSTONE_KEEP_MAX + 10; i += 1) dismantle(seeds, ME, piece(VICTIM, `seed_${i}`, 1), T0 + i);
    expect(pruneArtifactTombstones(seeds)).toEqual([]);
  });

  test('a recycled artifact does not come back when an old replica merges', () => {
    const doc = fill(TOMBSTONE_KEEP_MAX + 1, (i) => T0 + i * 10);
    const replica = new Y.Doc();
    Y.applyUpdate(replica, Y.encodeStateAsUpdate(doc));
    expect(pruneArtifactTombstones(doc)).toContain('t_0');
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(replica));
    Y.applyUpdate(replica, Y.encodeStateAsUpdate(doc));
    expect(doc.getMap('artifacts').has('t_0')).toBe(false);
    expect(replica.getMap('artifacts').has('t_0')).toBe(false);
  });
});

describe('P7.5 compose keeps seeds dead', () => {
  test('a dismantled seed stays in the view even when the chunk is crowded', () => {
    const seed = piece(VICTIM, 'seed_bench', 1, { accessRule: 'public' });
    const gone = toStateRecord({ ...seed, dismantled: true, lastMutatedAt: T0 }, ME.peerId);
    const crowd = Array.from({ length: 200 }, (_, i) => piece(ME, `c_${i}`, 2 + i));
    const composed = composeArtifacts(crowd, [gone], [seed]);
    expect(composed.find((a) => a.artifactId === 'seed_bench')?.dismantled).toBe(true);
    expect(composed.filter((a) => !a.dismantled)).toHaveLength(32);
  });
});
