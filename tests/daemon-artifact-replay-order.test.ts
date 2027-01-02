import { describe, expect, test, vi } from 'vitest';
import * as Y from 'yjs';
import {
  bytesToBase64,
  createSigner,
  generateSecretKeyHex,
  validateAndCreateArtifact,
  type SignedEnvelope,
} from '../packages/core/src/index';
import { createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';
import type { ExtendedTransportAdapter } from '../packages/daemon/src/adapters/webrtc';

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

describe('#50 daemon replay: a wire-notice preview never outranks the durable Yjs state', () => {
  test('notice first, then the full record dated earlier than local receipt', async () => {
    let msgHandler: ((env: SignedEnvelope<unknown>, from: string) => void) | null = null;
    let transformHandler: ((packet: unknown, from: string) => void) | null = null;
    const transport = {
      kind: 'node-datachannel', appId: 'tabtown', roomId: 'preview-room',
      start: async () => {}, stop: async () => {}, setChunks: () => {},
      send: () => {}, broadcast: () => {},
      onMessage: (h: (env: SignedEnvelope<unknown>, from: string) => void) => { msgHandler = h; return () => { msgHandler = null; }; },
      peers: () => [remote.peerId],
      peerMeta: () => ({ chunk: '0_0', interest: ['0_0'], device: 'dev' }),
      sendTransform: () => {},
      onTransform: (h: (packet: unknown, from: string) => void) => { transformHandler = h; return () => { transformHandler = null; }; },
    } as unknown as ExtendedTransportAdapter;
    const daemon = await createDaemonCitizen({
      displayName: 'ReplayBot', chunks: ['0_0'], storage: createMemoryStorage(), transport, nativeStepMs: 0, antiEntropyMs: 0,
    });
    await daemon.start();
    try {
      const t0 = Date.now();
      const board = makeBoard(t0 - 60_000);
      const doc = new Y.Doc();
      doc.getMap('artifacts').set(board.artifactId, remote.sign({ ...board, id: board.artifactId }));
      msgHandler!(remote.sign({ type: 'crdt_update', chunk: '0_0', update: bytesToBase64(Y.encodeStateAsUpdate(doc)) }), remote.peerId);
      const read = () => (daemon.readResource('town://artifacts') as Array<{
        artifactId: string; stateText: string; interactionRadius?: number; traits?: string[];
        production?: { contents?: Array<{ itemId: string; qty: number }> };
      }>).find((a) => a.artifactId === board.artifactId);
      await vi.waitFor(() => expect(read()).toBeDefined());

      // Like a live peer, stream a pose next to the board before editing it.
      transformHandler!({
        actorId: `${remote.peerId.slice(0, 24)}:self`, displayName: 'Visitor', kind: 'human',
        pos: board.pos, anim: 'idle', pose: 0,
      }, remote.peerId);
      msgHandler!(remote.sign({
        type: 'artifact_mutate', chunk: '0_0', artifactId: board.artifactId, actionVerb: 'write', newStateText: 'Preview',
      }), remote.peerId);
      await vi.waitFor(() => expect(read()?.stateText).toContain('Preview'));

      // Source operation time is 500 ms earlier than the local receipt time of the preview.
      const createdAt = Date.now() - 500;
      const stateKey = `${board.artifactId}:${remote.peerId.slice(0, 12)}`;
      const record = remote.sign({
        id: stateKey, artifactId: board.artifactId, actorPeerId: remote.peerId, createdAt,
        stateText: 'Full notice', holderPeerId: remote.peerId, parentKind: 'chunk_ground', parentId: '0_0',
        pos: { x: 4, y: 0, z: 4 }, historyTail: [], traits: ['container', 'signboard'], interactionRadius: 5.5,
        production: { contents: [{ itemId: 'wheat', qty: 2 }] },
      });
      const doc2 = new Y.Doc();
      Y.applyUpdate(doc2, Y.encodeStateAsUpdate(doc));
      doc2.getMap('artifactStates').set(stateKey, record);
      const deliver = () => msgHandler!(remote.sign({ type: 'crdt_update', chunk: '0_0', update: bytesToBase64(Y.encodeStateAsUpdate(doc2)) }), remote.peerId);
      deliver();
      const expectFull = () => {
        const seen = read();
        expect(seen?.stateText).toContain('Full notice');
        expect(seen?.interactionRadius).toBe(5.5);
        expect(seen?.traits).toEqual(expect.arrayContaining(['container']));
        expect(seen?.production?.contents).toEqual([{ itemId: 'wheat', qty: 2 }]);
      };
      await vi.waitFor(expectFull);
      deliver();
      await new Promise((r) => setTimeout(r, 50));
      expectFull();
    } finally {
      await daemon.stop();
    }
  });
});

