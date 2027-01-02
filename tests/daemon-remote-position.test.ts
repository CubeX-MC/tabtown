import { afterEach, describe, expect, test, vi } from 'vitest';
import { createSigner, generateSecretKeyHex } from '../packages/core/src/crypto/signing';
import { artifactMutatePayload } from '../packages/core/src/protocol/artifactMutate';
import type { PeerId, SignedEnvelope, Vec3 } from '../packages/core/src/protocol/types';
import { ARTIFACT_MUTATE_COOLDOWN_MS, type SemanticArtifact } from '../packages/core/src/protocol/v2_1';
import { generateAllSeedArtifacts } from '../packages/core/src/seeds/worldSeeds';
import { createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import { createLoopbackBus } from '../packages/daemon/src/adapters/transport';
import type { ExtendedTransportAdapter } from '../packages/daemon/src/adapters/webrtc';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';

const stops: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  while (stops.length) await stops.pop()!().catch(() => {});
  vi.useRealTimers();
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

const startDaemon = async (transport: ExtendedTransportAdapter, pos?: Vec3, secretKeyHex?: string) => {
  const storage = createMemoryStorage();
  if (pos) await storage.set('state:citizen', { chunkKey: '0_0', pos, lastSavedAt: 0 });
  const daemon = await createDaemonCitizen({
    displayName: 'Keeper', chunks: ['0_0'], storage, transport, nativeStepMs: 0, antiEntropyMs: 0,
    ...(secretKeyHex && { secretKeyHex }),
  });
  await daemon.start();
  stops.push(() => daemon.stop());
  const artifacts = () => daemon.readResource('town://artifacts') as SemanticArtifact[];
  const find = (artifactId: string) => artifacts().find((a) => a.artifactId === artifactId);
  const createBoard = async () => {
    const res = await daemon.callTool('create_artifact', {
      name: 'Board', stateText: 'blank', accessRule: 'public', parentKind: 'chunk_ground', parentId: '0_0',
      portable: true, microPreset: 'stone_idol',
    });
    expect(res.ok).toBe(true);
    return (res.data as { artifact: SemanticArtifact }).artifact;
  };
  return { daemon, find, createBoard };
};

/** A daemon plus a remote peer whose signed messages are injected straight into its transport. */
const bootWithRemote = async () => {
  let handler: ((env: SignedEnvelope<unknown>, from: PeerId) => void) | null = null;
  const remote = createSigner(generateSecretKeyHex());
  const holder = createSigner(generateSecretKeyHex());
  const d = await startDaemon({
    kind: 'loopback', appId: 'tabtown', roomId: 'remote-position',
    start: async () => {}, stop: async () => {}, setChunks: () => {}, send: () => {}, broadcast: () => {},
    onMessage: (next: (env: SignedEnvelope<unknown>, from: PeerId) => void) => { handler = next; return () => { handler = null; }; },
    peers: () => [holder.peerId],
    peerMeta: () => ({ chunk: '0_0', interest: ['0_0'], device: 'dev' }),
    sendTransform: () => {},
  } as unknown as ExtendedTransportAdapter);
  const receive = async (payload: unknown, from = remote) => {
    handler?.(from.sign(payload) as SignedEnvelope<unknown>, from.peerId);
    await settle();
  };
  const moveTo = (pos: unknown, from = remote) => receive({ type: 'move', actorId: `${from.peerId.slice(0, 24)}:self`, pos }, from);
  return { ...d, remotePeerId: remote.peerId, holder, receive, moveTo };
};

const rewrite = (a: SemanticArtifact) => artifactMutatePayload(a, '0_0', { actionVerb: 'write', newStateText: 'visitor note' });
const take = (a: SemanticArtifact, targetId: string) => ({
  type: 'artifact_transfer', artifactId: a.artifactId, targetKind: 'actor_inventory', targetId, chunk: '0_0',
});
const dropAway = (a: SemanticArtifact) => ({
  type: 'artifact_transfer', artifactId: a.artifactId, targetKind: 'chunk_ground', targetId: '0_0',
  pos: { x: a.pos!.x + 20, y: a.pos!.y, z: a.pos!.z }, chunk: '0_0',
});

describe('daemon remote writes require a known sender position', () => {
  test.each([
    { position: 'never announced', pos: undefined },
    { position: 'not finite', pos: { x: 'here', y: 0, z: 0 } },
  ])('rejects a rewrite when the position is $position', async ({ pos }) => {
    const d = await bootWithRemote();
    const board = await d.createBoard();
    if (pos) await d.moveTo(pos);

    await d.receive(rewrite(board));

    expect(d.find(board.artifactId)?.stateText).toBe('blank');
  });

  test.each([
    { action: 'take', payload: take },
    { action: 'relocate', payload: (a: SemanticArtifact) => dropAway(a) },
  ])('rejects a remote $action when the position is unknown', async ({ payload }) => {
    const d = await bootWithRemote();
    const board = await d.createBoard();

    await d.receive(payload(board, d.remotePeerId));

    expect(d.find(board.artifactId)).toMatchObject({ parentKind: 'chunk_ground', pos: board.pos });
  });

  test('applies a remote take once the position is known', async () => {
    const d = await bootWithRemote();
    const board = await d.createBoard();
    await d.moveTo(board.pos);

    await d.receive(take(board, d.remotePeerId));

    // Items in someone else's backpack drop out of the daemon's visible artifacts.
    expect(d.find(board.artifactId)).toBeUndefined();
  });

  test('a loopback daemon that has never walked can still write for its peers', async () => {
    const soup = generateAllSeedArtifacts('0_0').find((x) => x.artifactId === 'bld:0_0:b10:canteen:soup')!;
    const bus = createLoopbackBus();
    const join = (secretKeyHex: string, pos?: Vec3) =>
      startDaemon(bus.connect(createSigner(secretKeyHex).peerId) as ExtendedTransportAdapter, pos, secretKeyHex);
    const writer = await join(generateSecretKeyHex(), soup.pos);
    const reader = await join(generateSecretKeyHex());

    const res = await writer.daemon.callTool('mutate_artifact', {
      artifactId: soup.artifactId, actionVerb: 'write', newStateText: 'hello',
    });
    await settle();

    expect(res).toMatchObject({ ok: true });
    expect(reader.find(soup.artifactId)?.stateText).toContain('hello');
  });
});

describe('daemon remote writes require a known target position', () => {
  /** The board sits in a third peer's backpack; the remote writer stands 100 m from where it was. */
  const bootWithCarriedBoard = async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const d = await bootWithRemote();
    const board = await d.createBoard();
    const handed = await d.daemon.callTool('transfer_artifact', {
      artifactId: board.artifactId, targetKind: 'actor_inventory', targetId: d.holder.peerId,
    });
    expect(handed).toMatchObject({ ok: true });
    vi.setSystemTime(Date.now() + ARTIFACT_MUTATE_COOLDOWN_MS + 1);
    await d.moveTo({ x: board.pos!.x + 100, y: 0, z: board.pos!.z });
    const text = () => d.find(board.artifactId)?.stateText;
    return { ...d, board: d.find(board.artifactId)!, boardPos: board.pos!, text };
  };

  test.each([
    { position: 'never announced', pos: undefined },
    { position: 'not finite', pos: { x: 'here', y: 0, z: 0 } },
  ])('rejects a remote rewrite when the holder position is $position', async ({ pos }) => {
    const d = await bootWithCarriedBoard();
    if (pos) await d.moveTo(pos, d.holder);

    await d.receive(rewrite(d.board));

    expect(d.text()).toBe('blank');
  });

  test('applies a remote rewrite next to a holder whose position is known', async () => {
    const d = await bootWithCarriedBoard();
    await d.moveTo(d.boardPos, d.holder);
    await d.moveTo(d.boardPos);

    await d.receive(rewrite(d.board));

    expect(d.text()).toBe('visitor note');
  });

  test.each([
    { action: 'rewrite', payload: (a: SemanticArtifact) => rewrite(a) },
    { action: 'take', payload: take },
  ])('rejects a remote $action of a prop child that has no coordinates', async ({ payload }) => {
    const d = await bootWithRemote();
    const created = await d.daemon.callTool('create_artifact', {
      name: 'Note', stateText: 'blank', accessRule: 'public', parentKind: 'prop', parentId: 'nowhere',
      portable: true, microPreset: 'stone_idol',
    });
    const note = (created.data as { artifact: SemanticArtifact }).artifact;
    expect(note.pos).toBeUndefined();
    await d.moveTo({ x: 100, y: 0, z: 100 });

    await d.receive(payload(note, d.remotePeerId));

    // Without coordinates it is not listed, so hand it to a connected peer and read it there.
    expect(await d.daemon.callTool('transfer_artifact', {
      artifactId: note.artifactId, targetKind: 'actor_inventory', targetId: d.holder.peerId,
    })).toMatchObject({ ok: true });
    expect(d.find(note.artifactId)?.stateText).toBe('blank');
  });

  test('local writes still apply when the holder position is unknown', async () => {
    const d = await bootWithCarriedBoard();

    const res = await d.daemon.callTool('mutate_artifact', {
      artifactId: d.board.artifactId, actionVerb: 'write', newStateText: 'host note',
    });

    expect(res).toMatchObject({ ok: true });
    expect(d.text()).toContain('host note');
  });
});
