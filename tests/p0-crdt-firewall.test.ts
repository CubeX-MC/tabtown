import { afterEach, describe, expect, test, vi } from 'vitest';
import * as Y from 'yjs';
import {
  COLLECTION_LIMITS,
  createChunkFirewall,
  createSigner,
  generateSecretKeyHex,
  type PortalAnchor,
} from '../packages/core/src/index';
import { verifyChunkUpdateOnce } from './helpers';

const makeProp = (creator: string, index: number): PortalAnchor => ({
  id: `p0-portal-${index}`,
  label: `Gate ${index}`,
  sourceChunk: '1_0',
  sourcePos: { x: 36, y: 0, z: 2 + index * 0.01 },
  targetChunk: '0_0',
  targetPos: { x: 10 + index * 0.01, y: 0, z: 10 },
  creatorPeerId: creator,
  createdAt: 1000 + index,
});

const encodeDoc = (doc: Y.Doc): Uint8Array => Y.encodeStateAsUpdate(doc);

afterEach(() => vi.restoreAllMocks());

describe('P0.1 inbound CRDT firewall', () => {
  test('applies a schema-valid, author-signed batch to the live document', () => {
    const author = createSigner(generateSecretKeyHex());
    const live = new Y.Doc();
    const incoming = new Y.Doc();
    const prop = makeProp(author.peerId, 1);
    incoming.getMap('portals').set(prop.id, author.sign(prop));

    const verdict = verifyChunkUpdateOnce(live, encodeDoc(incoming));
    expect(verdict).toMatchObject({ ok: true, changed: 1 });
    expect(live.getMap('portals').size).toBe(1);
    live.destroy();
    incoming.destroy();
  });

  test('rejects forged signatures and malformed signed fields without touching the live document', () => {
    const author = createSigner(generateSecretKeyHex());
    const attacker = createSigner(generateSecretKeyHex());
    const live = new Y.Doc();

    const prop = makeProp(author.peerId, 2);
    const signed = author.sign(prop);
    const forged = { ...signed, payload: { ...prop, colorHex: '#000000' } };
    const forgedDoc = new Y.Doc();
    forgedDoc.getMap('portals').set(prop.id, forged);
    expect(verifyChunkUpdateOnce(live, encodeDoc(forgedDoc))).toMatchObject({ ok: false, reason: 'signature' });
    expect(live.getMap('portals').size).toBe(0);

    const malformed = { ...prop, id: 'p0-malformed', sourceChunk: 'not_a_chunk' };
    const malformedDoc = new Y.Doc();
    malformedDoc.getMap('portals').set(malformed.id, author.sign(malformed));
    expect(verifyChunkUpdateOnce(live, encodeDoc(malformedDoc))).toMatchObject({ ok: false, reason: 'shape' });
    expect(live.getMap('portals').size).toBe(0);

    const wrongAuthor = attacker.sign(prop);
    const wrongAuthorDoc = new Y.Doc();
    wrongAuthorDoc.getMap('portals').set(prop.id, wrongAuthor);
    expect(verifyChunkUpdateOnce(live, encodeDoc(wrongAuthorDoc))).toMatchObject({ ok: false, reason: 'author' });
    expect(live.getMap('portals').size).toBe(0);

    forgedDoc.destroy();
    malformedDoc.destroy();
    wrongAuthorDoc.destroy();
    live.destroy();
  });

  test('rejects a mixed batch wholesale without letting valid entries leak into the live document', () => {
    const author = createSigner(generateSecretKeyHex());
    const live = new Y.Doc();
    const good = author.sign(makeProp(author.peerId, 3));
    const badProp = { ...makeProp(author.peerId, 4), sourceChunk: 'not_a_chunk' };
    const batch = new Y.Doc();
    batch.getMap('portals').set(good.payload.id, good);
    batch.getMap('portals').set(badProp.id, author.sign(badProp));

    expect(verifyChunkUpdateOnce(live, encodeDoc(batch))).toMatchObject({ ok: false, reason: 'shape', changed: 0 });
    expect(live.getMap('portals').size).toBe(0);
    expect(live.getMap('portals').has(good.payload.id)).toBe(false);
    expect(live.getMap('portals').has(badProp.id)).toBe(false);

    const raw = new Y.Doc();
    raw.getMap('portals').set('raw', makeProp(author.peerId, 5));
    expect(verifyChunkUpdateOnce(live, encodeDoc(raw))).toMatchObject({ ok: false, reason: 'unsigned' });
    expect(live.getMap('portals').size).toBe(0);
    expect(live.getMap('portals').has('raw')).toBe(false);
    batch.destroy();
    raw.destroy();
    live.destroy();
  });

  test('accepts valid over-soft-cap batches verbatim so partition clocks stay intact (read caps apply later)', () => {
    const author = createSigner(generateSecretKeyHex());
    const live = new Y.Doc();
    const tooMany = new Y.Doc();
    for (let i = 0; i <= COLLECTION_LIMITS.portals.maxPerAuthor; i += 1) {
      const prop = makeProp(author.peerId, 10 + i);
      tooMany.getMap('portals').set(prop.id, author.sign(prop));
    }
    expect(verifyChunkUpdateOnce(live, encodeDoc(tooMany))).toMatchObject({ ok: true, changed: COLLECTION_LIMITS.portals.maxPerAuthor + 1 });
    expect(live.getMap('portals').size).toBe(COLLECTION_LIMITS.portals.maxPerAuthor + 1);
    // The stored envelopes are the sender's original objects, not rewritten copies.
    for (const [key, raw] of live.getMap('portals').entries()) {
      expect((raw as { senderPeerId: string }).senderPeerId).toBe(author.peerId);
      expect((raw as { payload: { id: string } }).payload.id).toBe(key);
    }
    tooMany.destroy();
    live.destroy();
  });

  test('rejects invalid Yjs bytes and unknown newly introduced root maps', () => {
    const author = createSigner(generateSecretKeyHex());
    const live = new Y.Doc();
    expect(verifyChunkUpdateOnce(live, new Uint8Array([1, 2, 3, 4]))).toMatchObject({ ok: false, reason: 'invalid-update' });
    const unknown = new Y.Doc();
    unknown.getMap('totallyUnknownMap').set('x', author.sign({ id: 'x' }));
    expect(verifyChunkUpdateOnce(live, encodeDoc(unknown))).toMatchObject({ ok: false, reason: 'unknown-collection' });
    expect(live.share.has('totallyUnknownMap')).toBe(false);
    unknown.destroy();
    live.destroy();
  });

  test('stateful ChunkFirewall captures and verifies overwrites of an existing key in O(delta)', () => {
    const author = createSigner(generateSecretKeyHex());
    const live = new Y.Doc();
    const base = makeProp(author.peerId, 20);
    // Keep one Y.Doc producer so later overwrites are deterministic Yjs updates
    // relative to the seed value (not a conflicting fresh-client item).
    const existingDoc = new Y.Doc();
    existingDoc.getMap('portals').set(base.id, author.sign(base));
    Y.applyUpdate(live, encodeDoc(existingDoc), 'seed');
    const firewall = createChunkFirewall(live);

    const first = makeProp(author.peerId, 21);
    const firstDoc = new Y.Doc();
    firstDoc.getMap('portals').set(first.id, author.sign(first));
    expect(firewall.verify(encodeDoc(firstDoc), { origin: 'remote-first' })).toMatchObject({ ok: true, changed: 1 });
    expect(firewall.isDirty).toBe(false);
    const shadowRef = firewall.shadowDoc;

    // A local write is mirrored incrementally through the liveDoc update listener.
    const localProp = makeProp(author.peerId, 22);
    const localDoc = new Y.Doc();
    localDoc.getMap('portals').set(localProp.id, author.sign(localProp));
    Y.applyUpdate(live, encodeDoc(localDoc), 'local-write');
    expect(firewall.shadowDoc).toBe(shadowRef);
    expect(firewall.shadowDoc.getMap('portals').get(localProp.id)).toBeDefined();

    // Overwriting the existing key (not adding a new key) must still be observed and verified.
    const overwrite = { ...base, label: 'remote-version' };
    const overwriteEnv = author.sign(overwrite);
    existingDoc.getMap('portals').set(base.id, overwriteEnv);
    expect(firewall.verify(encodeDoc(existingDoc), { origin: 'remote-overwrite' })).toMatchObject({ ok: true, changed: 1 });
    expect(firewall.shadowDoc).toBe(shadowRef);
    expect((live.getMap('portals').get(base.id) as { payload: { label?: string } }).payload.label).toBe('remote-version');

    // The same overwrite path with a tampered signature is captured and blocked.
    const tampered = { ...overwriteEnv, payload: { ...overwrite, label: 'forged-version' } };
    existingDoc.getMap('portals').set(base.id, tampered);
    expect(firewall.verify(encodeDoc(existingDoc), { origin: 'remote-tampered' })).toMatchObject({
      ok: false,
      reason: 'signature',
    });
    expect((live.getMap('portals').get(base.id) as { payload: { label?: string } }).payload.label).toBe('remote-version');
    expect(firewall.isDirty).toBe(true);

    firewall.destroy();
    existingDoc.destroy();
    firstDoc.destroy();
    localDoc.destroy();
    live.destroy();
  });

  test('a rejected malicious update marks the shadow dirty and the next valid update still succeeds', () => {
    const author = createSigner(generateSecretKeyHex());
    const live = new Y.Doc();
    const seedDoc = new Y.Doc();
    const seed = makeProp(author.peerId, 30);
    seedDoc.getMap('portals').set(seed.id, author.sign(seed));
    Y.applyUpdate(live, encodeDoc(seedDoc), 'seed');
    const firewall = createChunkFirewall(live);

    const good = makeProp(author.peerId, 31);
    const goodDoc = new Y.Doc();
    goodDoc.getMap('portals').set(good.id, author.sign(good));
    expect(firewall.verify(encodeDoc(goodDoc), { origin: 'remote-good-1' })).toMatchObject({ ok: true, changed: 1 });

    const evil = makeProp(author.peerId, 32);
    const evilEnv = author.sign(evil);
    const forged = { ...evilEnv, payload: { ...evil, label: 'forged' } };
    const evilDoc = new Y.Doc();
    evilDoc.getMap('portals').set(evil.id, forged);
    expect(firewall.verify(encodeDoc(evilDoc), { origin: 'remote-evil' })).toMatchObject({
      ok: false,
      reason: 'signature',
    });
    expect(firewall.isDirty).toBe(true);
    expect(live.getMap('portals').has(evil.id)).toBe(false);

    const next = makeProp(author.peerId, 33);
    const nextDoc = new Y.Doc();
    nextDoc.getMap('portals').set(next.id, author.sign(next));
    expect(firewall.verify(encodeDoc(nextDoc), { origin: 'remote-good-2' })).toMatchObject({ ok: true, changed: 1 });
    expect(firewall.isDirty).toBe(false);
    expect(live.getMap('portals').get(next.id)).toBeDefined();
    expect(live.getMap('portals').has(evil.id)).toBe(false);
    expect(firewall.shadowDoc.getMap('portals').has(evil.id)).toBe(false);
    expect(firewall.shadowDoc.getMap('portals').has(next.id)).toBe(true);

    firewall.destroy();
    seedDoc.destroy();
    goodDoc.destroy();
    evilDoc.destroy();
    nextDoc.destroy();
    live.destroy();
  });
});
