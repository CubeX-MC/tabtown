import { describe, expect, test } from 'vitest';
import * as Y from 'yjs';
import {
  composeAnimals,
  createSigner,
  enforceReadCaps,
  generateSecretKeyHex,
  generateSeedAnimals,
  writeCollectionEntry,
  writeCollectionEntryResult,
  type AnimalRecord,
  type CropPlotRecord,
  type EnvelopeSigner,
  type PhysicalContainer,
} from '../packages/core/src/index';

const A = createSigner(generateSecretKeyHex());
const B = createSigner(generateSecretKeyHex());
const EMPTY = Array.from({ length: 8 }, () => null);

const box = (owner: EnvelopeSigner, id: string, at: number, over: Partial<PhysicalContainer> = {}): PhysicalContainer => ({
  id, kind: 'chest', chunk: '0_0', pos: { x: 0, y: 0, z: 0 }, rotY: 0, creatorPeerId: owner.peerId,
  capacity: 8, durability: 10, maxDurability: 10, lockKind: 'unlocked',
  slots: [{ kind: 'item', itemId: 'bread', qty: 5 }, ...EMPTY.slice(1)], createdAt: at, lastMutatedAt: at, ...over,
});
const crop = (signer: EnvelopeSigner, id: string, at: number, over: Partial<CropPlotRecord> = {}): CropPlotRecord => ({
  id, chunkKey: '0_0', x: 1, z: 1, cropType: 'wheat', plantedAt: 1, plantedBy: signer.peerId, createdAt: at, authorPeerId: signer.peerId, ...over,
});
const put = (doc: Y.Doc, name: 'containers' | 'crops' | 'animals', signer: EnvelopeSigner, record: { id: string }) =>
  writeCollectionEntryResult(doc, name, record.id, signer.sign(record), { author: signer.peerId });

describe('P7.1 updating a shared resource never deletes another one', () => {
  test('one visitor may touch every chest of a chunk', () => {
    const doc = new Y.Doc();
    for (let i = 0; i < 12; i += 1) expect(put(doc, 'containers', i % 2 ? A : B, box(i % 2 ? A : B, `box_${i}`, 1_000 + i)).ok).toBe(true);
    const visitor = createSigner(generateSecretKeyHex());
    for (let i = 0; i < 12; i += 1) {
      const owner = i % 2 ? A : B;
      expect(put(doc, 'containers', visitor, box(owner, `box_${i}`, 1_000 + i, { lastMutatedAt: 5_000 + i }))).toEqual({ ok: true });
    }
    expect(doc.getMap('containers').size).toBe(12);
  });

  test('a 9th own chest is refused instead of deleting the first one; a broken empty chest frees the slot', () => {
    const doc = new Y.Doc();
    for (let i = 0; i < 8; i += 1) expect(put(doc, 'containers', A, box(A, `box_${i}`, 1_000 + i)).ok).toBe(true);
    expect(put(doc, 'containers', A, box(A, 'box_9', 2_000))).toEqual({ ok: false, reason: 'full_author' });
    expect(doc.getMap('containers').has('box_0')).toBe(true);
    expect(put(doc, 'containers', A, box(A, 'box_0', 1_000, { lastMutatedAt: 2_100, durability: 0, slots: EMPTY })).ok).toBe(true);
    expect(put(doc, 'containers', A, box(A, 'box_9', 2_200)).ok).toBe(true);
  });

  test('watering 20 plots keeps all 20, and harvested soil is recycled only when room is needed', () => {
    const doc = new Y.Doc();
    for (let i = 0; i < 20; i += 1) expect(put(doc, 'crops', i < 10 ? A : B, crop(i < 10 ? A : B, `plot_${i}`, 1_000 + i)).ok).toBe(true);
    for (let i = 0; i < 20; i += 1) {
      const planter = i < 10 ? A : B;
      expect(put(doc, 'crops', A, crop(A, `plot_${i}`, 2_000 + i, { plantedBy: planter.peerId, wateredAt: 2_000 })).ok).toBe(true);
    }
    expect(doc.getMap('crops').size).toBe(20);
    for (let round = 0; round < 60; round += 1) {
      const id = `cycle_${round}`;
      expect(put(doc, 'crops', A, crop(A, id, 10_000 + round * 2)).ok).toBe(true);
      expect(put(doc, 'crops', A, crop(A, id, 10_001 + round * 2, { cleared: true })).ok).toBe(true);
    }
    expect(doc.getMap('crops').size).toBeLessThanOrEqual(33);
    for (let i = 0; i < 20; i += 1) expect(doc.getMap('crops').has(`plot_${i}`)).toBe(true);
  });

  test('hunting every seed animal does not bring the first one back', () => {
    const doc = new Y.Doc();
    const seeds = generateSeedAnimals('0_0');
    seeds.forEach((seed, i) => {
      const dead: AnimalRecord = { ...seed, alive: false, hp: 0, createdAt: 1_000 + i, authorPeerId: A.peerId };
      expect(put(doc, 'animals', A, dead).ok).toBe(true);
    });
    const stored = [...doc.getMap<{ payload: AnimalRecord }>('animals').values()].map((env) => env.payload);
    expect(stored).toHaveLength(seeds.length);
    expect(composeAnimals(stored, '0_0').filter((a) => a.alive)).toEqual([]);
  });

  test('stale writes from another author are still refused', () => {
    const doc = new Y.Doc();
    expect(put(doc, 'containers', A, box(A, 'b1', 1_000)).ok).toBe(true);
    expect(writeCollectionEntry(doc, 'containers', 'b1', B.sign(box(A, 'b1', 1_000, { lastMutatedAt: 900 })), { author: B.peerId })).toBe(false);
  });
});

describe('P7.1 read caps share slots fairly', () => {
  const read = (records: Array<{ id: string; author: string; at: number }>, collection: 'containers' | 'crops') =>
    enforceReadCaps(records, { collection, authorOf: (r) => r.author, timestampOf: (r) => r.at, idOf: (r) => r.id });

  test('newer records from several authors cannot push out an older author', () => {
    const flood = ['x1', 'x2', 'x3', 'x4'].flatMap((author, a) =>
      Array.from({ length: 8 }, (_, i) => ({ id: `${author}_${i}`, author, at: 9_000 + a * 10 + i })));
    const victim = Array.from({ length: 4 }, (_, i) => ({ id: `v_${i}`, author: 'victim', at: 1 + i }));
    const kept = read([...flood, ...victim], 'containers');
    expect(kept).toHaveLength(24);
    expect(kept.filter((r) => r.author === 'victim')).toHaveLength(4);
  });

  test('a plot stays visible no matter how many plots its last visitor touched', () => {
    const plots = Array.from({ length: 30 }, (_, i) => ({ id: `p_${i}`, author: 'farmer', at: 1_000 + i }));
    expect(read(plots, 'crops')).toHaveLength(30);
  });
});
