import { afterEach, describe, expect, test, vi } from 'vitest';
import * as Y from 'yjs';
import {
  COLLECTION_LIMITS,
  createSigner,
  generateSecretKeyHex,
  verifyIncomingChunkUpdate,
  type PlacedProp,
} from '../packages/core/src/index';

const makeProp = (creator: string, index: number): PlacedProp => ({
  id: `p0-prop-${index}`,
  prefabId: 'bench',
  colorHex: '#a8683f',
  pos: { x: 2, y: 0, z: 2 },
  rotY: 0,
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
    incoming.getMap('props').set(prop.id, author.sign(prop));

    const verdict = verifyIncomingChunkUpdate(live, encodeDoc(incoming));
    expect(verdict).toMatchObject({ ok: true, changed: 1 });
    expect(live.getMap('props').size).toBe(1);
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
    forgedDoc.getMap('props').set(prop.id, forged);
    expect(verifyIncomingChunkUpdate(live, encodeDoc(forgedDoc))).toMatchObject({ ok: false, reason: 'signature' });
    expect(live.getMap('props').size).toBe(0);

    const malformed = { ...prop, id: 'p0-malformed', prefabId: 'not_a_real_prefab' };
    const malformedDoc = new Y.Doc();
    malformedDoc.getMap('props').set(malformed.id, author.sign(malformed));
    expect(verifyIncomingChunkUpdate(live, encodeDoc(malformedDoc))).toMatchObject({ ok: false, reason: 'shape' });
    expect(live.getMap('props').size).toBe(0);

    const wrongAuthor = attacker.sign(prop);
    const wrongAuthorDoc = new Y.Doc();
    wrongAuthorDoc.getMap('props').set(prop.id, wrongAuthor);
    expect(verifyIncomingChunkUpdate(live, encodeDoc(wrongAuthorDoc))).toMatchObject({ ok: false, reason: 'author' });
    expect(live.getMap('props').size).toBe(0);

    forgedDoc.destroy();
    malformedDoc.destroy();
    wrongAuthorDoc.destroy();
    live.destroy();
  });

  test('salvages clean entries from a mixed batch while dropping invalid and unsigned entries', () => {
    const author = createSigner(generateSecretKeyHex());
    const live = new Y.Doc();
    const good = author.sign(makeProp(author.peerId, 3));
    const badProp = { ...makeProp(author.peerId, 4), colorHex: 'red' };
    const batch = new Y.Doc();
    batch.getMap('props').set(good.payload.id, good);
    batch.getMap('props').set(badProp.id, author.sign(badProp));

    expect(verifyIncomingChunkUpdate(live, encodeDoc(batch))).toMatchObject({ ok: false, reason: 'shape', salvaged: true, changed: 1 });
    expect(live.getMap('props').size).toBe(1);
    expect(live.getMap('props').has(good.payload.id)).toBe(true);
    expect(live.getMap('props').has(badProp.id)).toBe(false);

    const raw = new Y.Doc();
    raw.getMap('props').set('raw', makeProp(author.peerId, 5));
    expect(verifyIncomingChunkUpdate(live, encodeDoc(raw))).toMatchObject({ ok: false, reason: 'unsigned' });
    expect(live.getMap('props').size).toBe(1);
    expect(live.getMap('props').has('raw')).toBe(false);
    batch.destroy();
    raw.destroy();
    live.destroy();
  });

  test('enforces per-author and total collection caps inside the staging document', () => {
    const author = createSigner(generateSecretKeyHex());
    const live = new Y.Doc();
    const tooMany = new Y.Doc();
    for (let i = 0; i <= COLLECTION_LIMITS.props.maxPerAuthor; i += 1) {
      const prop = makeProp(author.peerId, 10 + i);
      tooMany.getMap('props').set(prop.id, author.sign(prop));
    }
    expect(verifyIncomingChunkUpdate(live, encodeDoc(tooMany))).toMatchObject({ ok: false, reason: 'quota' });
    expect(live.getMap('props').size).toBe(0);
    tooMany.destroy();
    live.destroy();
  });

  test('rejects invalid Yjs bytes and unknown newly introduced root maps', () => {
    const author = createSigner(generateSecretKeyHex());
    const live = new Y.Doc();
    expect(verifyIncomingChunkUpdate(live, new Uint8Array([1, 2, 3, 4]))).toMatchObject({ ok: false, reason: 'invalid-update' });
    const unknown = new Y.Doc();
    unknown.getMap('totallyUnknownMap').set('x', author.sign({ id: 'x' }));
    expect(verifyIncomingChunkUpdate(live, encodeDoc(unknown))).toMatchObject({ ok: false, reason: 'unknown-collection' });
    expect(live.share.has('totallyUnknownMap')).toBe(false);
    unknown.destroy();
    live.destroy();
  });
});
