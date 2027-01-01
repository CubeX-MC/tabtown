import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import * as Y from 'yjs';
import { createSigner, generateSecretKeyHex } from '../packages/core/src/index';
import { applyArtifactDamage } from '../packages/core/src/protocol/physics';
import { generateSeedSmallvilleArtifacts } from '../packages/core/src/protocol/smallvilleCatalog';
import { isSemanticArtifact } from '../packages/core/src/protocol/validator';
import { canonicalBuildingKind, generateSeedTownArtifacts } from '../packages/core/src/protocol/townWorldSeeds';
import * as townSeeds from '../packages/core/src/protocol/townWorldSeeds';
import {
  artifactStateId,
  composeArtifacts,
  toStateRecord,
  type ArtifactStateRecord,
} from '../packages/core/src/protocol/artifactSync';
import type { SemanticArtifact } from '../packages/core/src/protocol/types';
import type { ExtendedTransportAdapter } from '../packages/daemon/src/adapters/webrtc';
import { createFileStorage } from '../packages/daemon/src/adapters/fileStorage';
import { chunkStatePath } from '../packages/daemon/src/adapters/chunkStore';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';
import { patchTown } from '../src/state/useTownStore';
import { layoutOf, liveCollidersFor, resolveCollisions, setLiveColliderProvider } from '../src/world/layout';
import { roomSeats, turnSeat } from '../src/world/rooms';
import { generateSeedWorldArtifacts } from '../src/world/worldSeeds';
import { chunkCenter } from '../src/types/world';

const PEER = 'a'.repeat(64);
const OLD_ACTOR = createSigner(generateSecretKeyHex());
const NEW_ACTOR = createSigner(generateSecretKeyHex());
const NOW = 1_700_000_000_000;
const TAU = 2 * Math.PI;
const CAFE_ID = 'bldg_0_0:b7:cafe';
const MARKET_ID = 'bldg_0_0:b8:market';
const REVIEW_CHUNKS = ['0_0', '1_0', '-1_1', '3_-2', '-5_7'] as const;
const tempDirs: string[] = [];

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

class FakeWorker {
  posted: unknown[] = [];
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: { message: string }) => void) | null = null;
  terminate = vi.fn();
  postMessage(message: unknown) { this.posted.push(message); }
}

const seedTown = (): SemanticArtifact[] => generateSeedTownArtifacts('0_0');
const seedCafe = (): SemanticArtifact => seedTown().find((a) => a.artifactId === CAFE_ID)!;
const seedMarket = (): SemanticArtifact => seedTown().find((a) => a.artifactId === MARKET_ID)!;

const itemIndexFor = (artifactId: string): number => {
  const match = /^bldg_(-?\d+_-?\d+):b(\d+):/.exec(artifactId);
  if (!match) throw new Error(`unexpected building id: ${artifactId}`);
  return Number(match[2]);
};

const buildingFixtures = (chunk: string): Array<{ artifact: SemanticArtifact; item: ReturnType<typeof layoutOf>['items'][number] }> => {
  const layout = layoutOf(chunk as never);
  const artifacts = generateSeedWorldArtifacts(chunk as never).filter((a) => a.artifactId.startsWith('bldg_'));
  return artifacts.map((artifact) => {
    const item = layout.items[itemIndexFor(artifact.artifactId)]!;
    if (item.kind !== 'house' && item.kind !== 'library') {
      throw new Error(`${artifact.artifactId} does not point at a room item`);
    }
    return { artifact, item };
  });
};

interface LegacyFixture {
  record: ArtifactStateRecord;
  envelope: ReturnType<typeof OLD_ACTOR.sign>;
}

const legacyFixture = (seed: SemanticArtifact, overrides: Partial<ArtifactStateRecord> = {}): LegacyFixture => {
  const actor = OLD_ACTOR.peerId;
  const mutated: SemanticArtifact = {
    ...seed,
    rot: 0,
    pos: seed.originPos ? { ...seed.originPos } : seed.pos,
    lastMutatedAt: NOW,
    lastWitnessedAt: NOW,
    damageDeltas: [{ eventId: 'legacy-dmg-120', damageDelta: 120, actorId: actor, ts: NOW }],
  };
  const record: ArtifactStateRecord = {
    ...toStateRecord(mutated, actor),
    createdAt: NOW,
    ...overrides,
  };
  return { record, envelope: OLD_ACTOR.sign(record) };
};

