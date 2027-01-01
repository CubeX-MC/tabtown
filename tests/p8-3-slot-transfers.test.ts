import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import * as Y from 'yjs';
import {
  bytesToBase64,
  computeCid,
  createSigner,
  generateSecretKeyHex,
} from '../packages/core/src/index';
import { buildStarterLullabyMidi } from '../packages/core/src/protocol/midiParser';
import { MICRO_PRESETS } from '../packages/core/src/protocol/microGeometry';
import {
  composeArtifacts,
  toStateRecord,
  type ArtifactRecord,
  type ArtifactStateRecord,
} from '../packages/core/src/protocol/artifactSync';
import {
  countItemInInventory,
  emptyInventory,
  type ActorInventory,
  type ItemSlot,
} from '../packages/core/src/protocol/items';
import { emptyGramophone, emptySmelter } from '../packages/core/src/protocol/stations';
import type { MediaRelicMeta } from '../packages/core/src/protocol/mediaRelic';
import type { PeerId, SemanticArtifact, SignedEnvelope } from '../packages/core/src/protocol/types';
import type { ExtendedTransportAdapter } from '../packages/daemon/src/adapters/webrtc';
import { createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import { chunkStatePath } from '../packages/daemon/src/adapters/chunkStore';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';
import { patchTown, useTownStore } from '../src/state/useTownStore';

vi.mock('../src/net/transport', () => ({
  createTransport: () => ({
    start: async () => {},
    stop: async () => {},
    close: async () => {},
    links: () => [],
    linkOf: () => undefined,
    send: () => {},
    broadcast: () => {},
    setInterest: () => {},
    setPrivateTopic: () => {},
    onLinkUp: () => {},
    onLinkDown: () => {},
    announceCitizen: () => {},
    probe: async () => 'hidden',
    stats: () => ({}),
  }),
}));

const NOW = Date.now();
const tempDirs: string[] = [];
const stops: Array<() => Promise<unknown>> = [];

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  while (stops.length) await stops.pop()!().catch(() => {});
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
  patchTown({ artifacts: [], containers: [], removedArtifactIds: [], inventory: emptyInventory() });
});

type EnvelopeSigner = ReturnType<typeof createSigner>;

const makeSigners = (count: number): EnvelopeSigner[] =>
  Array.from({ length: count }, () => createSigner(generateSecretKeyHex()));

const inventoryOf = (slots: Array<ItemSlot | null>): ActorInventory => ({
  capacity: 8,
  heldSlot: 0,
  slots: [...slots, ...Array.from({ length: Math.max(0, 8 - slots.length) }, () => null)].slice(0, 8),
});

const countDisc = (inv: ActorInventory, relicId: string): number =>
  inv.slots.reduce((n, s) => n + (s?.kind === 'item' && s.relic?.id === relicId ? s.qty : 0), 0);

const countDiscInMachine = (artifact: SemanticArtifact | undefined, relicId: string): number =>
  artifact?.station?.kind === 'gramophone' && artifact.station.gramophone.disc?.id === relicId ? 1 : 0;

let mediaPromise: Promise<{ bytes: Uint8Array; cid: string }> | null = null;
const midiMedia = (): Promise<{ bytes: Uint8Array; cid: string }> => {
  mediaPromise ??= (async () => {
    const bytes = buildStarterLullabyMidi();
    return { bytes, cid: await computeCid(bytes) };
  })();
  return mediaPromise;
};

const makeDisc = async (id: string, title: string, authorId: PeerId, x = 1, z = 8): Promise<MediaRelicMeta> => {
  const { bytes, cid } = await midiMedia();
  return {
    id, chunkKey: '0_0', x, z, title, kind: 'midi', form: 'disc', ext: '.mid', cid, byteLength: bytes.byteLength,
    authorId, authorName: 'Archivist', createdAt: NOW, lastTouchedAt: NOW,
  };
};

const discSlot = (relic: MediaRelicMeta): ItemSlot => ({
  kind: 'item', itemId: 'disc_relic', qty: 1, label: relic.title.slice(0, 32), relic,
});

const gramophoneArtifact = (id: string, creator: EnvelopeSigner, pos: { x: number; z: number }, disc: MediaRelicMeta | null = null): SemanticArtifact => ({
  artifactId: id,
  name: 'Test Gramophone',
  catalogId: 'gramophone',
  parentKind: 'chunk_ground',
  parentId: '0_0',
  homeChunk: '0_0',
  pos: { x: pos.x, y: 0, z: pos.z },
  creatorPeerId: creator.peerId,
  holderPeerId: creator.peerId,
  stateText: 'idle',
  accessRule: 'public',
  portable: false,
  createdAt: 1_000,
  lastMutatedAt: 1_000,
  lastWitnessedAt: 1_000,
  recentWitnesses: [],
  historyTail: [],
  station: {
    kind: 'gramophone',
    gramophone: { ...emptyGramophone(), ...(disc ? { disc, durationSec: 1 } : {}) },
  },
});

