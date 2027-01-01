import { describe, expect, test } from 'vitest';
import * as Y from 'yjs';
import {
  createSharedMutationCoordinator,
  createSigner,
  generateSecretKeyHex,
  isSharedMutationWinner,
  sharedMutationKey,
  sharedRecordRevision,
  writeCollectionEntry,
  type AnimalRecord,
  type CropPlotRecord,
  type PhysicalContainer,
  type PlacedProp,
  type SharedMutationStamp,
} from '../packages/core/src/index';

const prop = (creator: string, createdAt: number): PlacedProp => ({
  id: 'shared-lock-prop',
  prefabId: 'bench',
  colorHex: '#a8683f',
  pos: { x: 2, y: 0, z: 2 },
  rotY: 0,
  creatorPeerId: creator,
  createdAt,
});

const crop = (author: string, createdAt: number): CropPlotRecord => ({
  id: 'shared-lock-crop',
  chunkKey: '0_0',
  x: 4,
  z: 4,
  cropType: 'wheat',
  plantedAt: 1,
  plantedBy: author,
  createdAt,
  authorPeerId: author,
});

const container = (creator: string, createdAt: number, lastMutatedAt: number): PhysicalContainer => ({
  id: 'shared-lock-box',
  kind: 'crate',
  chunk: '0_0',
  pos: { x: 3, y: 0, z: 3 },
  rotY: 0,
  creatorPeerId: creator,
  capacity: 8,
  durability: 100,
  maxDurability: 100,
  lockKind: 'unlocked',
  slots: Array.from({ length: 8 }, () => null),
  createdAt,
  lastMutatedAt,
});

const animal = (author: string, createdAt: number): AnimalRecord => ({
  id: 'shared-lock-animal',
  chunkKey: '0_0',
  species: 'chicken',
  x: 5,
  z: 5,
  homeX: 5,
  homeZ: 5,
  hp: 10,
  maxHp: 10,
  bornAt: 1,
  adultAt: 1,
  alive: true,
  createdAt,
  authorPeerId: author,
});