const legacyRecord = (seed: SemanticArtifact, overrides: Partial<ArtifactStateRecord> = {}): ArtifactStateRecord =>
  legacyFixture(seed, overrides).envelope.payload as ArtifactStateRecord;

const playerChair = (): SemanticArtifact => ({
  artifactId: 'player_chair_1',
  name: '木椅',
  parentKind: 'chunk_ground',
  parentId: '0_0',
  pos: { x: 14, y: 0, z: -22.6 },
  originPos: { x: 14, y: 0, z: -22.6 },
  creatorPeerId: PEER,
  holderPeerId: PEER,
  stateText: '一把椅子',
  accessRule: 'public',
  portable: true,
  createdAt: 100,
  lastMutatedAt: 100,
  lastWitnessedAt: 100,
  recentWitnesses: [],
  historyTail: [],
  propKind: 'chair',
  rot: 0.7,
});

const mockDaemonTransport = (roomId: string): ExtendedTransportAdapter => ({
  kind: 'node-datachannel',
  appId: 'test-app',
  roomId,
  start: async () => {},
  stop: async () => {},
  setChunks: () => {},
  send: () => {},
  broadcast: () => {},
  onMessage: () => () => {},
  peers: () => [],
  peerMeta: () => undefined,
}) as unknown as ExtendedTransportAdapter;

beforeEach(() => {
  setLiveColliderProvider(() => ({ skipFootprints: [], extras: [] }));
  patchTown({ artifacts: [], containers: [], removedArtifactIds: [] });
});