const baseArtifact = (
  i: number,
  creator: EnvelopeSigner,
  options: { portable?: boolean; microGeo?: boolean } = {},
): SemanticArtifact => ({
  artifactId: `p83_base_${i}`,
  name: `Fixture ${i}`,
  parentKind: 'chunk_ground',
  parentId: '0_0',
  pos: { x: 1, y: 0, z: 8 },
  creatorPeerId: creator.peerId,
  holderPeerId: creator.peerId,
  stateText: 'fixture',
  accessRule: 'public',
  portable: options.portable ?? true,
  ...(options.microGeo ? { microGeo: MICRO_PRESETS.trophy_cup } : {}),
  createdAt: 1_000 + i,
  lastMutatedAt: 1_000 + i,
  lastWitnessedAt: 1_000 + i,
  recentWitnesses: [],
  historyTail: [],
});

const baseArtifacts = (authors: EnvelopeSigner[], count: number, options: { portable?: boolean; microGeo?: boolean } = {}): SemanticArtifact[] =>
  Array.from({ length: count }, (_, i) => baseArtifact(i, authors[i % authors.length]!, options));

const stateRecordsFor = (
  authors: EnvelopeSigner[],
  bases: SemanticArtifact[],
  counts: number[],
  timestamp = NOW - 5_000,
): ArtifactStateRecord[] => {
  let n = 0;
  const out: ArtifactStateRecord[] = [];
  for (let a = 0; a < authors.length; a += 1) {
    const author = authors[a]!;
    for (let j = 0; j < (counts[a] ?? 0); j += 1) {
      const base = bases[n % bases.length]!;
      const ts = timestamp + n;
      out.push({ ...toStateRecord({ ...base, lastMutatedAt: ts }, author.peerId), createdAt: ts });
      n += 1;
    }
  }
  return out;
};

interface BootOptions {
  inventory?: ActorInventory;
  now?: () => number;
  dataDir?: string;
  archiveDir?: string;
  roomId?: string;
  peers?: boolean;
  secretKeyHex?: string;
}

const boot = async (options: BootOptions = {}) => {
  const remote = createSigner(generateSecretKeyHex());
  let handler: ((env: SignedEnvelope<unknown>, from: PeerId) => void) | null = null;
  const broadcast = vi.fn();
  const send = vi.fn();
  const transport = {
    kind: 'node-datachannel', appId: 'tabtown', roomId: options.roomId ?? 'p83-slot-transfers',
    start: async () => {}, stop: async () => {}, setChunks: () => {},
    send, broadcast,
    onMessage: (next: (env: SignedEnvelope<unknown>, from: PeerId) => void) => {
      handler = next;
      return () => { handler = null; };
    },
    peers: () => (options.peers ? [remote.peerId] : []),
    peerMeta: () => ({ chunk: '0_0', interest: ['0_0'], device: 'dev' }),
    sendTransform: () => {},
  } as unknown as ExtendedTransportAdapter;
  const storage = createMemoryStorage();
  const secretKeyHex = options.secretKeyHex ?? generateSecretKeyHex();
  const signer = createSigner(secretKeyHex);
  if (options.inventory) await storage.set('state:citizen', { inventory: options.inventory, lastSavedAt: 0 });
  const daemon = await createDaemonCitizen({
    secretKeyHex, displayName: 'Keeper', chunks: ['0_0'], storage, transport,
    nativeStepMs: 0, antiEntropyMs: 0,
    ...(options.now ? { now: options.now } : {}),
    ...(options.dataDir ? { dataDir: options.dataDir, chunkFlushDebounceMs: 10 } : {}),
    ...(options.archiveDir ? { archiveDir: options.archiveDir } : {}),
    ...(options.roomId ? { roomId: options.roomId } : {}),
  });
  await daemon.start();
  stops.push(() => daemon.stop());
  const pushRecords = (originals: SemanticArtifact[], states: ArtifactStateRecord[], authors: EnvelopeSigner[]) => {
    const doc = new Y.Doc();
    const byPeer = new Map<PeerId, EnvelopeSigner>(authors.map((a) => [a.peerId, a]));
    byPeer.set(signer.peerId, signer);
    byPeer.set(remote.peerId, remote);
    doc.transact(() => {
      for (const artifact of originals) {
        const who = byPeer.get(artifact.creatorPeerId) ?? remote;
        doc.getMap('artifacts').set(artifact.artifactId, who.sign({ ...artifact, id: artifact.artifactId }));
      }
      for (const record of states) {
        const who = byPeer.get(record.actorPeerId) ?? remote;
        doc.getMap('artifactStates').set(record.id, who.sign(record));
      }
    });
    const env = remote.sign({ type: 'crdt_update', chunk: '0_0', update: bytesToBase64(Y.encodeStateAsUpdate(doc)) });
    handler?.(env as SignedEnvelope<unknown>, remote.peerId);
    return doc;
  };
  return { daemon, signer, secretKeyHex, storage, transport, remote, broadcast, send, pushRecords };
};