describe('P0-1 shared-resource write lock', () => {
  test('works keep the original author overwrite lock even with a newer timestamp', () => {
    const a = createSigner(generateSecretKeyHex());
    const b = createSigner(generateSecretKeyHex());
    const doc = new Y.Doc();
    const original = prop(a.peerId, 100);
    expect(writeCollectionEntry(doc, 'props', original.id, a.sign(original), { author: a.peerId })).toBe(true);
    const newerByOther = prop(a.peerId, 999);
    expect(writeCollectionEntry(doc, 'props', original.id, b.sign(newerByOther), { author: b.peerId })).toBe(false);
    expect((doc.getMap('props').get(original.id) as { senderPeerId: string }).senderPeerId).toBe(a.peerId);
    doc.destroy();
  });

  test('containers, crops and animals accept strictly newer cross-author revisions and reject stale ones', () => {
    const a = createSigner(generateSecretKeyHex());
    const b = createSigner(generateSecretKeyHex());
    const c = createSigner(generateSecretKeyHex());
    const doc = new Y.Doc();

    const cropA = crop(a.peerId, 100);
    expect(writeCollectionEntry(doc, 'crops', cropA.id, a.sign(cropA), { author: a.peerId })).toBe(true);
    expect(writeCollectionEntry(doc, 'crops', cropA.id, b.sign(crop(a.peerId, 90)), { author: b.peerId })).toBe(false);
    expect(writeCollectionEntry(doc, 'crops', cropA.id, b.sign(crop(b.peerId, 200)), { author: b.peerId })).toBe(true);
    expect(writeCollectionEntry(doc, 'crops', cropA.id, c.sign(crop(c.peerId, 150)), { author: c.peerId })).toBe(false);

    const animalA = animal(a.peerId, 100);
    expect(writeCollectionEntry(doc, 'animals', animalA.id, a.sign(animalA), { author: a.peerId })).toBe(true);
    expect(writeCollectionEntry(doc, 'animals', animalA.id, b.sign(animal(b.peerId, 50)), { author: b.peerId })).toBe(false);
    expect(writeCollectionEntry(doc, 'animals', animalA.id, b.sign(animal(b.peerId, 140)), { author: b.peerId })).toBe(true);

    const box = container(a.peerId, 100, 100);
    expect(writeCollectionEntry(doc, 'containers', box.id, a.sign(box), { author: a.peerId })).toBe(true);
    const stale = container(a.peerId, 100, 120);
    expect(writeCollectionEntry(doc, 'containers', box.id, b.sign({ ...stale, lastMutatedAt: 90 }), { author: b.peerId })).toBe(false);
    const newer = container(a.peerId, 100, 220);
    expect(writeCollectionEntry(doc, 'containers', box.id, b.sign(newer), { author: b.peerId })).toBe(true);
    expect(writeCollectionEntry(doc, 'containers', box.id, c.sign({ ...newer, lastMutatedAt: 200 }), { author: c.peerId })).toBe(false);
    expect(sharedRecordRevision('containers', newer)).toBe(220);
    expect(sharedRecordRevision('crops', cropB())).toBe(200);

    function cropB() {
      return crop(b.peerId, 200);
    }
    doc.destroy();
  });

  test('two concurrent harvests converge to one Yjs winner and only that actor redeems', () => {
    const baseSigner = createSigner(generateSecretKeyHex());
    const a = createSigner(generateSecretKeyHex());
    const b = createSigner(generateSecretKeyHex());
    const base = crop(baseSigner.peerId, 100);
    const baseDoc = new Y.Doc();
    baseDoc.getMap('crops').set(base.id, baseSigner.sign(base));
    const seed = Y.encodeStateAsUpdate(baseDoc);
    const docA = new Y.Doc();
    const docB = new Y.Doc();
    Y.applyUpdate(docA, seed, 'seed');
    Y.applyUpdate(docB, seed, 'seed');

    const harvestA = crop(a.peerId, 200);
    const harvestB = crop(b.peerId, 201);
    expect(writeCollectionEntry(docA, 'crops', base.id, a.sign(harvestA), { author: a.peerId })).toBe(true);
    expect(writeCollectionEntry(docB, 'crops', base.id, b.sign(harvestB), { author: b.peerId })).toBe(true);

    // Cross-deliver both concurrent writes. Yjs deterministically converges.
    const updateA = Y.encodeStateAsUpdate(docA);
    const updateB = Y.encodeStateAsUpdate(docB);
    Y.applyUpdate(docA, updateB, 'remote');
    Y.applyUpdate(docB, updateA, 'remote');
    const rawA = docA.getMap<unknown>('crops').get(base.id);
    const rawB = docB.getMap<unknown>('crops').get(base.id);
    expect(rawA).toEqual(rawB);
    expect(sharedRecordRevision('crops', rawA)).toBeGreaterThanOrEqual(200);

    const timers = new Map<number, () => void>();
    let nextTimer = 1;
    const makeCoordinator = (raw: unknown) => createSharedMutationCoordinator({
      hasPeers: () => true,
      setTimer: (fn) => {
        const id = nextTimer++;
        timers.set(id, fn);
        return id;
      },
      clearTimer: (handle) => void timers.delete(handle as number),
      currentRaw: () => raw,
    });
    const stamps: Record<'a' | 'b', SharedMutationStamp> = {
      a: { collection: 'crops', chunk: '0_0', id: base.id, actorPeerId: a.peerId, revision: 200 },
      b: { collection: 'crops', chunk: '0_0', id: base.id, actorPeerId: b.peerId, revision: 201 },
    };
    expect(sharedMutationKey(stamps.a)).toBe(sharedMutationKey(stamps.b));
    expect(isSharedMutationWinner(rawA, stamps.a)).toBe(isSharedMutationWinner(rawB, stamps.a));
    expect(isSharedMutationWinner(rawA, stamps.b)).toBe(isSharedMutationWinner(rawB, stamps.b));
    expect(isSharedMutationWinner(rawA, stamps.a) && isSharedMutationWinner(rawA, stamps.b)).toBe(false);

    const outcomes = { a: 0, b: 0, loseA: 0, loseB: 0 };
    makeCoordinator(rawA).schedule(stamps.a, () => { outcomes.a += 1; }, () => { outcomes.loseA += 1; });
    makeCoordinator(rawB).schedule(stamps.b, () => { outcomes.b += 1; }, () => { outcomes.loseB += 1; });
    for (const fire of [...timers.values()]) fire();
    expect(outcomes.a + outcomes.b).toBe(1);
    expect(outcomes.loseA + outcomes.loseB).toBe(1);
    docA.destroy();
    docB.destroy();
    baseDoc.destroy();
  });

  test('solo shared writes redeem immediately and stale local writes never redeem', () => {
    const signer = createSigner(generateSecretKeyHex());
    const raw = signer.sign(crop(signer.peerId, 100));
    const coordinator = createSharedMutationCoordinator({
      hasPeers: () => false,
      setTimer: () => { throw new Error('no timer expected'); },
      clearTimer: () => {},
      currentRaw: () => raw,
    });
    let wins = 0;
    let losses = 0;
    coordinator.schedule(
      { collection: 'crops', chunk: '0_0', id: raw.payload.id, actorPeerId: signer.peerId, revision: 100 },
      () => { wins += 1; },
      () => { losses += 1; },
    );
    expect([wins, losses]).toEqual([1, 0]);
    coordinator.schedule(
      { collection: 'crops', chunk: '0_0', id: raw.payload.id, actorPeerId: signer.peerId, revision: 99 },
      () => { wins += 1; },
      () => { losses += 1; },
    );
    expect([wins, losses]).toEqual([1, 1]);
  });
});
