import { afterEach, describe, expect, test, vi } from 'vitest';
import { createSigner, generateSecretKeyHex } from '../packages/core/src/crypto/signing';
import { artifactMutatePayload } from '../packages/core/src/protocol/artifactMutate';
import { emptyInventory } from '../packages/core/src/protocol/items';
import type { SemanticArtifact } from '../packages/core/src/protocol/v2_1';
import { actorIdFor } from '../src/net/validator';
import type { TransportHandlers } from '../src/net/transport';
import type { TownClient } from '../src/app/townClient';
import { patchTown, useTownStore } from '../src/state/useTownStore';

const h = vi.hoisted(() => ({ handlers: null as null | TransportHandlers }));

vi.mock('../src/net/transport', () => ({
  createTransport: (_relays: unknown, _signer: unknown, handlers: TransportHandlers) => {
    h.handlers = handlers;
    return {
      start: async () => {}, stop: async () => {}, close: async () => {}, links: () => [], linkOf: () => undefined,
      send: () => {}, broadcast: () => {}, setInterest: () => {}, setPrivateTopic: () => {}, onLinkUp: () => {},
      onLinkDown: () => {}, announceCitizen: () => {}, sendTransform: () => {}, probe: async () => 'hidden', stats: () => ({}),
    };
  },
}));

const clients: TownClient[] = [];
afterEach(async () => {
  while (clients.length) await clients.pop()!.close();
  patchTown({ artifacts: [], inventory: emptyInventory() });
  vi.unstubAllGlobals();
});

type Spot = { x: number; y: number; z: number };
const HERE: Spot = { x: 0, y: 0, z: 8 };
const FAR: Spot = { x: 0, y: 0, z: 28 };

