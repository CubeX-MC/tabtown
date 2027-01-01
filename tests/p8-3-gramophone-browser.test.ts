import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createSigner, generateSecretKeyHex } from '../packages/core/src/index';
import type { ActorInventory } from '../packages/core/src/protocol/items';
import type { MediaRelicMeta } from '../packages/core/src/protocol/mediaRelic';
import { buildStarterLullabyMidi } from '../packages/core/src/protocol/midiParser';
import type { SemanticArtifact } from '../packages/core/src/protocol/types';
import type { TownClient } from '../src/app/townClient';
import { patchTown, useTownStore } from '../src/state/useTownStore';

const h = vi.hoisted(() => ({
  world: null as null | ReturnType<typeof import('../src/state/yjsWorld').createYjsWorld>,
  media: {
    bytes: new Uint8Array() as Uint8Array<ArrayBufferLike>,
    calls: [] as string[],
    hold: false,
    pending: [] as Array<(bytes: Uint8Array | null) => void>,
  },
  broadcasts: [] as unknown[],
  sends: [] as unknown[][],
  toasts: [] as string[],
  foley: {
    playHarvestPop: vi.fn(),
    playHaulDrop: vi.fn(),
    playHaulRotate: vi.fn(),
    playHaulStrain: vi.fn(),
    playLampClick: vi.fn(),
    playVinylNeedle: vi.fn(),
    playWarmChord: vi.fn(),
    playWaterChime: vi.fn(),
  },
}));

vi.mock('../src/net/transport', () => ({
  createTransport: () => ({
    start: async () => {},
    stop: async () => {},
    close: async () => {},
    links: () => [],
    linkOf: () => undefined,
    send: (...args: unknown[]) => {
      h.sends.push(args);
    },
    broadcast: (payload: unknown) => {
      h.broadcasts.push(payload);
    },
    setInterest: () => {},
    setPrivateTopic: () => {},
    onLinkUp: () => {},
    onLinkDown: () => {},
    announceCitizen: () => {},
    sendTransform: () => {},
    probe: async () => 'hidden',
    stats: () => ({}),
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

vi.mock('../src/state/mediaBlobStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/state/mediaBlobStore')>();
  return {
    ...actual,
    defaultMediaBlobStore: {
      ...actual.defaultMediaBlobStore,
      get: (cid: string) => {
        h.media.calls.push(cid);
        if (h.media.hold) {
          return new Promise<Uint8Array | null>((resolve) => {
            h.media.pending.push(resolve);
          });
        }
        return Promise.resolve(h.media.bytes);
      },
    },
  };
});

vi.mock('../src/audio/foley', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/audio/foley')>();
  return { ...actual, ...h.foley };
});

vi.mock('../src/state/useTownStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/state/useTownStore')>();
  return {
    ...actual,
    showToast: (toast: string) => {
      h.toasts.push(toast);
    },
  };
});

const EMPTY_RELAYS = { nostr: [], torrent: [], mqtt: [], stun: [], turn: [], turnEndpoint: '' };
const FIXTURE_SIGNERS = Array.from({ length: 4 }, () => createSigner(generateSecretKeyHex()));
const FIXED_NOW = Date.now();
const OLD_STAMP = FIXED_NOW - 120_000;
const MIDI_RELIC_KIND = 'midi' as const;

class FakeWorker {
  posted: unknown[] = [];
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: { message: string }) => void) | null = null;
  terminate = vi.fn();
  postMessage(message: unknown) {
    this.posted.push(message);
  }
}

const clients: TownClient[] = [];

const emptyInventory = (): ActorInventory => ({
  capacity: 8,
  heldSlot: 0,
  slots: Array.from({ length: 8 }, () => null),
});

const inventoryWith = (...slots: Array<ActorInventory['slots'][number]>): ActorInventory => {
  const inv = emptyInventory();
  slots.forEach((slot, index) => {
    if (index < inv.capacity) inv.slots[index] = slot;
  });
  return inv;
};

const fullInventory = (): ActorInventory => inventoryWith(
  ...Array.from({ length: 8 }, () => ({ kind: 'item' as const, itemId: 'timber' as const, qty: 16 })),
);

