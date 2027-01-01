import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import * as Y from 'yjs';
import { bytesToBase64, createSigner, generateSecretKeyHex } from '../packages/core/src/index';
import {
  countItemInInventory,
  emptyInventory,
  type ActorInventory,
  type GroundItemRecord,
  type ItemSlot,
  type PhysicalContainer,
} from '../packages/core/src/protocol/items';
import { MAX_GROUND_ITEMS_PER_CHUNK } from '../packages/core/src/protocol/limits';
import type { PeerId, SignedEnvelope } from '../packages/core/src/protocol/types';
import type { ExtendedTransportAdapter } from '../packages/daemon/src/adapters/webrtc';
import { createChunkStore, chunkStatePath } from '../packages/daemon/src/adapters/chunkStore';
import { createFileStorage, createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';
import type { TownClient } from '../src/app/townClient';
import { patchTown, useTownStore } from '../src/state/useTownStore';

const h = vi.hoisted(() => ({
  world: null as null | ReturnType<typeof import('../src/state/yjsWorld').createYjsWorld>,
}));

vi.mock('../src/net/transport', () => ({
  createTransport: () => ({
    start: async () => {}, stop: async () => {}, close: async () => {},
    links: () => [], linkOf: () => undefined, send: () => {},
    broadcast: (payload: unknown) => ({ seq: 1, signature: 'sig', payload }),
    setInterest: () => {}, setPrivateTopic: () => {}, onLinkUp: () => {}, onLinkDown: () => {},
    announceCitizen: () => {}, sendTransform: () => {}, probe: async () => 'hidden', stats: () => ({}),
  }),
}));

vi.mock('../src/state/yjsWorld', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/state/yjsWorld')>();
  return {
    ...actual,
    createYjsWorld: (deps: Parameters<typeof actual.createYjsWorld>[0]) => {
      const world = actual.createYjsWorld(deps);
      h.world = world;
      return world;
    },
  };
});

type Signer = ReturnType<typeof createSigner>;

const tempDirs: string[] = [];
const stops: Array<() => Promise<unknown>> = [];

afterEach(async () => {
  while (stops.length) await stops.pop()!().catch(() => {});
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  patchTown({ artifacts: [], containers: [], groundItems: [], inventory: emptyInventory(), toast: null });
});

const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'tabtown-v401-'));
  tempDirs.push(dir);
  return dir;
};

const signers = (n: number): Signer[] => Array.from({ length: n }, () => createSigner(generateSecretKeyHex()));

const inventoryWith = (...slots: ItemSlot[]): ActorInventory => {
  const inv = emptyInventory();
  slots.forEach((slot, i) => { inv.slots[i] = slot; });
  return inv;
};

const timber = (qty: number): ItemSlot => ({ kind: 'item', itemId: 'timber', qty });

const groundRecord = (id: string, owner: PeerId, x: number, z: number, slot: ItemSlot = timber(1)): GroundItemRecord => ({
  id, chunk: '0_0', pos: { x, y: 0, z }, slot, droppedByPeerId: owner, reason: 'drop', createdAt: Date.now(),
});

/** Records from four other identities that fill the chunk to `count` live ground items. */
const fillerRecords = (authors: Signer[], count = MAX_GROUND_ITEMS_PER_CHUNK) =>
  Array.from({ length: count }, (_, i) => {
    const author = authors[i % authors.length]!;
    return { author, record: groundRecord(`filler_${i}`, author.peerId, -28, -28) };
  });

const crate = (creator: PeerId, x: number, z: number, slots: ItemSlot[]): PhysicalContainer => ({
  id: 'v401_crate', kind: 'crate', chunk: '0_0', pos: { x, y: 0, z }, rotY: 0, creatorPeerId: creator,
  capacity: 10, durability: 1, maxDurability: 60, lockKind: 'unlocked',
  slots: Array.from({ length: 10 }, (_, i) => slots[i] ?? null),
  createdAt: 1_000, lastMutatedAt: 1_000,
});

// ---------- daemon ----------

