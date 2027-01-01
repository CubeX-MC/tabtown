import { describe, expect, test } from 'vitest';
import * as Y from 'yjs';
import {
  COLLECTION_LIMITS,
  MAX_LANDMARKS_PER_AUTHOR,
  MAX_PORTALS_PER_AUTHOR,
  createSigner,
  generateSecretKeyHex,
  proposeLandmarkNameInDoc,
  readLandmarksFromDoc,
  syncLandmarkToDoc,
  writeCollectionEntry,
  type LandmarkBaseEntry,
  type PortalAnchor,
} from '../packages/core/src/index';

const prop = (creator: string, index: number, createdAt: number): PortalAnchor => ({
  id: `p0-2-gate-${creator.slice(0, 8)}-${index}`,
  label: `Gate ${index}`,
  sourceChunk: '1_0',
  sourcePos: { x: 36, y: 0, z: 2 + index * 0.01 },
  targetChunk: '0_0',
  targetPos: { x: 10 + index * 0.01, y: 0, z: 10 },
  creatorPeerId: creator,
  createdAt,
});

const baseLandmark = (ownerId: string): LandmarkBaseEntry => ({
  entryKind: 'base',
  id: 'p0-lm',
  landmarkId: 'p0-lm',
  kind: 'cafe',
  chunk: '0_0',
  pos: { x: 4, y: 0, z: 4 },
  ownerId,
  source: 'built',
  initialName: '晨光馆',
  namedBy: 'owner',
  namedAt: 100,
  createdAt: 100,
});

describe('P0.2 collection quotas and per-author pruning', () => {
  test('governs portals and landmarks with both total and per-author limits while legacy props stay removed', () => {
    for (const collection of ['portals', 'landmarks'] as const) {
      expect(COLLECTION_LIMITS[collection].maxTotal).toBeGreaterThan(0);
      expect(COLLECTION_LIMITS[collection].maxPerAuthor).toBeGreaterThan(0);
      expect(COLLECTION_LIMITS[collection].maxPerAuthor).toBeLessThan(COLLECTION_LIMITS[collection].maxTotal);
    }
    expect('props' in COLLECTION_LIMITS).toBe(false);
    expect('poses' in COLLECTION_LIMITS).toBe(false);
  });

  test('attacker createdAt:0 records cannot evict another author and only prune the attacker own oldest entries', () => {
    const doc = new Y.Doc();
    const victim = createSigner(generateSecretKeyHex());
    const attacker = createSigner(generateSecretKeyHex());
    const victimProp = prop(victim.peerId, 0, 1);
    expect(writeCollectionEntry(doc, 'portals', victimProp.id, victim.sign(victimProp), { author: victim.peerId })).toBe(true);
    for (let i = 0; i < MAX_PORTALS_PER_AUTHOR + 8; i += 1) {
      const p = prop(attacker.peerId, i, 0);
      expect(writeCollectionEntry(doc, 'portals', p.id, attacker.sign(p), { author: attacker.peerId })).toBe(true);
    }
    const map = doc.getMap<{ senderPeerId: string; payload: { createdAt: number; id: string } }>('portals');
    const byAuthor = new Map<string, string[]>();
    for (const [key, raw] of map.entries()) {
      const list = byAuthor.get(raw.senderPeerId) ?? [];
      list.push(key);
      byAuthor.set(raw.senderPeerId, list);
    }
    expect(byAuthor.get(victim.peerId)).toEqual([victimProp.id]);
    expect(byAuthor.get(attacker.peerId)).toHaveLength(MAX_PORTALS_PER_AUTHOR);
    expect(byAuthor.get(attacker.peerId)!.some((key) => key.endsWith('-7'))).toBe(false);
    expect(byAuthor.get(attacker.peerId)!.some((key) => key.endsWith('-8'))).toBe(true);
    expect(byAuthor.get(attacker.peerId)!.some((key) => key.endsWith(`-${MAX_PORTALS_PER_AUTHOR + 7}`))).toBe(true);
    expect(map.get(victimProp.id)?.payload.createdAt).toBe(1);
    doc.destroy();
  });

  test('rejects a new record when total capacity is occupied by other authors', () => {
    const doc = new Y.Doc();
    const map = doc.getMap('portals');
    for (let i = 0; i < COLLECTION_LIMITS.portals.maxTotal; i += 1) map.set(`occupied-${i}`, { raw: i });
    const author = createSigner(generateSecretKeyHex());
    const incoming = author.sign(prop(author.peerId, 0, 10));
    const newKey = `new-${Date.now()}`;
    expect(writeCollectionEntry(doc, 'portals', newKey, incoming, { author: author.peerId })).toBe(false);
    expect(map.size).toBe(COLLECTION_LIMITS.portals.maxTotal);
    expect(map.has(newKey)).toBe(false);
    doc.destroy();
  });

  test('landmark naming overwrites a single per-author key, rejects stale renames, and respects author quotas', () => {
    const doc = new Y.Doc();
    const owner = createSigner(generateSecretKeyHex());
    syncLandmarkToDoc(doc, baseLandmark(owner.peerId), (payload) => owner.sign(payload));
    const first = proposeLandmarkNameInDoc(doc, {
      landmarkId: 'p0-lm', name: '晨光馆', namedBy: 'alice', peerId: owner.peerId, namedAt: 1000,
    }, (payload) => owner.sign(payload));
    expect(first).not.toBeNull();
    const second = proposeLandmarkNameInDoc(doc, {
      landmarkId: 'p0-lm', name: '暮色馆', namedBy: 'alice', peerId: owner.peerId, namedAt: 2000,
    }, (payload) => owner.sign(payload));
    expect(second).not.toBeNull();
    expect(proposeLandmarkNameInDoc(doc, {
      landmarkId: 'p0-lm', name: '过期馆', namedBy: 'alice', peerId: owner.peerId, namedAt: 1500,
    }, (payload) => owner.sign(payload))).toBeNull();
    const namesForOwner = [...doc.getMap('landmarks').entries()].filter(([, raw]) => {
      const env = raw as { payload?: { entryKind?: string; peerId?: string } };
      return env.payload?.entryKind === 'name' && env.payload.peerId === owner.peerId;
    });
    expect(namesForOwner).toHaveLength(1);
    const storedClaim = (doc.getMap('landmarks').get(namesForOwner[0]![0]) as { payload: { name: string } }).payload;
    expect(storedClaim.name).toBe('暮色馆');
    expect(readLandmarksFromDoc(doc).find((lm) => lm.id === 'p0-lm')?.canonical_name).toBe('暮色馆');
    expect(MAX_LANDMARKS_PER_AUTHOR).toBeGreaterThan(1);
    doc.destroy();
  });
});
