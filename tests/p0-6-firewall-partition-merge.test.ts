import { describe, expect, test } from 'vitest';
import * as Y from 'yjs';
import { createSigner, generateSecretKeyHex, type WorldLogEntry } from '../packages/core/src/index';
import { createYjsWorld } from '../src/state/yjsWorld';
import { toBase64 } from '../src/state/base64';

const A = createSigner(generateSecretKeyHex());
const B = createSigner(generateSecretKeyHex());
const C = createSigner(generateSecretKeyHex());
const D = createSigner(generateSecretKeyHex());
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const logEntry = (author: typeof A, id: string, createdAt: number): WorldLogEntry => ({
  id,
  text: `entry ${id}`,
  authorPeerId: author.peerId,
  createdAt,
});

const partition = (author: typeof A, prefix: string, count: number): Y.Doc => {
  const doc = new Y.Doc();
  for (let i = 0; i < count; i += 1) {
    const entry = logEntry(author, `${prefix}_${i}`, 1_000 + i);
    doc.getMap('log').set(entry.id, author.sign(entry));
  }
  return doc;
};

const linkFor = (signer: typeof A) => ({
  peerId: signer.peerId,
  device: '',
  chunk: '0_0',
  interest: ['0_0'],
  connectedAt: Date.now(),
}) as never;

describe('P0-6 partition merge accepts valid batches verbatim and caps at read time', () => {
  test('80 + 60 logs from different partitions converge identically on both ends and keep both authors', async () => {
    const partA = partition(A, 'a', 80);
    const partB = partition(B, 'b', 60);
    const roomA = `p0-6-a-${Date.now()}-${Math.random()}`;
    const roomB = `p0-6-b-${Date.now()}-${Math.random()}`;
    const worldA = createYjsWorld({ signer: C, links: () => [], send: () => {}, onChange: () => {}, roomId: roomA });
    const worldB = createYjsWorld({ signer: C, links: () => [], send: () => {}, onChange: () => {}, roomId: roomB });
    try {
      worldA.setWindow(['0_0']);
      worldB.setWindow(['0_0']);
      await wait(60);
      const updateA = toBase64(Y.encodeStateAsUpdate(partA));
      const updateB = toBase64(Y.encodeStateAsUpdate(partB));
      const link = linkFor(A);
      worldA.receive({ type: 'crdt_update', chunk: '0_0', update: updateA }, link);
      worldA.receive({ type: 'crdt_update', chunk: '0_0', update: updateB }, link);
      worldB.receive({ type: 'crdt_update', chunk: '0_0', update: updateB }, link);
      worldB.receive({ type: 'crdt_update', chunk: '0_0', update: updateA }, link);
      worldA.flushView();
      worldB.flushView();
      expect(worldA.docOf('0_0')!.getMap('log').size).toBe(140);
      expect(worldB.docOf('0_0')!.getMap('log').size).toBe(140);
      const logsA = worldA.view('0_0').log;
      const logsB = worldB.view('0_0').log;
      expect(logsA.map((l) => l.id)).toEqual(logsB.map((l) => l.id));
      expect(logsA.length).toBeLessThanOrEqual(120);
      expect(logsA.length).toBeGreaterThan(0);
      expect(new Set(logsA.map((l) => l.authorPeerId))).toEqual(new Set([A.peerId, B.peerId]));
      expect(logsA.some((l) => l.id.startsWith('a_'))).toBe(true);
      expect(logsA.some((l) => l.id.startsWith('b_'))).toBe(true);

      // A later update from the same producer (B) must still merge: its clock was never rewritten.
      const follow = logEntry(B, 'b_follow', Date.now() - 500);
      partB.getMap('log').set(follow.id, B.sign(follow));
      worldA.receive({ type: 'crdt_update', chunk: '0_0', update: toBase64(Y.encodeStateAsUpdate(partB)) }, link);
      worldA.flushView();
      expect(worldA.view('0_0').log.some((l) => l.id === 'b_follow')).toBe(true);
    } finally {
      await worldA.close();
      await worldB.close();
      partA.destroy();
      partB.destroy();
    }
  });

  test('one author flooding 200 records cannot squeeze another author out of the read view', async () => {
    const flood = partition(C, 'flood', 200);
    const victim = partition(D, 'victim', 1);
    const world = createYjsWorld({ signer: A, links: () => [], send: () => {}, onChange: () => {}, roomId: `p0-6-c-${Date.now()}-${Math.random()}` });
    try {
      world.setWindow(['0_0']);
      await wait(60);
      const link = linkFor(C);
      world.receive({ type: 'crdt_update', chunk: '0_0', update: toBase64(Y.encodeStateAsUpdate(flood)) }, link);
      world.receive({ type: 'crdt_update', chunk: '0_0', update: toBase64(Y.encodeStateAsUpdate(victim)) }, link);
      world.flushView();
      const logs = world.view('0_0').log;
      expect(logs.some((l) => l.id === 'victim_0')).toBe(true);
      expect(logs.filter((l) => l.authorPeerId === C.peerId).length).toBeLessThanOrEqual(30);
      expect(logs.length).toBeLessThanOrEqual(120);
    } finally {
      await world.close();
      flood.destroy();
      victim.destroy();
    }
  });
});