const bootDaemon = async (inventory: ActorInventory) => {
  const remote = createSigner(generateSecretKeyHex());
  let handler: ((env: SignedEnvelope<unknown>, from: PeerId) => void) | null = null;
  const transport = {
    kind: 'node-datachannel', appId: 'tabtown', roomId: 'v401-drops',
    start: async () => {}, stop: async () => {}, setChunks: () => {}, send: () => {}, broadcast: () => {},
    onMessage: (next: (env: SignedEnvelope<unknown>, from: PeerId) => void) => { handler = next; return () => { handler = null; }; },
    peers: () => [],
    peerMeta: () => ({ chunk: '0_0', interest: ['0_0'], device: 'dev' }),
    sendTransform: () => {},
  } as unknown as ExtendedTransportAdapter;
  const storage = createMemoryStorage();
  await storage.set('state:citizen', { inventory, lastSavedAt: 0 });
  const secretKeyHex = generateSecretKeyHex();
  const daemon = await createDaemonCitizen({
    secretKeyHex, displayName: 'Keeper', chunks: ['0_0'], storage, transport, nativeStepMs: 0, antiEntropyMs: 0,
  });
  await daemon.start();
  stops.push(() => daemon.stop());
  const push = async (items: Array<{ author: Signer; record: GroundItemRecord }>, containers: PhysicalContainer[] = []) => {
    const doc = new Y.Doc();
    doc.transact(() => {
      for (const { author, record } of items) doc.getMap('groundItems').set(record.id, author.sign(record));
      for (const box of containers) doc.getMap('containers').set(box.id, remote.sign(box));
    });
    const env = remote.sign({ type: 'crdt_update', chunk: '0_0', update: bytesToBase64(Y.encodeStateAsUpdate(doc)) });
    handler?.(env as SignedEnvelope<unknown>, remote.peerId);
    await new Promise((resolve) => setTimeout(resolve, 400)); // remote updates reach the view on a coalesced refresh
  };
  const call = (name: string, args: Record<string, unknown> = {}) =>
    daemon.callTool(name, args) as Promise<{ ok: boolean; error?: string; data?: Record<string, unknown> }>;
  const inv = () => daemon.readResource('town://inventory') as ActorInventory;
  const selfAt = () => (daemon.readResource('town://self') as { pos: { x: number; z: number } }).pos;
  return { daemon, push, call, inv, selfAt };
};

describe('#99 daemon ground writes keep items conserved', () => {
  test('drop_item refused by a full chunk leaves the backpack untouched', async () => {
    const d = await bootDaemon(inventoryWith(timber(4)));
    await d.push(fillerRecords(signers(4)));
    const res = await d.call('drop_item', { slotIndex: 0 });
    expect(res).toMatchObject({ ok: false, error: 'write_rejected' });
    expect(countItemInInventory(d.inv(), 'timber')).toBe(4);
  }, 30_000);

  test('partial pickup of another citizen stack moves the remainder exactly once', async () => {
    const d = await bootDaemon(inventoryWith(...Array.from({ length: 7 }, () => timber(16)), timber(14)));
    const [other] = signers(1);
    const at = d.selfAt();
    await d.push([{ author: other!, record: groundRecord('stack', other!.peerId, at.x, at.z, timber(5)) }]);
    const first = await d.call('pickup_item', { groundItemId: 'stack' });
    expect(first).toMatchObject({ ok: true, data: { remainder: 3 } });
    expect((await d.call('pickup_item', { groundItemId: 'stack' })).error).toBe('ground_item_not_found');
  }, 30_000);

  test('partial pickup whose remainder cannot be written changes nothing', async () => {
    const d = await bootDaemon(inventoryWith(...Array.from({ length: 7 }, () => timber(16)), timber(14)));
    const authors = signers(4);
    const at = d.selfAt();
    const [other] = signers(1);
    const target = { author: other!, record: groundRecord('stack', other!.peerId, at.x, at.z, timber(5)) };
    await d.push([target, ...fillerRecords(authors, MAX_GROUND_ITEMS_PER_CHUNK - 1)]);
    const res = await d.call('pickup_item', { groundItemId: 'stack' });
    expect(res).toMatchObject({ ok: false, error: 'write_rejected' });
    expect(countItemInInventory(d.inv(), 'timber')).toBe(126);
  }, 30_000);

  test('breaking a container keeps the slots whose drop was refused', async () => {
    const d = await bootDaemon(emptyInventory());
    const at = d.selfAt();
    await d.push(fillerRecords(signers(4)), [crate(signers(1)[0]!.peerId, at.x, at.z, [timber(3)])]);
    const res = await d.call('damage_prop', { targetKind: 'container', targetId: 'v401_crate' });
    expect(res.ok).toBe(true);
    const taken = await d.call('container_withdraw', { containerId: 'v401_crate', slotIndex: 0 });
    expect(taken.ok).toBe(true);
    expect(countItemInInventory(d.inv(), 'timber')).toBe(3);
  }, 30_000);
});

