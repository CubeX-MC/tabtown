import { afterEach, describe, expect, test, vi } from 'vitest';
import * as Y from 'yjs';
import {
  bytesToBase64,
  createSigner,
  generateSecretKeyHex,
  withSharedOp,
  type ActorInventory,
  type ItemSlot,
  type PhysicalContainer,
} from '../packages/core/src/index';
import { createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import type { ExtendedTransportAdapter } from '../packages/daemon/src/adapters/webrtc';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';

const remote = createSigner(generateSecretKeyHex());
const SETTLE_MS = 450;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const bread = (qty: number): ItemSlot => ({ kind: 'item', itemId: 'bread', qty });
const EMPTY = Array.from({ length: 10 }, () => null);
const stops: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  while (stops.length) await stops.pop()!();
});

const boot = async (slots: Array<ItemSlot | null>, boxSlots: Array<ItemSlot | null>, over: Partial<PhysicalContainer> = {}) => {
  let handler: ((env: never, from: string) => void) | null = null;
  const transport = {
    kind: 'node-datachannel', appId: 'tabtown', roomId: 'p73-shared',
    start: async () => {}, stop: async () => {}, setChunks: () => {}, send: () => {}, broadcast: () => {},
    onMessage: (h: (env: never, from: string) => void) => { handler = h; return () => { handler = null; }; },
    peers: () => [remote.peerId], peerMeta: () => ({ chunk: '0_0', interest: ['0_0'], device: 'dev' }), sendTransform: () => {},
  } as unknown as ExtendedTransportAdapter;
  const storage = createMemoryStorage();
  const inventory: ActorInventory = { capacity: 8, heldSlot: 0, slots: [...slots, ...Array.from({ length: 8 - slots.length }, () => null)] };
  await storage.set('state:citizen', { inventory, lastSavedAt: Date.now() });
  const daemon = await createDaemonCitizen({ displayName: 'Keeper', chunks: ['0_0'], storage, transport, nativeStepMs: 0, antiEntropyMs: 0 });
  await daemon.start();
  stops.push(() => daemon.stop());
  const me = () => daemon.readResource('town://self') as { pos: PhysicalContainer['pos']; inventory: ActorInventory };
  const doc = new Y.Doc();
  const box: PhysicalContainer = {
    id: 'box1', kind: 'chest', chunk: '0_0', pos: { ...me().pos }, rotY: 0, creatorPeerId: remote.peerId, capacity: 10,
    durability: 100, maxDurability: 100, lockKind: 'unlocked', slots: [...boxSlots, ...EMPTY].slice(0, 10), createdAt: 1_000, lastMutatedAt: 1_000, ...over,
  };
  const push = (next: PhysicalContainer) => {
    doc.getMap('containers').set(next.id, remote.sign(next));
    handler!(remote.sign({ type: 'crdt_update', chunk: '0_0', update: bytesToBase64(Y.encodeStateAsUpdate(doc)) }) as never, remote.peerId);
  };
  push(box);
  const tool = async (name: string, args: Record<string, unknown>) =>
    (await daemon.callTool(name, args)) as { ok: boolean; error?: string; data?: Record<string, unknown> };
  await vi.waitFor(async () => expect((await tool('container_withdraw', { containerId: 'box1', slotIndex: 99 })).error).toBe('empty_container_slot'));
  const carried = (itemId: string) =>
    me().inventory.slots.reduce((n, s) => n + (s?.kind === 'item' && s.itemId === itemId ? s.qty : 0), 0);
  return { daemon, tool, carried, push, box, storage, send: (payload: unknown) => handler!(remote.sign(payload) as never, remote.peerId) };
};

describe('P7.3 daemon settles shared containers like the browser', () => {
  test('a deposit leaves the backpack at once and is never duplicated', async () => {
    const { tool, carried } = await boot([bread(5)], []);
    expect((await tool('container_deposit', { containerId: 'box1', slotIndex: 0 })).ok).toBe(true);
    expect(carried('bread')).toBe(0);
    await wait(SETTLE_MS);
    expect(carried('bread')).toBe(0);
    expect((await tool('container_withdraw', { containerId: 'box1', slotIndex: 0 })).ok).toBe(true);
    await wait(SETTLE_MS);
    expect(carried('bread')).toBe(5);
  });

  test('two quick withdrawals both arrive', async () => {
    const { tool, carried } = await boot([], [bread(3), { kind: 'item', itemId: 'wheat', qty: 2 }]);
    expect((await tool('container_withdraw', { containerId: 'box1', slotIndex: 0 })).ok).toBe(true);
    expect((await tool('container_withdraw', { containerId: 'box1', slotIndex: 1 })).ok).toBe(true);
    await wait(SETTLE_MS);
    expect(carried('bread')).toBe(3);
    expect(carried('wheat')).toBe(2);
  });

  test('stopping right after a withdrawal still saves the item', async () => {
    const { tool, daemon, storage } = await boot([], [bread(3)]);
    expect((await tool('container_withdraw', { containerId: 'box1', slotIndex: 0 })).ok).toBe(true);
    stops.pop();
    await daemon.stop();
    const saved = await storage.get<{ inventory: ActorInventory }>('state:citizen');
    expect(saved?.inventory.slots.some((s) => s?.kind === 'item' && s.itemId === 'bread' && s.qty === 3)).toBe(true);
  });

  test('a damage notice over WebRTC is not applied a second time', async () => {
    const { tool, push, box, send } = await boot([], [bread(3)]);
    push(withSharedOp({ ...box, durability: 80, lastMutatedAt: Date.now() }, 'op-remote-hit'));
    send({ type: 'damage_prop', targetKind: 'container', targetId: 'box1', damage: 20, pos: box.pos, chunk: '0_0' });
    await wait(150);
    const res = await tool('container_withdraw', { containerId: 'box1', slotIndex: 0 });
    expect((res.data!.container as PhysicalContainer).durability).toBe(80);
  });
});