const patchInventory = (inventory: ActorInventory) => patchTown({ inventory });

const selfPos = (client: TownClient): { x: number; y: number; z: number } => {
  const debug = client.debug();
  const self = debug.actors.find((actor) => actor.id === debug.selfId);
  if (!self) throw new Error('self actor missing');
  return { ...self.pos };
};

const makeRelic = (
  authorId: string,
  cid: string,
  id: string,
  title: string,
  x = 0,
  z = 0,
): MediaRelicMeta => ({
  id,
  chunkKey: '0_0',
  x,
  z,
  title,
  kind: MIDI_RELIC_KIND,
  form: 'disc',
  ext: '.mid',
  cid,
  byteLength: h.media.bytes.byteLength,
  authorId: authorId as MediaRelicMeta['authorId'],
  authorName: '测试员',
  createdAt: OLD_STAMP,
  lastTouchedAt: OLD_STAMP,
});

const discSlot = (relic: MediaRelicMeta) => ({
  kind: 'item' as const,
  itemId: 'disc_relic' as const,
  qty: 1,
  label: relic.title.slice(0, 32),
  relic,
});

const makeGramophone = (
  creatorPeerId: string,
  artifactId: string,
  pos: { x: number; y: number; z: number },
  disc: MediaRelicMeta | null,
): SemanticArtifact => ({
  artifactId,
  name: '测试留声机',
  catalogId: 'gramophone',
  arena: 'plaza',
  activityKind: 'music',
  parentKind: 'chunk_ground',
  parentId: '0_0',
  homeChunk: '0_0',
  pos: { ...pos },
  creatorPeerId: creatorPeerId as SemanticArtifact['creatorPeerId'],
  holderPeerId: creatorPeerId as SemanticArtifact['holderPeerId'],
  stateText: 'Gramophone',
  accessRule: 'public',
  portable: false,
  createdAt: OLD_STAMP,
  lastMutatedAt: OLD_STAMP,
  lastWitnessedAt: OLD_STAMP,
  recentWitnesses: [],
  historyTail: [],
  station: {
    kind: 'gramophone',
    gramophone: { disc, playing: false, startedAt: null, durationSec: 0, loop: true },
  },
});

const fixtureArtifact = (artifactId: string, creatorPeerId: string): SemanticArtifact => ({
  artifactId,
  name: artifactId,
  parentKind: 'chunk_ground',
  parentId: '0_0',
  homeChunk: '0_0',
  pos: { x: -28, y: 0, z: -28 },
  creatorPeerId: creatorPeerId as SemanticArtifact['creatorPeerId'],
  holderPeerId: creatorPeerId as SemanticArtifact['holderPeerId'],
  stateText: 'fixture',
  accessRule: 'public',
  portable: false,
  createdAt: OLD_STAMP,
  lastMutatedAt: OLD_STAMP,
  lastWitnessedAt: OLD_STAMP,
  recentWitnesses: [],
  historyTail: [],
});

const waitForArtifact = async (artifactId: string) => {
  await vi.waitFor(() => {
    expect(useTownStore.getState().artifacts.some((a) => a.artifactId === artifactId)).toBe(true);
  }, { timeout: 5_000, interval: 20 });
};

const currentWorld = () => {
  if (!h.world) throw new Error('client world was not captured');
  return h.world;
};

const injectGramophone = async (client: TownClient, signer: ReturnType<typeof createSigner>, artifactId: string, disc: MediaRelicMeta | null) => {
  const world = currentWorld();
  const machine = makeGramophone(signer.peerId, artifactId, selfPos(client), disc);
  expect(world.putArtifact('0_0', machine, signer)).toBe(true);
  await waitForArtifact(artifactId);
  return machine;
};