const boot = async () => {
  vi.stubGlobal('Worker', class { postMessage() {} terminate() {} });
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }), addEventListener: () => {}, removeEventListener: () => {} });
  vi.stubGlobal('navigator', { hardwareConcurrency: 8, language: 'zh' });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  const { createTownClient } = await import('../src/app/townClient');
  const secretKeyHex = generateSecretKeyHex();
  const client = createTownClient(
    { peerId: createSigner(secretKeyHex).peerId, secretKeyHex, displayName: 'Host', avatarSeed: 1, persona: '' },
    { nostr: [], torrent: [], mqtt: [], stun: [], turn: [], turnEndpoint: '' },
    {
      mutes: { ids: [], names: {} }, reputation: {}, isSeeding: false,
      delegation: { mode: 'mutual', isPublishing: false, follows: [], credits: [] },
      devices: { isEnabled: false, preferences: {} }, device: 'abcdef', turn: [], materials: undefined, claims: undefined,
      roomId: `remote-position-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    } as never,
  );
  clients.push(client);

  const peer = () => {
    const signer = createSigner(generateSecretKeyHex());
    const link = { peerId: signer.peerId, device: '' } as never;
    const moveTo = (pos: Spot) => h.handlers!.onTransform({
      actorId: actorIdFor(signer.peerId, 'self'), ownerPeerId: signer.peerId, displayName: 'Guest', kind: 'human', pos, rot: 0, anim: 'idle',
    } as never, link);
    const send = (payload: unknown) => h.handlers!.onEvent(signer.sign(payload) as never, link);
    return { peerId: signer.peerId, moveTo, send };
  };
  return { writer: peer(), holder: peer() };
};

const board = (over: Partial<SemanticArtifact>): SemanticArtifact => ({
  artifactId: 'board_1', name: 'Board', parentKind: 'chunk_ground', parentId: '0_0', pos: { ...HERE },
  creatorPeerId: 'c'.repeat(64), holderPeerId: 'c'.repeat(64), stateText: 'blank', accessRule: 'public',
  portable: true, createdAt: 1, lastMutatedAt: 1, lastWitnessedAt: 1, recentWitnesses: [], historyTail: [],
  ...over,
});

const rewrite = (a: SemanticArtifact) => artifactMutatePayload(a, '0_0', { actionVerb: 'write', newStateText: 'visitor note' });
const textOf = (id: string) => useTownStore.getState().artifacts.find((a) => a.artifactId === id)?.stateText;
const carriedBy = (peerId: string) => board({ parentKind: 'actor_inventory', parentId: peerId, pos: undefined });
const orphan = () => board({ parentKind: 'prop', parentId: 'nowhere', pos: undefined });

describe('browser remote artifact_mutate requires known positions', () => {
  test('rejects a rewrite from a sender it has never placed', async () => {
    const { writer } = await boot();
    const target = board({});
    patchTown({ artifacts: [target] });

    writer.send(rewrite(target));

    expect(textOf(target.artifactId)).toBe('blank');
  });

  test('applies a rewrite from a sender standing next to the artifact', async () => {
    const { writer } = await boot();
    const target = board({});
    patchTown({ artifacts: [target] });
    writer.moveTo(HERE);

    writer.send(rewrite(target));

    expect(textOf(target.artifactId)).toBe('visitor note');
  });

  test.each([
    { target: 'carried by an unplaced peer', make: (holderId: string) => carriedBy(holderId) },
    { target: 'a prop child without coordinates', make: () => orphan() },
  ])('rejects a rewrite of an artifact $target', async ({ make }) => {
    const { writer, holder } = await boot();
    const target = make(holder.peerId);
    patchTown({ artifacts: [target] });
    writer.moveTo(HERE);

    writer.send(rewrite(target));

    expect(textOf(target.artifactId)).toBe('blank');
  });

  test.each([
    { where: 'next to', spot: HERE, expected: 'visitor note' },
    { where: 'far from', spot: FAR, expected: 'blank' },
  ])('judges reach to a carried artifact by its holder: $where the sender', async ({ spot, expected }) => {
    const { writer, holder } = await boot();
    const target = carriedBy(holder.peerId);
    patchTown({ artifacts: [target] });
    writer.moveTo(HERE);
    holder.moveTo(spot);

    writer.send(rewrite(target));

    expect(textOf(target.artifactId)).toBe(expected);
  });

  test('still applies a rewrite of an artifact the sender carries', async () => {
    const { writer } = await boot();
    const target = carriedBy(writer.peerId);
    patchTown({ artifacts: [target] });

    writer.send(rewrite(target));

    expect(textOf(target.artifactId)).toBe('visitor note');
  });
});

const take = (a: SemanticArtifact, targetId: string) => ({
  type: 'artifact_transfer', artifactId: a.artifactId, targetKind: 'actor_inventory', targetId, chunk: '0_0',
});
const relocate = (a: SemanticArtifact) => ({
  type: 'artifact_transfer', artifactId: a.artifactId, targetKind: 'chunk_ground', targetId: '0_0', pos: { ...FAR }, chunk: '0_0',
});
const placeOf = (id: string) => {
  const a = useTownStore.getState().artifacts.find((x) => x.artifactId === id);
  return a && { parentKind: a.parentKind, parentId: a.parentId, pos: a.pos };
};

describe('browser remote artifact_transfer requires known positions', () => {
  test.each([
    { action: 'take', target: 'a ground artifact', make: () => board({}), payload: take },
    { action: 'relocate', target: 'a ground artifact', make: () => board({}), payload: relocate },
  ])('rejects a $action of $target from a sender it has never placed', async ({ make, payload }) => {
    const { writer } = await boot();
    const target = make();
    patchTown({ artifacts: [target] });
    const before = placeOf(target.artifactId);

    writer.send(payload(target, writer.peerId));

    expect(placeOf(target.artifactId)).toEqual(before);
  });

  test.each([
    { action: 'take', payload: take },
    { action: 'relocate', payload: relocate },
  ])('rejects a $action of a prop child without coordinates', async ({ payload }) => {
    const { writer } = await boot();
    const target = orphan();
    patchTown({ artifacts: [target] });
    writer.moveTo(HERE);

    writer.send(payload(target, writer.peerId));

    expect(placeOf(target.artifactId)).toMatchObject({ parentKind: 'prop', parentId: 'nowhere' });
  });

  test('applies a take from a sender standing next to the artifact', async () => {
    const { writer } = await boot();
    const target = board({});
    patchTown({ artifacts: [target] });
    writer.moveTo(HERE);

    writer.send(take(target, writer.peerId));

    expect(placeOf(target.artifactId)).toMatchObject({ parentKind: 'actor_inventory', parentId: writer.peerId });
  });

  test('still lets an unplaced sender put down what it carries', async () => {
    const { writer } = await boot();
    const target = carriedBy(writer.peerId);
    patchTown({ artifacts: [target] });

    writer.send(relocate(target));

    expect(placeOf(target.artifactId)).toMatchObject({ parentKind: 'chunk_ground', pos: FAR });
  });
});