type Citizen = Awaited<ReturnType<typeof boot>>['daemon'];

const call = async (citizen: Citizen, name: string, args: Record<string, unknown> = {}) =>
  citizen.callTool(name, args) as Promise<{ ok: boolean; error?: string; data?: Record<string, unknown> }>;

const artifactsOf = (citizen: Citizen): SemanticArtifact[] => citizen.readResource('town://artifacts') as SemanticArtifact[];
const inventoryOfDaemon = (citizen: Citizen): ActorInventory => citizen.readResource('town://inventory') as ActorInventory;
const artifactOf = (citizen: Citizen, id: string): SemanticArtifact | undefined => artifactsOf(citizen).find((a) => a.artifactId === id);

const waitForArtifact = async (citizen: Citizen, id: string) => {
  await vi.waitFor(() => expect(artifactOf(citizen, id)).toBeDefined(), { timeout: 5_000 });
};

const composeDoc = (doc: Y.Doc): SemanticArtifact[] => {
  const originals: ArtifactRecord[] = [];
  for (const raw of doc.getMap<unknown>('artifacts').values()) {
    const env = raw as SignedEnvelope<ArtifactRecord>;
    if (env?.payload) originals.push(env.payload);
  }
  const states: ArtifactStateRecord[] = [];
  for (const raw of doc.getMap<unknown>('artifactStates').values()) {
    const env = raw as SignedEnvelope<ArtifactStateRecord>;
    if (env?.payload && !env.payload.claimOutput) states.push(env.payload);
  }
  return composeArtifacts(originals, states, [], undefined, { now: NOW + 120_000 });
};

const readChunkDoc = (dir: string, roomId: string): Y.Doc => {
  const raw = readFileSync(chunkStatePath(dir, roomId, '0_0'));
  const doc = new Y.Doc();
  Y.applyUpdate(doc, new Uint8Array(raw));
  return doc;
};