/** 200 live artifactStates from 4 other identities, all pointing at 50 real live artifacts. */
const seedStateFull = () => {
  const world = currentWorld();
  // Spread the 50 base originals across the four authors so no author exceeds the
  // 32-original per-author cap; all four authors then write one state record per base.
  const bases = Array.from({ length: 50 }, (_, i) => ({
    artifact: fixtureArtifact(`fx_base_${i}`, FIXTURE_SIGNERS[i % FIXTURE_SIGNERS.length]!.peerId),
    signer: FIXTURE_SIGNERS[i % FIXTURE_SIGNERS.length]!,
  }));
  for (const { artifact: base, signer } of bases) {
    expect(world.putArtifact('0_0', base, signer)).toBe(true);
  }
  for (let author = 0; author < FIXTURE_SIGNERS.length; author += 1) {
    const signer = FIXTURE_SIGNERS[author]!;
    bases.forEach(({ artifact: base }, i) => {
      const state = {
        ...base,
        lastMutatedAt: base.lastMutatedAt + 1_000 + author * 100 + i,
        stateText: `fixture-state-${author}-${i}`,
      };
      expect(world.putArtifact('0_0', state, signer)).toBe(true);
    });
  }
};

/** 128 live originals from 4 other identities (32 each). */
const seedArtifactFull = () => {
  const world = currentWorld();
  const doc = world.docOf('0_0');
  if (!doc) throw new Error('chunk 0_0 is not open');
  const map = doc.getMap<unknown>('artifacts');
  let n = 0;
  // Inject directly: the target gramophone is already one live original, so a quota-checked
  // loop would stop at 127 others instead of building the exact 4×32 fixture.
  doc.transact(() => {
    for (const signer of FIXTURE_SIGNERS) {
      for (let i = 0; i < 32; i += 1, n += 1) {
        const artifact = fixtureArtifact(`fx_art_${n}`, signer.peerId);
        map.set(artifact.artifactId, signer.sign({ ...artifact, id: artifact.artifactId }));
      }
    }
  });
};

const holdMedia = () => {
  h.media.hold = true;
  h.media.pending.length = 0;
};

const releaseMedia = () => {
  h.media.hold = false;
  const pending = h.media.pending.splice(0);
  for (const resolve of pending) resolve(h.media.bytes);
};

const sentPayloads = (): unknown[] => [
  ...h.broadcasts,
  ...h.sends.map((args) => args[1]),
];

const eventCount = (type: string): number =>
  sentPayloads().filter((payload) => typeof payload === 'object' && payload !== null && (payload as { type?: unknown }).type === type).length;

const inventoryDiscs = (): MediaRelicMeta[] => {
  const out: MediaRelicMeta[] = [];
  for (const slot of useTownStore.getState().inventory.slots) {
    if (slot?.kind === 'item' && slot.relic) out.push(slot.relic);
  }
  return out;
};

const machineDiscId = (artifactId: string): string | null => {
  const artifact = useTownStore.getState().artifacts.find((a) => a.artifactId === artifactId);
  return artifact?.station?.kind === 'gramophone' ? artifact.station.gramophone.disc?.id ?? null : null;
};

const worldArtifact = (artifactId: string): SemanticArtifact | undefined => {
  const world = currentWorld();
  world.flushView();
  return world.allArtifacts().find((a) => a.artifactId === artifactId);
};

const liveLooseRelics = (relicId: string): SemanticArtifact[] => {
  const world = currentWorld();
  world.flushView();
  return world.allArtifacts().filter((a) => a.relic?.id === relicId && !a.dismantled);
};

const totalRelicCopies = (artifactId: string, relicId: string): number => {
  const machine = worldArtifact(artifactId);
  const machineCount = machine?.station?.kind === 'gramophone' && machine.station.gramophone.disc?.id === relicId ? 1 : 0;
  const backpackCount = useTownStore.getState().inventory.slots
    .filter((slot) => slot?.kind === 'item' && slot.relic?.id === relicId).length;
  return machineCount + backpackCount + liveLooseRelics(relicId).length;
};