afterEach(() => {
  vi.unstubAllGlobals();
  setLiveColliderProvider(() => ({ skipFootprints: [], extras: [] }));
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('P8.2 building render and collision orientation (#89)', () => {
  test('1. every seed bldg_* rot strictly equals its layout item rotY across chunks', () => {
    for (const chunk of REVIEW_CHUNKS) {
      const layout = layoutOf(chunk);
      const rooms = layout.items.filter((item) => item.kind === 'house' || item.kind === 'library');
      const fixtures = buildingFixtures(chunk);
      expect(fixtures.length, `${chunk} room count`).toBe(rooms.length);
      const center = chunkCenter(chunk);
      for (const { artifact, item } of fixtures) {
        expect(artifact.rot, `${chunk} ${artifact.artifactId}`).toBe(item.rotY);
        expect(artifact.pos).toEqual({ x: center.x + item.x, y: 0, z: center.z + item.z });
      }
    }
  });

  test('2. generateSeedTownArtifacts(0_0) gives six buildings the canonical rotations', () => {
    const buildings = generateSeedTownArtifacts('0_0').filter((a) => a.buildingKind);
    expect(buildings.map((a) => a.artifactId)).toEqual([
      'bldg_0_0:b2:library',
      'bldg_0_0:b7:cafe',
      'bldg_0_0:b8:market',
      'bldg_0_0:b9:workshop',
      'bldg_0_0:b10:canteen',
      'bldg_0_0:b11:hall',
    ]);
    expect(buildings.map((a) => a.rot)).toEqual([0, -Math.PI / 2, 0, Math.PI / 2, Math.PI, Math.PI]);
    expect(buildings.map((a) => canonicalBuildingKind(a.buildingKind!))).toEqual(['library', 'cafe', 'market', 'workshop', 'canteen', 'town_hall']);
  });

  test('3. door centers are free and back-wall centers are pushed out using artifact.rot', () => {
    for (const { artifact, item } of buildingFixtures('0_0')) {
      const rot = artifact.rot ?? 0;
      const c = Math.cos(rot);
      const s = Math.sin(rot);
      const halfD = item.size[2] / 2;
      const worldOf = (localX: number, localZ: number) => ({
        x: artifact.pos!.x + localX * c + localZ * s,
        z: artifact.pos!.z - localX * s + localZ * c,
      });
      const door = worldOf(0, halfD);
      const back = worldOf(0, -halfD);
      const doorResolved = resolveCollisions(door.x, door.z);
      const backResolved = resolveCollisions(back.x, back.z);
      expect(Math.hypot(doorResolved.x - door.x, doorResolved.z - door.z), `${artifact.artifactId} door`).toBe(0);
      expect(Math.hypot(backResolved.x - back.x, backResolved.z - back.z), `${artifact.artifactId} back wall`).toBeGreaterThan(0);
    }
  });

  test('4. roomSeats transformed with layout.rotY and artifact.rot agree within 1e-9', () => {
    for (const { artifact, item } of buildingFixtures('0_0')) {
      const kind = item.kind === 'library' ? 'library' : 'house';
      const size = item.size;
      const byLayout = roomSeats(kind, size).map((seat) => turnSeat(seat, item.x, item.z, item.rotY));
      const byArtifact = roomSeats(kind, size).map((seat) => turnSeat(seat, item.x, item.z, artifact.rot ?? 0));
      expect(byLayout).toHaveLength(byArtifact.length);
      expect(byLayout.length).toBeGreaterThan(0);
      byLayout.forEach((expected, i) => {
        const actual = byArtifact[i]!;
        expect(Math.abs(actual.x - expected.x), `${artifact.artifactId} seat ${i} x`).toBeLessThan(1e-9);
        expect(Math.abs(actual.z - expected.z), `${artifact.artifactId} seat ${i} z`).toBeLessThan(1e-9);
      });
    }
  });

  test('5. legacy rot:0 cafe record with 120 damage normalizes to -PI/2 while keeping durability and ledger', () => {
    const cafe = seedCafe();
    const { record } = legacyFixture(cafe);
    expect(record.rot).toBe(0);
    const composed = composeArtifacts([], [record], [cafe]);
    const out = composed.find((a) => a.artifactId === CAFE_ID)!;
    expect(out.rot).toBe(-Math.PI / 2);
    expect(out.physics?.durability).toBe(3000 - 120);
    expect(out.damageDeltas).toEqual(record.damageDeltas);
  });

  test('6. a moved cafe record with rot:0 is not normalized', () => {
    const cafe = seedCafe();
    const movedX = cafe.originPos!.x + 5;
    const { record } = legacyFixture(cafe, { pos: { x: movedX, y: 0, z: cafe.originPos!.z } });
    const composed = composeArtifacts([], [record], [cafe]);
    const out = composed.find((a) => a.artifactId === CAFE_ID)!;
    expect(out.rot).toBe(0);
    expect(out.pos?.x).toBe(movedX);
  });

  test('7. unmoved threshold is inclusive at exactly 0.15 m and keeps 0.16 m unchanged', () => {
    const cafe = seedCafe();
    const synthetic: SemanticArtifact = { ...cafe, originPos: { x: 1, y: 0, z: -2 }, pos: { x: 1, y: 0, z: -2 } };
    const atBoundary = legacyRecord(synthetic, { pos: { x: 1.15, y: 0, z: -2 } });
    const pastBoundary = legacyRecord(synthetic, { pos: { x: 1.16, y: 0, z: -2 } });
    const inside = composeArtifacts([], [atBoundary], [synthetic]).find((a) => a.artifactId === CAFE_ID)!;
    const outside = composeArtifacts([], [pastBoundary], [synthetic]).find((a) => a.artifactId === CAFE_ID)!;
    expect(inside.rot).toBe(-Math.PI / 2);
    expect(outside.rot).toBe(0);
  });

  test('8. non-zero rotations (0.3, 2PI, -PI/2) are returned as the same reference', () => {
    const cafe = seedCafe();
    for (const rot of [0.3, TAU, -Math.PI / 2]) {
      const input: SemanticArtifact = { ...cafe, rot };
      const out = townSeeds.normalizeSeedBuildingRot(input);
      expect(out, `rot=${rot}`).toBe(input);
      expect(out.rot, `rot=${rot}`).toBe(rot);
    }
  });

  test('9. player-created, forged-id, and originPos-less artifacts are never normalized', () => {
    const cafe = seedCafe();
    const missingOrigin = { ...cafe, rot: 0, pos: { ...cafe.originPos! } };
    delete missingOrigin.originPos;
    const cases: SemanticArtifact[] = [
      { ...cafe, artifactId: 'art_player_cafe', creatorPeerId: PEER, holderPeerId: PEER, createdAt: 0, rot: 0, pos: { ...cafe.originPos! } },
      { ...cafe, creatorPeerId: PEER, holderPeerId: PEER, createdAt: 0, rot: 0, pos: { ...cafe.originPos! } },
      missingOrigin,
    ];
    for (const input of cases) {
      const out = townSeeds.normalizeSeedBuildingRot(input);
      expect(out, input.artifactId).toBe(input);
      expect(out.rot, input.artifactId).toBe(0);
    }
  });

  test('10. player chair inside the cafe and sv_0_0_* furniture keep pos and rot through compose', () => {
    const cafe = seedCafe();
    const oldCafe = legacyRecord(cafe);
    const chair = playerChair();
    const svSeeds = generateSeedSmallvilleArtifacts('0_0').slice(0, 3);
    expect(svSeeds.every((a) => a.artifactId.startsWith('sv_0_0_'))).toBe(true);
    const svInputs: SemanticArtifact[] = svSeeds.map((seed, i) => ({
      ...seed,
      pos: { x: 14.2 + i * 0.3, y: 0, z: -23.2 + i * 0.3 },
      rot: 0.2 + i * 0.3,
      lastMutatedAt: NOW + 1 + i,
    }));
    const svRecords = svInputs.map((input) => toStateRecord(input, OLD_ACTOR.peerId));
    const composed = composeArtifacts(
      [{ ...chair, id: chair.artifactId }],
      [oldCafe, ...svRecords],
      [cafe, ...svSeeds],
    );
    const outChair = composed.find((a) => a.artifactId === chair.artifactId)!;
    expect(outChair.pos).toEqual(chair.pos);
    expect(outChair.rot).toBe(0.7);
    svInputs.forEach((input, i) => {
      const out = composed.find((a) => a.artifactId === input.artifactId)!;
      expect(out, `sv furniture ${i} survives compose`).toBeDefined();
      expect(out.pos).toEqual(input.pos);
      expect(out.rot).toBe(0.2 + i * 0.3);
    });
    expect(composed.find((a) => a.artifactId === CAFE_ID)?.rot).toBe(-Math.PI / 2);
  });

  test('11. normalizeSeedBuildingRot is idempotent and returns the same reference on the second call', () => {
    const cafe = seedCafe();
    const legacy: SemanticArtifact = { ...cafe, rot: 0, pos: { ...cafe.originPos! } };
    const once = townSeeds.normalizeSeedBuildingRot(legacy);
    expect(once).not.toBe(legacy);
    expect(once.rot).toBe(-Math.PI / 2);
    const twice = townSeeds.normalizeSeedBuildingRot(once);
    expect(twice).toBe(once);
  });

  test('12. encodeBuildingRot maps explicit zero to 2PI only for registered buildings with a non-zero canonical rotation', () => {
    const cafe = seedCafe();
    const market = seedMarket();
    const chair = playerChair();
    expect(townSeeds.encodeBuildingRot(cafe, 0)).toBe(TAU);
    expect(townSeeds.encodeBuildingRot(cafe, TAU)).toBe(TAU);
    expect(townSeeds.encodeBuildingRot(market, 0)).toBe(0);
    expect(townSeeds.encodeBuildingRot(chair, 0)).toBe(0);
    expect(townSeeds.encodeBuildingRot(cafe, 1.2)).toBe(1.2);
  });

  test('13. explicit 2PI written as a state record round-trips through compose without normalization', () => {
    const cafe = seedCafe();
    const record: ArtifactStateRecord = {
      ...toStateRecord({ ...cafe, rot: TAU, pos: { ...cafe.originPos! }, lastMutatedAt: NOW }, OLD_ACTOR.peerId),
      createdAt: NOW,
    };
    expect(record.rot).toBe(TAU);
    const out = composeArtifacts([], [record], [cafe]).find((a) => a.artifactId === CAFE_ID)!;
    expect(out.rot).toBe(TAU);
    expect(isSemanticArtifact(out)).toBe(true);
  });

  test('14. live collision patch leaves untouched cafe static, turns a 0.5 rad in-place cafe into one OBB, and ignores market 2PI', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }), addEventListener: () => {}, removeEventListener: () => {} });
    vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
    const secretKeyHex = generateSecretKeyHex();
    const signer = createSigner(secretKeyHex);
    const { createTownClient } = await import('../src/app/townClient');
    const client = createTownClient(
      { peerId: signer.peerId, secretKeyHex, displayName: '朝向探针', avatarSeed: 1, persona: '' },
      { nostr: [], torrent: [], mqtt: [], stun: [], turn: [], turnEndpoint: '' },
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
      } as never,
    );
    try {
      const cafe = seedCafe();
      const market = seedMarket();
      const cafeOrigin = cafe.originPos!;
      const marketOrigin = market.originPos!;
      const cafeStatic = { ...cafe, rot: -Math.PI / 2 };

      patchTown({ artifacts: [cafeStatic] });
      const untouched = liveCollidersFor('0_0');
      expect(untouched.extras.some((c) => c.id === cafe.artifactId)).toBe(false);
      expect(untouched.skipFootprints.some((f) => Math.hypot(f.x - cafeOrigin.x, f.z - cafeOrigin.z) < 1e-9)).toBe(false);

      patchTown({ artifacts: [{ ...cafe, rot: -Math.PI / 2 + 0.5 }] });
      const turned = liveCollidersFor('0_0');
      const cafeExtras = turned.extras.filter((c) => c.id === cafe.artifactId);
      expect(cafeExtras).toHaveLength(1);
      expect(cafeExtras[0]!.type).toBe('obb');
      expect(turned.skipFootprints.some((f) => Math.hypot(f.x - cafeOrigin.x, f.z - cafeOrigin.z) < 1e-9)).toBe(true);

      patchTown({ artifacts: [{ ...market, rot: TAU }] });
      const marketPatch = liveCollidersFor('0_0');
      expect(marketPatch.extras.some((c) => c.id === market.artifactId)).toBe(false);
      expect(marketPatch.skipFootprints.some((f) => Math.hypot(f.x - marketOrigin.x, f.z - marketOrigin.z) < 1e-9)).toBe(false);
    } finally {
      patchTown({ artifacts: [], containers: [], removedArtifactIds: [] });
      await client.close();
      setLiveColliderProvider(() => ({ skipFootprints: [], extras: [] }));
    }
  }, 30_000);

  test('15. daemon reads a legacy rot:0 cafe record from 0_0.ydoc as -PI/2 without writing the envelope back', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tabtown-p8-2-'));
    tempDirs.push(dir);
    const roomId = 'p82-daemon-room';
    const storage = createFileStorage(dir);
    const transport = mockDaemonTransport(roomId);
    const cafe = seedCafe();
    const { record, envelope } = legacyFixture(cafe);
    const stateKey = artifactStateId(cafe.artifactId, OLD_ACTOR.peerId);
    expect(record.id).toBe(stateKey);
    const preset = new Y.Doc();
    preset.getMap('artifactStates').set(stateKey, envelope);
    const path = chunkStatePath(dir, roomId, '0_0');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, Y.encodeStateAsUpdate(preset));
    preset.destroy();

    const daemon = await createDaemonCitizen({
      displayName: '朝向读取居民',
      chunks: ['0_0'],
      storage,
      transport,
      dataDir: dir,
      roomId,
      nativeStepMs: 0,
      antiEntropyMs: 0,
      chunkFlushDebounceMs: 50,
    });
    await daemon.start();
    try {
      await vi.waitFor(() => {
        const seen = (daemon.readResource('town://artifacts') as SemanticArtifact[]).find((a) => a.artifactId === CAFE_ID);
        expect(seen?.rot).toBe(-Math.PI / 2);
      }, { timeout: 8_000 });
    } finally {
      await daemon.stop();
    }
    const after = new Y.Doc();
    Y.applyUpdate(after, new Uint8Array(readFileSync(path)));
    const stored = after.getMap<unknown>('artifactStates').get(stateKey);
    expect(stored).toEqual(envelope);
    after.destroy();
  }, 30_000);

  test('16. mixed clients: old rot:0 record normalizes on new read, hammer persists -PI/2, and the old rule reads that value', () => {
    const cafe = seedCafe();
    const oldRecord = legacyRecord(cafe);
    expect(oldRecord.rot).toBe(0);
    const newRead = composeArtifacts([], [oldRecord], [cafe]).find((a) => a.artifactId === CAFE_ID)!;
    expect(newRead.rot).toBe(-Math.PI / 2);

    const hit = applyArtifactDamage(newRead, 10, NOW + 10_000, { actorId: NEW_ACTOR.peerId });
    const newRecord = toStateRecord(hit.artifact, NEW_ACTOR.peerId);
    expect(newRecord.rot).toBe(-Math.PI / 2);

    // An old client has no normalization step: it applies record.rot over its rot:0 seed.
    const oldRuleRead = composeArtifacts([], [newRecord], [{ ...cafe, rot: 0 }]).find((a) => a.artifactId === CAFE_ID)!;
    expect(oldRuleRead.rot).toBe(-Math.PI / 2);
  });
});