// ---------- browser ----------

class FakeWorker {
  onmessage: unknown = null;
  onerror: unknown = null;
  terminate() {}
  postMessage() {}
}

const createClient = async () => {
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }), addEventListener: () => {}, removeEventListener: () => {} });
  vi.stubGlobal('navigator', { hardwareConcurrency: 8, language: 'zh-CN', languages: ['zh-CN'] });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  const secretKeyHex = generateSecretKeyHex();
  const signer = createSigner(secretKeyHex);
  const { createTownClient } = await import('../src/app/townClient');
  const client: TownClient = createTownClient(
    { peerId: signer.peerId, secretKeyHex, displayName: '掉落测试员', avatarSeed: 1, persona: '' },
    { nostr: [], torrent: [], mqtt: [], stun: [], turn: [], turnEndpoint: '' } as never,
    {
      mutes: { ids: [], names: {} }, reputation: {}, isSeeding: false,
      delegation: { mode: 'mutual', isPublishing: false, follows: [], credits: [] },
      devices: { isEnabled: false, preferences: {} }, device: 'abcdef', turn: [],
      materials: undefined, claims: undefined, roomId: `v401-${Math.random().toString(36).slice(2, 10)}`,
    } as never,
  );
  stops.push(() => client.close());
  const debug = client.debug();
  const pos = { ...debug.actors.find((a) => a.id === debug.selfId)!.pos };
  return { client, signer, pos };
};

const fillWorld = () => {
  const world = h.world!;
  for (const { author, record } of fillerRecords(signers(4))) {
    expect(world.putGroundItem('0_0', record, author)).toBe(true);
  }
};

describe('#99 browser ground writes keep items conserved', () => {
  test('dropItem refused by a full chunk keeps the backpack and reports the failure', async () => {
    const { client } = await createClient();
    fillWorld();
    patchTown({ inventory: inventoryWith(timber(4)) });
    expect(client.dropItem(0)).toBe('写入失败，操作未生效');
    expect(countItemInInventory(useTownStore.getState().inventory, 'timber')).toBe(4);
  }, 30_000);

  test('partial pickup of another citizen stack replaces the record with the remainder', async () => {
    const { client, pos } = await createClient();
    const [other] = signers(1);
    const record = groundRecord('stack', other!.peerId, pos.x, pos.z, timber(5));
    expect(h.world!.putGroundItem('0_0', record, other!)).toBe(true);
    patchTown({ inventory: inventoryWith(...Array.from({ length: 7 }, () => timber(16)), timber(14)), groundItems: [record] });
    expect(client.pickupGroundItem('stack')).toBeNull();
    const map = h.world!.docOf('0_0')!.getMap<SignedEnvelope<GroundItemRecord>>('groundItems');
    expect(map.has('stack')).toBe(false);
    expect([...map.values()].map((env) => env.payload.slot.kind === 'item' && env.payload.slot.qty)).toEqual([3]);
  }, 30_000);

  test('breaking a container keeps the slots whose drop was refused', async () => {
    const { client, signer, pos } = await createClient();
    fillWorld();
    const box = crate(signer.peerId, pos.x, pos.z, [timber(3)]);
    expect(h.world!.putContainer('0_0', box, signer)).toBe(true);
    patchTown({ containers: [box], stamina: 100 });
    expect(client.damageContainer(box.id)).toBeNull();
    const env = h.world!.docOf('0_0')!.getMap<SignedEnvelope<PhysicalContainer>>('containers').get(box.id)!;
    expect(env.payload.slots[0]).toEqual(timber(3));
    expect(env.payload.durability).toBe(1);
  }, 30_000);
});