const createClient = async (): Promise<{ client: TownClient; signer: ReturnType<typeof createSigner>; secretKeyHex: string }> => {
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('window', {
    matchMedia: () => ({ matches: false }),
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  vi.stubGlobal('navigator', { hardwareConcurrency: 8, language: 'zh-CN', languages: ['zh-CN'] });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  const secretKeyHex = generateSecretKeyHex();
  const signer = createSigner(secretKeyHex);
  const { createTownClient } = await import('../src/app/townClient');
  const client = createTownClient(
    { peerId: signer.peerId, secretKeyHex, displayName: '留声机测试员', avatarSeed: 1, persona: '' },
    EMPTY_RELAYS as never,
    {
      mutes: { ids: [], names: {} },
      reputation: {},
      isSeeding: false,
      delegation: { mode: 'mutual', isPublishing: false, follows: [], credits: [] },
      devices: { isEnabled: false, preferences: {} },
      device: 'abcdef',
      turn: [],
      materials: undefined,
      claims: undefined,
      roomId: `p83-browser-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    } as never,
  );
  clients.push(client);
  return { client, signer, secretKeyHex };
};

beforeEach(() => {
  h.world = null;
  h.media.bytes = buildStarterLullabyMidi();
  h.media.calls.length = 0;
  h.media.hold = false;
  h.media.pending.length = 0;
  h.broadcasts.length = 0;
  h.sends.length = 0;
  h.toasts.length = 0;
  Object.values(h.foley).forEach((fn) => fn.mockClear());
  patchTown({
    artifacts: [],
    containers: [],
    removedArtifactIds: [],
    inventory: emptyInventory(),
    groundItems: [],
    pendingOutputClaims: {},
    soundEvents: [],
    toast: null,
    toastAction: null,
    activeHauls: [],
  });
});

afterEach(async () => {
  while (clients.length) {
    const client = clients.pop()!;
    await client.close();
  }
  vi.unstubAllGlobals();
});

describe('P8.3 #18–#26 browser gramophone conservation and failures', () => {
  test('18. two concurrent inserts into an empty gramophone: exactly one succeeds and one event is broadcast', async () => {
    const { client, signer } = await createClient();
    const machineId = 'gramophone_concurrent';
    await injectGramophone(client, signer, machineId, null);
    const relicA = makeRelic(signer.peerId, 'a'.repeat(64), 'rel_a', 'A 唱片');
    const relicB = makeRelic(signer.peerId, 'b'.repeat(64), 'rel_b', 'B 唱片');
    patchInventory(inventoryWith(discSlot(relicA), discSlot(relicB)));
    holdMedia();
    const p1 = client.gramophoneInsert(machineId, 0);
    const p2 = client.gramophoneInsert(machineId, 1);
    expect(h.media.pending).toHaveLength(2);
    releaseMedia();
    const results = await Promise.all([p1, p2]);

    expect(results.filter((r) => r === null)).toHaveLength(1);
    expect(results.filter((r) => typeof r === 'string' && r.length > 0)).toHaveLength(1);
    expect(machineDiscId(machineId)).not.toBeNull();
    expect(inventoryDiscs()).toHaveLength(1);
    expect(eventCount('gramophone_insert')).toBe(1);
  }, 30_000);

  test('19. changing the source slot while the MIDI read is pending is rejected without touching either disc', async () => {
    const { client, signer } = await createClient();
    const machineId = 'gramophone_slot_changed';
    await injectGramophone(client, signer, machineId, null);
    const relicA = makeRelic(signer.peerId, 'a'.repeat(64), 'rel_a', 'A 唱片');
    const relicB = makeRelic(signer.peerId, 'b'.repeat(64), 'rel_b', 'B 唱片');
    const relicC = makeRelic(signer.peerId, 'c'.repeat(64), 'rel_c', 'C 唱片');
    patchInventory(inventoryWith(discSlot(relicA), discSlot(relicB)));
    holdMedia();
    const pendingInsert = client.gramophoneInsert(machineId, 0);
    expect(h.media.pending).toHaveLength(1);
    // Slot 0 is replaced while the media promise is unresolved.
    patchInventory(inventoryWith(discSlot(relicC), discSlot(relicB)));
    releaseMedia();

    const error = await pendingInsert;
    expect(error).toBe('唱片或留声机已变化，请重试');
    expect(machineDiscId(machineId)).toBeNull();
    expect(inventoryDiscs().map((r) => r.id).sort()).toEqual(['rel_b', 'rel_c']);
  }, 30_000);

  test('20. walking 12m away while the MIDI read is pending returns a distance error and changes nothing', async () => {
    const { client, signer } = await createClient();
    const machineId = 'gramophone_walk_away';
    const startPos = selfPos(client);
    await injectGramophone(client, signer, machineId, null);
    const relicA = makeRelic(signer.peerId, 'a'.repeat(64), 'rel_a', 'A 唱片');
    const relicB = makeRelic(signer.peerId, 'b'.repeat(64), 'rel_b', 'B 唱片');
    patchInventory(inventoryWith(discSlot(relicA), discSlot(relicB)));
    holdMedia();
    const pendingInsert = client.gramophoneInsert(machineId, 0);
    expect(h.media.pending).toHaveLength(1);

    // Walk away in whichever cardinal direction is walkable.
    const candidates = [
      { x: startPos.x + 14, z: startPos.z },
      { x: startPos.x - 14, z: startPos.z },
      { x: startPos.x, z: startPos.z + 14 },
      { x: startPos.x, z: startPos.z - 14 },
    ];
    for (const candidate of candidates) {
      if (Math.hypot(candidate.x, candidate.z) > 30) continue;
      client.moveTo({ x: candidate.x, z: candidate.z });
      for (let i = 0; i < 300; i += 1) {
        client.tick(0.05);
        const now = selfPos(client);
        if (Math.hypot(now.x - startPos.x, now.z - startPos.z) >= 12) break;
      }
      const now = selfPos(client);
      if (Math.hypot(now.x - startPos.x, now.z - startPos.z) >= 12) break;
    }
    const moved = selfPos(client);
    expect(Math.hypot(moved.x - startPos.x, moved.z - startPos.z)).toBeGreaterThanOrEqual(12);

    releaseMedia();
    const error = await pendingInsert;
    expect(error).not.toBeNull();
    expect(error ?? '').toMatch(/走近|米/);
    expect(machineDiscId(machineId)).toBeNull();
    expect(inventoryDiscs().map((r) => r.id).sort()).toEqual(['rel_a', 'rel_b']);
  }, 30_000);

  test('21. swapping from 12m away is rejected before any MIDI read', async () => {
    const { client, signer } = await createClient();
    const startPos = selfPos(client);
    const machineId = 'gramophone_swap_far';
    const oldDisc = makeRelic(signer.peerId, 'd'.repeat(64), 'rel_old', '旧唱片');
    const newDisc = makeRelic(signer.peerId, 'e'.repeat(64), 'rel_new', '新唱片');
    await injectGramophone(client, signer, machineId, oldDisc);
    patchInventory(inventoryWith(discSlot(newDisc)));

    const candidates = [
      { x: startPos.x + 14, z: startPos.z },
      { x: startPos.x - 14, z: startPos.z },
      { x: startPos.x, z: startPos.z + 14 },
      { x: startPos.x, z: startPos.z - 14 },
    ];
    for (const candidate of candidates) {
      if (Math.hypot(candidate.x, candidate.z) > 30) continue;
      client.moveTo({ x: candidate.x, z: candidate.z });
      for (let i = 0; i < 300; i += 1) {
        client.tick(0.05);
        const now = selfPos(client);
        if (Math.hypot(now.x - startPos.x, now.z - startPos.z) >= 12) break;
      }
      const now = selfPos(client);
      if (Math.hypot(now.x - startPos.x, now.z - startPos.z) >= 12) break;
    }
    expect(Math.hypot(selfPos(client).x - startPos.x, selfPos(client).z - startPos.z)).toBeGreaterThanOrEqual(12);
    h.media.calls.length = 0;

    const error = await client.gramophoneSwap(machineId, 0);
    expect(error).not.toBeNull();
    expect(error ?? '').toMatch(/走近|米/);
    expect(h.media.calls.filter((cid) => cid === newDisc.cid)).toHaveLength(0);
    expect(machineDiscId(machineId)).toBe('rel_old');
    expect(inventoryDiscs().map((r) => r.id)).toEqual(['rel_new']);
  }, 30_000);

  test('22. another actor ejecting the old disc during a swap await makes the swap fail without phantom discs', async () => {
    const { client, signer } = await createClient();
    const machineId = 'gramophone_swap_remote_eject';
    const oldDisc = makeRelic(signer.peerId, 'd'.repeat(64), 'rel_old', '旧唱片');
    const newDisc = makeRelic(signer.peerId, 'e'.repeat(64), 'rel_new', '新唱片');
    const machine = await injectGramophone(client, signer, machineId, oldDisc);
    patchInventory(inventoryWith(discSlot(newDisc)));
    holdMedia();
    const pendingSwap = client.gramophoneSwap(machineId, 0);
    expect(h.media.pending).toHaveLength(1);

    // Another identity ejects the disc while our MIDI read is pending.
    const remote = createSigner(generateSecretKeyHex());
    const emptied: SemanticArtifact = {
      ...machine,
      lastMutatedAt: Date.now(),
      station: {
        kind: 'gramophone',
        gramophone: { disc: null, playing: false, startedAt: null, durationSec: 0, loop: true },
      },
    };
    expect(currentWorld().putArtifact('0_0', emptied, remote)).toBe(true);
    await vi.waitFor(() => {
      expect(machineDiscId(machineId)).toBeNull();
    }, { timeout: 5_000, interval: 20 });

    releaseMedia();
    const error = await pendingSwap;
    expect(error).not.toBeNull();
    expect(machineDiscId(machineId)).toBeNull();
    expect(inventoryDiscs().map((r) => r.id)).toEqual(['rel_new']);
    expect(totalRelicCopies(machineId, oldDisc.id)).toBe(0);
  }, 30_000);

  test('23. a normal nearby swap keeps both discs conserved (machine has new, backpack has old)', async () => {
    const { client, signer } = await createClient();
    const machineId = 'gramophone_swap_ok';
    const oldDisc = makeRelic(signer.peerId, 'd'.repeat(64), 'rel_old', '旧唱片');
    const newDisc = makeRelic(signer.peerId, 'e'.repeat(64), 'rel_new', '新唱片');
    await injectGramophone(client, signer, machineId, oldDisc);
    patchInventory(inventoryWith(discSlot(newDisc)));

    const error = await client.gramophoneSwap(machineId, 0);
    expect(error).toBeNull();
    expect(machineDiscId(machineId)).toBe('rel_new');
    expect(inventoryDiscs().map((r) => r.id)).toEqual(['rel_old']);
    expect(totalRelicCopies(machineId, 'rel_old') + totalRelicCopies(machineId, 'rel_new')).toBe(2);
  }, 30_000);

  test('24. eject with world write failure leaves the disc in the machine and the backpack untouched', async () => {
    const { client, signer } = await createClient();
    const machineId = 'gramophone_eject_state_full';
    const oldDisc = makeRelic(signer.peerId, 'd'.repeat(64), 'rel_old', '旧唱片');
    await injectGramophone(client, signer, machineId, oldDisc);
    patchInventory(emptyInventory());
    seedStateFull();
    h.broadcasts.length = 0;
    h.sends.length = 0;

    const error = client.gramophoneEject(machineId);
    expect(error).not.toBeNull();
    const machineAfter = worldArtifact(machineId);
    const discAfter = machineAfter?.station?.kind === 'gramophone'
      ? machineAfter.station.gramophone.disc?.id ?? null
      : null;
    expect(discAfter).toBe('rel_old');
    expect(inventoryDiscs()).toHaveLength(0);
    expect(useTownStore.getState().inventory.slots.every((slot) => slot === null)).toBe(true);
    expect(eventCount('gramophone_eject')).toBe(0);
  }, 30_000);

  test('25a. full backpack + full artifact collection: eject fails, no loose residue, exactly one disc remains', async () => {
    const { client, signer } = await createClient();
    const machineId = 'gramophone_drop_artifact_full';
    const oldDisc = makeRelic(signer.peerId, 'd'.repeat(64), 'rel_old', '旧唱片');
    await injectGramophone(client, signer, machineId, oldDisc);
    patchInventory(fullInventory());
    seedArtifactFull();
    await vi.waitFor(() => {
      expect(useTownStore.getState().artifacts.filter((a) => a.artifactId.startsWith('fx_art_')).length)
        .toBeGreaterThanOrEqual(100);
    }, { timeout: 5_000, interval: 20 });
    expect(useTownStore.getState().artifacts.some((a) => a.artifactId === machineId)).toBe(true);
    h.broadcasts.length = 0;
    h.sends.length = 0;

    const error = client.gramophoneEject(machineId);
    expect(error).not.toBeNull();
    expect(totalRelicCopies(machineId, oldDisc.id)).toBe(1);
    expect(liveLooseRelics(oldDisc.id)).toHaveLength(0);
    expect(machineDiscId(machineId)).toBe('rel_old');
  }, 30_000);

  test('25b. full backpack + full state table: loose drop succeeds but machine write fails, and the drop is withdrawn', async () => {
    const { client, signer } = await createClient();
    const machineId = 'gramophone_drop_state_full';
    const oldDisc = makeRelic(signer.peerId, 'd'.repeat(64), 'rel_old', '旧唱片');
    await injectGramophone(client, signer, machineId, oldDisc);
    patchInventory(fullInventory());
    seedStateFull();
    h.broadcasts.length = 0;
    h.sends.length = 0;

    const error = client.gramophoneEject(machineId);
    expect(error).not.toBeNull();
    expect(totalRelicCopies(machineId, oldDisc.id)).toBe(1);
    expect(liveLooseRelics(oldDisc.id)).toHaveLength(0);
    expect(machineDiscId(machineId)).toBe('rel_old');
    expect(eventCount('gramophone_eject')).toBe(0);
  }, 30_000);

  test('26. world write failure returns an error from lamp/fountain/piano/bake and suppresses every sound and toast', async () => {
    const { client, signer } = await createClient();
    const pos = selfPos(client);
    const createdIds: string[] = [];
    const createNear = (draft: Parameters<TownClient['createArtifact']>[0]) => {
      const before = new Set(useTownStore.getState().artifacts.map((a) => a.artifactId));
      // Portable + mass-less props are non-solid, so creating them beside self does not
      // relocate the test actor through resolveAntiTrapSelf.
      expect(client.createArtifact({ ...draft, portable: true, pos: { x: pos.x + 0.5, y: 0, z: pos.z } })).toBeNull();
      const made = useTownStore.getState().artifacts.find((a) => !before.has(a.artifactId));
      expect(made).toBeDefined();
      createdIds.push(made!.artifactId);
      return made!.artifactId;
    };
    const lampId = createNear({ name: '街灯', catalogId: 'street_lamp', stateText: 'off', accessRule: 'public' });
    const fountainId = createNear({ name: '喷泉', catalogId: 'fountain', stateText: 'still', accessRule: 'public' });
    const pianoId = createNear({ name: '钢琴', catalogId: 'upright_piano', stateText: 'idle', accessRule: 'public' });
    const stoveId = createNear({
      name: '炉灶',
      catalogId: 'cooking_stove',
      stateText: 'idle',
      accessRule: 'public',
      traits: ['cooking_surface', 'heat_source'],
    });
    expect(createdIds).toHaveLength(4);

    const flour = { kind: 'item' as const, itemId: 'flour' as const, qty: 1 };
    patchInventory(inventoryWith(flour));
    seedStateFull();
    h.toasts.length = 0;
    Object.values(h.foley).forEach((fn) => fn.mockClear());
    patchTown({ soundEvents: [] });
    h.broadcasts.length = 0;
    h.sends.length = 0;

    const errors = [
      client.toggleLamp(lampId),
      client.wishAtFountain(fountainId),
      client.playPiano(pianoId, 'C4 E4 G4 C5'),
      client.bakeBread(stoveId),
    ];
    for (const error of errors) {
      expect(typeof error).toBe('string');
      expect(error ?? '').not.toHaveLength(0);
    }
    expect(h.foley.playLampClick).not.toHaveBeenCalled();
    expect(h.foley.playWaterChime).not.toHaveBeenCalled();
    expect(h.toasts).toHaveLength(0);
    expect(useTownStore.getState().soundEvents).toHaveLength(0);
    expect(eventCount('sensory_sound')).toBe(0);
    const inv = useTownStore.getState().inventory;
    expect(inv.slots[0]).toMatchObject({ kind: 'item', itemId: 'flour', qty: 1 });
    expect(signer.peerId.length).toBe(64);
  }, 30_000);
});