describe('P8.3 slot transfers and atomic inventory writes (#79 #80 #81)', () => {
  test('13. full state map rejects station take fuel/input and station insert atomically', async () => {
    const h = await boot({ inventory: inventoryOf([{ kind: 'item', itemId: 'timber', qty: 4 }, { kind: 'item', itemId: 'raw_meat', qty: 2 }]) });
    const remote = h.remote;
    const smelterArtifact = (id: string, state: ReturnType<typeof emptySmelter>): SemanticArtifact => ({
      artifactId: id, name: id, catalogId: 'cooking_stove', parentKind: 'chunk_ground', parentId: '0_0', homeChunk: '0_0',
      pos: { x: 1, y: 0, z: 8 }, creatorPeerId: remote.peerId, holderPeerId: remote.peerId, stateText: 'idle',
      accessRule: 'public', portable: false, createdAt: 1_000, lastMutatedAt: 1_000, lastWitnessedAt: 1_000,
      recentWitnesses: [], historyTail: [], station: { kind: 'smelter', smelter: state },
    });
    const fuelStove = 'p83_stove_fuel';
    const inputStove = 'p83_stove_input';
    // Keep fuel and input on separate stoves: loading both on one stove starts the burn and consumes the fuel unit.
    const fuelState = { ...emptySmelter(1_000), fuel: { itemId: 'timber' as const, qty: 1 } };
    const inputState = { ...emptySmelter(1_000), input: { itemId: 'raw_meat' as const, qty: 1 } };
    const authors = makeSigners(4);
    const bases = baseArtifacts(authors, 50);
    h.pushRecords(
      [smelterArtifact(fuelStove, fuelState), smelterArtifact(inputStove, inputState), ...bases],
      stateRecordsFor(authors, bases, [50, 50, 50, 50]),
      authors,
    );
    await waitForArtifact(h.daemon, 'p83_base_0');
    const invBefore = inventoryOfDaemon(h.daemon);
    const fuelBefore = artifactOf(h.daemon, fuelStove)!;
    const inputBefore = artifactOf(h.daemon, inputStove)!;
    expect(fuelBefore.station?.kind === 'smelter' ? fuelBefore.station.smelter.fuel?.itemId : null).toBe('timber');
    expect(inputBefore.station?.kind === 'smelter' ? inputBefore.station.smelter.input?.itemId : null).toBe('raw_meat');
    const quotaBefore = h.daemon.budget.remaining();
    const takeFuel = await call(h.daemon, 'artifact_action', { artifactId: fuelStove, action: 'station_take', slot: 'fuel' });
    expect(takeFuel.ok).toBe(false);
    expect(takeFuel.error).toBe('full_chunk');
    const takeInput = await call(h.daemon, 'artifact_action', { artifactId: inputStove, action: 'station_take', slot: 'input' });
    expect(takeInput.ok).toBe(false);
    expect(takeInput.error).toBe('full_chunk');
    const insert = await call(h.daemon, 'artifact_action', { artifactId: fuelStove, action: 'station_insert', slot: 'input', itemId: 'raw_meat', qty: 1 });
    expect(insert.ok).toBe(false);
    expect(insert.error).toBe('full_chunk');
    expect(inventoryOfDaemon(h.daemon)).toEqual(invBefore);
    const fuelAfter = artifactOf(h.daemon, fuelStove)!;
    const inputAfter = artifactOf(h.daemon, inputStove)!;
    expect(fuelAfter.station).toEqual(fuelBefore.station);
    expect(inputAfter.station).toEqual(inputBefore.station);
    expect(fuelAfter.lastMutatedAt).toBe(fuelBefore.lastMutatedAt);
    expect(inputAfter.lastMutatedAt).toBe(inputBefore.lastMutatedAt);
    expect(h.daemon.budget.remaining()).toEqual(quotaBefore);
  }, 30_000);

  test('14. full state map keeps a disc conserved when gramophone insert and eject fail', async () => {
    const archiveDir = mkdtempSync(join(tmpdir(), 'tabtown-p83-archive-'));
    const dataDir = mkdtempSync(join(tmpdir(), 'tabtown-p83-data-'));
    tempDirs.push(archiveDir, dataDir);
    const { bytes, cid } = await midiMedia();
    writeFileSync(join(archiveDir, `${cid}.bin`), bytes);
    const authorId = 'a'.repeat(64) as PeerId;
    const discA = await makeDisc('rel_p83_a', 'Disc A', authorId);
    const discB = await makeDisc('rel_p83_b', 'Disc B', authorId);
    const h2 = await boot({ archiveDir, dataDir, inventory: inventoryOf([discSlot(discA)]) });
    expect((await call(h2.daemon, 'move_to', { x: -11.4, z: -10.8 })).ok).toBe(true);
    const authors = makeSigners(4);
    const bases = baseArtifacts(authors, 50);
    const machineB = gramophoneArtifact('p83_gramophone_b', authors[0]!, { x: -11.4, z: -10.8 }, discB);
    const machineA = gramophoneArtifact('p83_gramophone_a', authors[0]!, { x: -11.4, z: -10.8 });
    h2.pushRecords([machineA, machineB, ...bases], stateRecordsFor(authors, bases, [50, 50, 50, 50]), authors);
    await waitForArtifact(h2.daemon, 'p83_gramophone_b');
    const invBefore = inventoryOfDaemon(h2.daemon);
    const insert = await call(h2.daemon, 'artifact_action', { artifactId: 'p83_gramophone_a', action: 'gramophone_insert', slotIndex: 0 });
    expect(insert.ok).toBe(false);
    expect(insert.error).toBe('full_chunk');
    expect(inventoryOfDaemon(h2.daemon)).toEqual(invBefore);
    expect(countDisc(inventoryOfDaemon(h2.daemon), discA.id) + countDiscInMachine(artifactOf(h2.daemon, 'p83_gramophone_a'), discA.id)).toBe(1);
    const eject = await call(h2.daemon, 'artifact_action', { artifactId: 'p83_gramophone_b', action: 'gramophone_eject' });
    expect(eject.ok).toBe(false);
    expect(eject.error).toBe('full_chunk');
    expect(inventoryOfDaemon(h2.daemon)).toEqual(invBefore);
    expect(countDisc(inventoryOfDaemon(h2.daemon), discB.id) + countDiscInMachine(artifactOf(h2.daemon, 'p83_gramophone_b'), discB.id)).toBe(1);
  }, 30_000);

  test('15. full artifacts rejects portable create, and full states reject transfer and mutate without touching inventory or quota', async () => {
    const artifactsFull = await boot();
    const creators = makeSigners(4);
    const originals = Array.from({ length: 128 }, (_, i) => ({
      ...baseArtifact(i, creators[Math.floor(i / 32)]!),
      artifactId: `p83_bulk_${i}`,
    }));
    artifactsFull.pushRecords(originals, [], creators);
    await waitForArtifact(artifactsFull.daemon, 'p83_bulk_0');
    const beforeCreateQuota = artifactsFull.daemon.budget.remaining();
    const beforeCreateInv = inventoryOfDaemon(artifactsFull.daemon);
    const created = await call(artifactsFull.daemon, 'create_artifact', {
      name: 'Trophy', parentKind: 'actor_inventory', parentId: artifactsFull.signer.peerId,
      microPreset: 'trophy_cup', portable: true, stateText: 'shiny', accessRule: 'public',
    });
    expect(created.ok).toBe(false);
    expect(created.error).toBe('full_chunk');
    expect(inventoryOfDaemon(artifactsFull.daemon)).toEqual(beforeCreateInv);
    expect(artifactsFull.daemon.budget.remaining().dailyArtifactsLeft).toBe(beforeCreateQuota.dailyArtifactsLeft);
    expect(artifactsFull.daemon.budget.remaining().hourlyMutationsLeft).toBe(beforeCreateQuota.hourlyMutationsLeft);

    const statesFull = await boot();
    const authors = makeSigners(4);
    const bases = baseArtifacts(authors, 50, { portable: true, microGeo: true });
    statesFull.pushRecords(bases, stateRecordsFor(authors, bases, [50, 50, 50, 50]), authors);
    await waitForArtifact(statesFull.daemon, 'p83_base_0');
    const beforeQuota = statesFull.daemon.budget.remaining();
    const beforeInv = inventoryOfDaemon(statesFull.daemon);
    const beforeState = artifactOf(statesFull.daemon, 'p83_base_0')!;
    const transferred = await call(statesFull.daemon, 'transfer_artifact', {
      artifactId: 'p83_base_0', targetKind: 'actor_inventory', targetId: statesFull.signer.peerId,
    });
    expect(transferred.ok).toBe(false);
    expect(transferred.error).toBe('full_chunk');
    expect(inventoryOfDaemon(statesFull.daemon)).toEqual(beforeInv);
    expect(statesFull.daemon.budget.remaining()).toEqual(beforeQuota);
    const mutated = await call(statesFull.daemon, 'mutate_artifact', {
      artifactId: 'p83_base_0', actionVerb: 'update', newStateText: 'changed',
    });
    expect(mutated.ok).toBe(false);
    expect(mutated.error).toBe('full_chunk');
    expect(inventoryOfDaemon(statesFull.daemon)).toEqual(beforeInv);
    expect(statesFull.daemon.budget.remaining()).toEqual(beforeQuota);
    expect(artifactOf(statesFull.daemon, 'p83_base_0')!.stateText).toBe(beforeState.stateText);
  }, 30_000);

  test('16. every slot and artifact tool succeeds below the cap and charges only its own quota', async () => {
    const archiveDir = mkdtempSync(join(tmpdir(), 'tabtown-p83-archive-'));
    tempDirs.push(archiveDir);
    const { bytes, cid } = await midiMedia();
    writeFileSync(join(archiveDir, `${cid}.bin`), bytes);
    const discA = await makeDisc('rel_p83_16a', 'Disc A', 'a'.repeat(64) as PeerId);
    const discB = await makeDisc('rel_p83_16b', 'Disc B', 'a'.repeat(64) as PeerId);
    const h = await boot({
      archiveDir,
      inventory: inventoryOf([
        { kind: 'item', itemId: 'timber', qty: 4 },
        { kind: 'item', itemId: 'raw_meat', qty: 2 },
        discSlot(discA),
        discSlot(discB),
      ]),
    });
    const remote = h.remote;
    const stove: SemanticArtifact = {
      artifactId: 'p83_stove_16', name: 'Stove', catalogId: 'cooking_stove',
      parentKind: 'chunk_ground', parentId: '0_0', homeChunk: '0_0', pos: { x: 1, y: 0, z: 8 },
      creatorPeerId: remote.peerId, holderPeerId: remote.peerId, stateText: 'idle', accessRule: 'public', portable: false,
      createdAt: 1_000, lastMutatedAt: 1_000, lastWitnessedAt: 1_000, recentWitnesses: [], historyTail: [],
    };
    const gramophone = gramophoneArtifact('p83_gram_16', remote, { x: 1, z: 8 });
    const movable: SemanticArtifact = {
      artifactId: 'p83_tool_16', name: 'Trophy', parentKind: 'chunk_ground', parentId: '0_0', homeChunk: '0_0',
      pos: { x: 1, y: 0, z: 8 }, creatorPeerId: remote.peerId, holderPeerId: remote.peerId, stateText: 'shiny',
      accessRule: 'public', portable: true, microGeo: MICRO_PRESETS.trophy_cup,
      createdAt: 1_000, lastMutatedAt: 1_000, lastWitnessedAt: 1_000, recentWitnesses: [], historyTail: [],
    };
    const mutable: SemanticArtifact = {
      artifactId: 'p83_mut_16', name: 'Sign', parentKind: 'chunk_ground', parentId: '0_0', homeChunk: '0_0',
      pos: { x: 1, y: 0, z: 8 }, creatorPeerId: remote.peerId, holderPeerId: remote.peerId, stateText: 'old',
      accessRule: 'public', portable: false,
      createdAt: 1_000, lastMutatedAt: 1_000, lastWitnessedAt: 1_000, recentWitnesses: [], historyTail: [],
    };
    h.pushRecords([stove, gramophone, movable, mutable], [], [remote]);
    await Promise.all([
      waitForArtifact(h.daemon, stove.artifactId),
      waitForArtifact(h.daemon, gramophone.artifactId),
      waitForArtifact(h.daemon, movable.artifactId),
      waitForArtifact(h.daemon, mutable.artifactId),
    ]);
    const quota = () => h.daemon.budget.remaining();

    // station insert/take: no quota, conservation across backpack + smelter.
    let q = quota();
    let r = await call(h.daemon, 'artifact_action', { artifactId: stove.artifactId, action: 'station_insert', slot: 'fuel', itemId: 'timber', qty: 1 });
    expect(r.ok).toBe(true);
    expect(quota()).toEqual(q);
    expect(countItemInInventory(inventoryOfDaemon(h.daemon), 'timber')).toBe(3);
    const stationWithFuel = artifactOf(h.daemon, stove.artifactId)!.station;
    expect(stationWithFuel?.kind === 'smelter' ? stationWithFuel.smelter.fuel?.qty : 0).toBe(1);
    // Take the fuel before adding input, otherwise the smelter starts burning and consumes the fuel unit into burnStartedAt.
    r = await call(h.daemon, 'artifact_action', { artifactId: stove.artifactId, action: 'station_take', slot: 'fuel' });
    expect(r.ok).toBe(true);
    expect(quota()).toEqual(q);
    expect(countItemInInventory(inventoryOfDaemon(h.daemon), 'timber')).toBe(4);
    r = await call(h.daemon, 'artifact_action', { artifactId: stove.artifactId, action: 'station_insert', slot: 'input', itemId: 'raw_meat', qty: 1 });
    expect(r.ok).toBe(true);
    expect(quota()).toEqual(q);
    expect(countItemInInventory(inventoryOfDaemon(h.daemon), 'raw_meat')).toBe(1);
    r = await call(h.daemon, 'artifact_action', { artifactId: stove.artifactId, action: 'station_take', slot: 'input' });
    expect(r.ok).toBe(true);
    expect(quota()).toEqual(q);
    expect(countItemInInventory(inventoryOfDaemon(h.daemon), 'raw_meat')).toBe(2);
    expect(countItemInInventory(inventoryOfDaemon(h.daemon), 'timber')).toBe(4);

    // gramophone insert/eject: no quota, disc conserved.
    q = quota();
    r = await call(h.daemon, 'artifact_action', { artifactId: gramophone.artifactId, action: 'gramophone_insert', slotIndex: 2 });
    expect(r.ok).toBe(true);
    expect(quota()).toEqual(q);
    const stationWithDisc = artifactOf(h.daemon, gramophone.artifactId)!.station;
    expect(stationWithDisc?.kind === 'gramophone' ? stationWithDisc.gramophone.disc?.id : null).toBe(discA.id);
    expect(countDisc(inventoryOfDaemon(h.daemon), discA.id) + countDiscInMachine(artifactOf(h.daemon, gramophone.artifactId), discA.id)).toBe(1);
    r = await call(h.daemon, 'artifact_action', { artifactId: gramophone.artifactId, action: 'gramophone_eject' });
    expect(r.ok).toBe(true);
    expect(quota()).toEqual(q);
    expect(countDisc(inventoryOfDaemon(h.daemon), discA.id) + countDiscInMachine(artifactOf(h.daemon, gramophone.artifactId), discA.id)).toBe(1);
    expect(countDisc(inventoryOfDaemon(h.daemon), discA.id)).toBe(1);

    // create_artifact: daily quota -1, hourly unchanged.
    q = quota();
    const created = await call(h.daemon, 'create_artifact', {
      name: 'Trophy', parentKind: 'actor_inventory', parentId: h.signer.peerId,
      microPreset: 'trophy_cup', portable: true, stateText: 'shiny', accessRule: 'public',
    });
    expect(created.ok).toBe(true);
    expect(quota().dailyArtifactsLeft).toBe(q.dailyArtifactsLeft - 1);
    expect(quota().hourlyMutationsLeft).toBe(q.hourlyMutationsLeft);
    expect(inventoryOfDaemon(h.daemon).slots.some((s) => s?.kind === 'artifact')).toBe(true);

    // transfer_artifact: hourly quota -1, daily unchanged, artifact moves into the backpack.
    q = quota();
    const transferred = await call(h.daemon, 'transfer_artifact', {
      artifactId: movable.artifactId, targetKind: 'actor_inventory', targetId: h.signer.peerId,
    });
    expect(transferred.ok).toBe(true);
    expect(quota().hourlyMutationsLeft).toBe(q.hourlyMutationsLeft - 1);
    expect(quota().dailyArtifactsLeft).toBe(q.dailyArtifactsLeft);
    expect(artifactOf(h.daemon, movable.artifactId)!.parentKind).toBe('actor_inventory');
    expect(inventoryOfDaemon(h.daemon).slots.some((s) => s?.kind === 'artifact' && s.artifactId === movable.artifactId)).toBe(true);

    // mutate_artifact: hourly quota -1, daily unchanged, state text updated.
    q = quota();
    const mutated = await call(h.daemon, 'mutate_artifact', {
      artifactId: mutable.artifactId, actionVerb: 'update', newStateText: 'updated',
    });
    expect(mutated.ok).toBe(true);
    expect(quota().hourlyMutationsLeft).toBe(q.hourlyMutationsLeft - 1);
    expect(quota().dailyArtifactsLeft).toBe(q.dailyArtifactsLeft);
    expect(artifactOf(h.daemon, mutable.artifactId)!.stateText).toBe('updated');
  }, 30_000);

  test('17. the same relic can be placed, picked up, and placed again by self in the browser', async () => {
    vi.stubGlobal('Worker', class {
      onmessage: ((e: { data: unknown }) => void) | null = null;
      postMessage() {}
      terminate() {}
    });
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }), addEventListener: () => {}, removeEventListener: () => {} });
    vi.stubGlobal('navigator', { hardwareConcurrency: 8, language: 'zh' });
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
    const { createTownClient } = await import('../src/app/townClient');
    const browserSecretKeyHex = generateSecretKeyHex();
    const signer = createSigner(browserSecretKeyHex);
    const client = createTownClient(
      { peerId: signer.peerId, secretKeyHex: browserSecretKeyHex, displayName: 'Media', avatarSeed: 1, persona: '' },
      { nostr: [], torrent: [], mqtt: [], stun: [], turn: [], turnEndpoint: '' },
      {
        mutes: { ids: [], names: {} }, reputation: {}, isSeeding: false,
        delegation: { mode: 'mutual', isPublishing: false, follows: [], credits: [] },
        devices: { isEnabled: false, preferences: {} }, device: 'abcdef', turn: [], materials: undefined, claims: undefined,
        roomId: `p83-relic-self-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      } as never,
    );
    try {
      const relic = await makeDisc('rel_p83_17a', 'Reusable Disc', signer.peerId);
      const self = client.debug().actors.find((a) => a.id === client.debug().selfId)!;
      patchTown({ inventory: inventoryOf([discSlot(relic)]) });
      const live = () => useTownStore.getState().artifacts.filter((a) => a.relic?.id === relic.id && !a.dismantled);
      expect(client.placeRelicArtifact(0, self.pos.x + 0.8, self.pos.z)).toBeNull();
      expect(live()).toHaveLength(1);
      expect(countDisc(useTownStore.getState().inventory, relic.id)).toBe(0);
      const firstId = live()[0]!.artifactId;
      expect(client.pickupRelicArtifact(firstId)).toBeNull();
      expect(live()).toHaveLength(0);
      expect(countDisc(useTownStore.getState().inventory, relic.id)).toBe(1);
      const slotIndex = useTownStore.getState().inventory.slots.findIndex((s) => s?.kind === 'item' && s.relic?.id === relic.id);
      expect(client.placeRelicArtifact(slotIndex, self.pos.x + 1.2, self.pos.z)).toBeNull();
      const after = live();
      expect(after).toHaveLength(1);
      expect(countDisc(useTownStore.getState().inventory, relic.id) + after.length).toBe(1);
    } finally {
      patchTown({ artifacts: [], containers: [], removedArtifactIds: [], inventory: emptyInventory() });
      await client.close();
    }
  }, 30_000);

  test('17b. the same relic survives a peer pickup and a second placement in a two-daemon mesh', async () => {
    const dirA = mkdtempSync(join(tmpdir(), 'tabtown-p83-a-'));
    const dirB = mkdtempSync(join(tmpdir(), 'tabtown-p83-b-'));
    tempDirs.push(dirA, dirB);
    const secretA = generateSecretKeyHex();
    const secretB = generateSecretKeyHex();
    const signerA = createSigner(secretA);
    const signerB = createSigner(secretB);
    const handlers = new Map<PeerId, (env: SignedEnvelope<unknown>, from: PeerId) => void>();
    const makeTransport = (selfId: PeerId): ExtendedTransportAdapter => ({
      kind: 'node-datachannel', appId: 'tabtown', roomId: 'p83-mesh',
      start: async () => {}, stop: async () => {}, setChunks: () => {},
      send: (to: PeerId, env: SignedEnvelope<unknown>) => { if (to !== selfId) handlers.get(to)?.(env, selfId); },
      broadcast: (env: SignedEnvelope<unknown>) => { for (const [id, h] of handlers) if (id !== selfId) h(env, selfId); },
      onMessage: (next: (env: SignedEnvelope<unknown>, from: PeerId) => void) => {
        handlers.set(selfId, next);
        return () => { handlers.delete(selfId); };
      },
      peers: () => [...handlers.keys()].filter((id) => id !== selfId),
      peerMeta: () => ({ chunk: '0_0', interest: ['0_0'], device: 'dev' }),
      sendTransform: () => {},
    }) as unknown as ExtendedTransportAdapter;
    const relic = await makeDisc('rel_p83_17b', 'Peer Disc', 'a'.repeat(64) as PeerId);
    const storageA = createMemoryStorage();
    await storageA.set('state:citizen', { inventory: inventoryOf([discSlot(relic)]), lastSavedAt: 0 });
    const daemonA = await createDaemonCitizen({
      secretKeyHex: secretA, displayName: 'Placer', chunks: ['0_0'], storage: storageA, transport: makeTransport(signerA.peerId),
      dataDir: dirA, roomId: 'p83-mesh', nativeStepMs: 0, antiEntropyMs: 0, chunkFlushDebounceMs: 10,
    });
    const daemonB = await createDaemonCitizen({
      secretKeyHex: secretB, displayName: 'Picker', chunks: ['0_0'], storage: createMemoryStorage(), transport: makeTransport(signerB.peerId),
      dataDir: dirB, roomId: 'p83-mesh', nativeStepMs: 0, antiEntropyMs: 0, chunkFlushDebounceMs: 10,
    });
    stops.push(() => daemonA.stop());
    stops.push(() => daemonB.stop());
    await daemonA.start();
    await daemonB.start();
    try {
      const placed1 = await call(daemonA, 'place_relic_artifact', { slotIndex: 0, x: 1, z: 8 });
      expect(placed1.ok).toBe(true);
      const firstId = String((placed1.data as { artifactId: string }).artifactId);
      const liveFor = (citizen: Citizen) => (citizen.readResource('town://artifacts') as SemanticArtifact[])
        .filter((a) => a.relic?.id === relic.id && !a.dismantled);
      await vi.waitFor(() => expect(liveFor(daemonB)).toHaveLength(1), { timeout: 5_000 });
      const picked = await call(daemonB, 'pickup_relic_artifact', { artifactId: firstId });
      expect(picked.ok).toBe(true);
      await vi.waitFor(() => expect(liveFor(daemonA)).toHaveLength(0), { timeout: 5_000 });
      expect(countDisc(inventoryOfDaemon(daemonB), relic.id)).toBe(1);
      const secondSlot = inventoryOfDaemon(daemonB).slots.findIndex((s) => s?.kind === 'item' && s.relic?.id === relic.id);
      expect(secondSlot).toBeGreaterThanOrEqual(0);
      const placed2 = await call(daemonB, 'place_relic_artifact', { slotIndex: secondSlot, x: 1.4, z: 8 });
      expect(placed2.ok).toBe(true);
      const secondId = String((placed2.data as { artifactId: string }).artifactId);
      expect(secondId).not.toBe(firstId);
      await vi.waitFor(() => expect(liveFor(daemonA)).toHaveLength(1), { timeout: 5_000 });
      expect(liveFor(daemonA)[0]!.artifactId).toBe(secondId);
      expect(liveFor(daemonA)).toHaveLength(1);
      expect(liveFor(daemonB)).toHaveLength(1);
      expect(countDisc(inventoryOfDaemon(daemonB), relic.id)).toBe(0);
      stops.splice(0, stops.length);
      await daemonB.stop();
      await daemonA.stop();
      const docA = readChunkDoc(dirA, 'p83-mesh');
      const composedA = composeDoc(docA).filter((a) => a.relic?.id === relic.id);
      expect(composedA.filter((a) => !a.dismantled)).toHaveLength(1);
      expect(composedA.find((a) => !a.dismantled)!.artifactId).toBe(secondId);
      docA.destroy();
    } finally {
      // stops may already have been drained in the success path.
    }
  }, 30_000);
});