// ---------- #100 ----------

const backups = (file: string): string[] => {
  const name = file.slice(dirname(file).length + 1);
  return readdirSync(dirname(file)).filter((f) => f.startsWith(`${name}.corrupt.`) && f.endsWith('.bak'));
};

describe('#100 unreadable persisted files are backed up before anything overwrites them', () => {
  test('a corrupt .ydoc is copied aside and loads as empty', () => {
    const rootDir = tempDir();
    const path = chunkStatePath(rootDir, 'v401', '0_0');
    mkdirSync(dirname(path), { recursive: true });
    const garbage = Buffer.from([255, 255, 255, 255, 1, 2, 3]);
    writeFileSync(path, garbage);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const store = createChunkStore({ rootDir, roomId: 'v401' });
    expect(store.loadSync('0_0')).toBeNull();
    const [backup] = backups(path);
    expect(readFileSync(join(dirname(path), backup!))).toEqual(garbage);
    expect(warn).toHaveBeenCalled();
  });

  test('a missing .ydoc is silent; an unreadable one warns without crashing', () => {
    const rootDir = tempDir();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const store = createChunkStore({ rootDir, roomId: 'v401' });
    expect(store.loadSync('0_0')).toBeNull();
    expect(warn).not.toHaveBeenCalled();
    mkdirSync(chunkStatePath(rootDir, 'v401', '1_0'), { recursive: true });
    expect(store.loadSync('1_0')).toBeNull();
    expect(warn).toHaveBeenCalled();
  });

  test('a corrupt state.json is backed up before the next write replaces it', async () => {
    const dir = tempDir();
    const path = join(dir, 'state.json');
    writeFileSync(path, '{"state:citizen": ', 'utf8');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const storage = createFileStorage(dir);
    expect(await storage.get('state:citizen')).toBeUndefined();
    await storage.set('state:mutes', []);
    const [backup] = backups(path);
    expect(readFileSync(join(dir, backup!), 'utf8')).toBe('{"state:citizen": ');
  });
});

describe('#98 a click claimed by an actor does not fall through to scenery', () => {
  test('scene handlers refuse a claimed click until the next press releases it', async () => {
    const { allowWorldClick, claimWorldClick, releaseWorldClick } = await import('../src/world/clickGuard');
    claimWorldClick();
    expect(allowWorldClick({ delta: 0 })).toBe(false);
    releaseWorldClick();
    expect(allowWorldClick({ delta: 0 })).toBe(true);
  });
});

describe('#98 checkpoint roots ignore untouched virtual seeds', () => {
  test('peers with different seed catalogues agree, but a changed seed still moves the root', async () => {
    const { computeChunkMerkleRoot } = await import('../packages/core/src/protocol/checkpoint');
    const { generateSeedTownArtifacts } = await import('../packages/core/src/protocol/townWorldSeeds');
    const seeds = generateSeedTownArtifacts('0_0');
    const bare = await computeChunkMerkleRoot({ chunkKey: '0_0' });
    expect(await computeChunkMerkleRoot({ chunkKey: '0_0', artifacts: seeds })).toEqual(bare);
    const changed = [{ ...seeds[0]!, stateText: 'repainted', lastMutatedAt: 5_000 }, ...seeds.slice(1)];
    const after = await computeChunkMerkleRoot({ chunkKey: '0_0', artifacts: changed });
    expect(after.itemCount).toBe(1);
    expect(after.merkleRoot).not.toBe(bare.merkleRoot);
  });
});
