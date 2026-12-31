import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import {
  createSigner,
  generateSecretKeyHex,
  isSemanticArtifact,
  isLinkPayload,
  RITUAL_PREFABS,
  type ArtifactOutputClaim,
  type LinkPayload,
  type SemanticArtifact,
  type TownEventPayloadV2_1,
} from '../packages/core/src/index';
import { isArtifactStateRecord, toStateRecord } from '../packages/core/src/protocol/artifactSync';
import { createYjsWorld, type YjsWorld } from '../src/state/yjsWorld';
import type { ActorRuntime } from '../src/state/actors';
import { createBuilder } from '../src/app/builder';
import { generateAllSeedArtifacts } from '../src/world/worldSeeds';

const A = 'a'.repeat(64);
const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8');

const fullArtifact = (over: Partial<SemanticArtifact> = {}): SemanticArtifact => ({
  artifactId: 'art_1',
  name: 'Test Artifact',
  parentKind: 'chunk_ground',
  parentId: '0_0',
  pos: { x: 1, y: 0, z: 2 },
  creatorPeerId: A,
  holderPeerId: A,
  stateText: 'idle',
  accessRule: 'public',
  portable: false,
  createdAt: 10,
  lastMutatedAt: 20,
  lastWitnessedAt: 20,
  recentWitnesses: [],
  historyTail: [],
  physics: { massKg: 12, durability: 80, maxDurability: 100, hardness: 1.5, footprintRadiusM: 0.6 },
  traits: ['heat_source', 'cooking_surface'],
  interactionRadius: 4,
  production: { output: { itemId: 'bread', qty: 1 }, lastBakedAt: 20, outputBatchId: 'out:art_1:1' },
  propKind: 'stove',
  buildingKind: 'house',
  rot: 0.5,
  dismantled: false,
  ...over,
});

const wireOf = (a: SemanticArtifact) => {
  const { recentWitnesses: _rw, historyTail: _ht, ...wire } = a;
  return wire;
};

describe('P1.5 TownEventPayloadV2_1 single definition', () => {
  test('only one authoritative export exists across core', () => {
    const types = read('packages/core/src/protocol/types.ts');
    const v21 = read('packages/core/src/protocol/v2_1.ts');
    const index = read('packages/core/src/index.ts');
    expect(types).toContain('export type TownEventPayloadV2_1');
    expect(v21).not.toContain('TownEventPayloadV2_1');
    expect(index).not.toContain('export type { TownEventPayloadV2_1 }');
    expect(index).toContain("export * from './protocol/types.js'");
    let definitions = 0;
    for (const file of ['types.ts', 'v2_1.ts', 'v2_2.ts', 'validator.ts', 'tap.ts']) {
      const src = read(`packages/core/src/protocol/${file}`);
      definitions += (src.match(/export type TownEventPayloadV2_1\b/g) ?? []).length;
    }
    expect(definitions).toBe(1);
  });

  test('the canonical payload type still fits the LinkPayload union (compile-time + runtime guard)', () => {
    const payload: TownEventPayloadV2_1 = {
      type: 'artifact_mutate', artifactId: 'art_1', actionVerb: 'brew', newStateText: 'brewing',
      traits: ['heat_source'], interactionRadius: 4, production: { message: 'hi' }, chunk: '0_0',
    };
    const asLink: LinkPayload = payload;
    expect(asLink.type).toBe('artifact_mutate');
    expect(isLinkPayload({ ...payload, chunk: '0_0' }, A)).toBe(true);
    const created: TownEventPayloadV2_1 = { type: 'artifact_create', artifact: wireOf(fullArtifact()), chunk: '0_0' };
    expect(created.type).toBe('artifact_create');
  });
});

describe('P1.5 validator field completeness', () => {
  test('a fully populated SemanticArtifact validates', () => {
    expect(isSemanticArtifact(fullArtifact())).toBe(true);
    expect(isSemanticArtifact(fullArtifact({ rot: undefined, dismantled: true }))).toBe(true);
    expect(isLinkPayload({
      type: 'artifact_create', chunk: '0_0', artifact: { ...wireOf(fullArtifact()), creatorPeerId: A },
    }, A)).toBe(true);
  });

  test('physics is validated (shape, bounds, NaN, durability > maxDurability)', () => {
    const bad: Array<unknown> = [
      { massKg: 1, durability: 101, maxDurability: 100, hardness: 1, footprintRadiusM: 0.5 },
      { massKg: 1, durability: -1, maxDurability: 100, hardness: 1, footprintRadiusM: 0.5 },
      { massKg: 1, durability: 10, maxDurability: 0, hardness: 1, footprintRadiusM: 0.5 },
      { massKg: 1, durability: 10, maxDurability: 100, hardness: 1 },
      { massKg: Number.NaN, durability: 10, maxDurability: 100, hardness: 1, footprintRadiusM: 0.5 },
      { massKg: 1, durability: 10, maxDurability: 100, hardness: -1, footprintRadiusM: 0.5 },
      { massKg: 1, durability: 10, maxDurability: 100, hardness: 1, footprintRadiusM: 0 },
      'heavy',
      null,
    ];
    for (const physics of bad) {
      expect(isSemanticArtifact(fullArtifact({ physics: physics as never }))).toBe(false);
      expect(isLinkPayload({
        type: 'artifact_create', chunk: '0_0', artifact: { ...wireOf(fullArtifact()), creatorPeerId: A, physics },
      }, A)).toBe(false);
    }
  });

  test('traits, interactionRadius and production are validated identically in semantic + wire checks', () => {
    const invalid: Array<Partial<SemanticArtifact>> = [
      { traits: ['bogus' as never] },
      { traits: ['heat_source', 'heat_source'] },
      { traits: Array.from({ length: 9 }, () => 'heat_source') as never },
      { traits: 'heat_source' as never },
      { interactionRadius: 1.99 },
      { interactionRadius: 6.01 },
      { interactionRadius: '4' as never },
      { production: { output: { itemId: 'bread', qty: 0 } } },
      { production: { output: { itemId: 'not_an_item' as never, qty: 1 } } },
      { production: { outputBatchId: 'x'.repeat(161) } },
      { production: { contents: Array.from({ length: 49 }, () => ({ itemId: 'bread' as const, qty: 1 })) } },
      { production: { fuel: { itemId: 'bread', qty: 1001 } } },
    ];
    for (const over of invalid) {
      expect(isSemanticArtifact(fullArtifact(over))).toBe(false);
      expect(isLinkPayload({
        type: 'artifact_create', chunk: '0_0', artifact: { ...wireOf(fullArtifact()), creatorPeerId: A, ...over },
      }, A)).toBe(false);
    }
    // Boundary values stay valid.
    expect(isSemanticArtifact(fullArtifact({ interactionRadius: 2 }))).toBe(true);
    expect(isSemanticArtifact(fullArtifact({ interactionRadius: 6 }))).toBe(true);
    expect(isSemanticArtifact(fullArtifact({ traits: undefined }))).toBe(true);
    expect(isSemanticArtifact(fullArtifact({ traits: [] }))).toBe(true);
  });

  test('propKind, buildingKind, rot and dismantled are validated in semantic + wire checks', () => {
    const invalid: Array<Partial<SemanticArtifact>> = [
      { propKind: '' },
      { propKind: 7 as never },
      { propKind: 'p'.repeat(41) },
      { buildingKind: '' },
      { buildingKind: 'b'.repeat(41) },
      { rot: Number.NaN },
      { rot: Number.POSITIVE_INFINITY },
      { rot: '0.5' as never },
      { dismantled: 'yes' as never },
      { dismantled: 1 as never },
    ];
    for (const over of invalid) {
      expect(isSemanticArtifact(fullArtifact(over))).toBe(false);
      expect(isLinkPayload({
        type: 'artifact_create', chunk: '0_0', artifact: { ...wireOf(fullArtifact()), creatorPeerId: A, ...over },
      }, A)).toBe(false);
    }
    expect(isSemanticArtifact(fullArtifact({ propKind: 'lamp', buildingKind: undefined, rot: Math.PI, dismantled: true }))).toBe(true);
  });

  test('durability delta ledgers, output claims and claim winners are bounded and shape-checked', () => {
    const valid = fullArtifact({
      damageDeltas: [{ eventId: 'dmg-1', damageDelta: 5, actorId: A, ts: 11 }],
      repairDeltas: [{ eventId: 'rep-1', repairDelta: 2, actorId: A, ts: 12 }],
      outputClaims: [{ batchId: 'b1', actorId: A, ts: 13, claimId: 'claim-1' }],
      claimWinners: [{ batchId: 'b1', claimedBy: A, claimId: 'claim-1', actorId: A, ts: 13 }],
    });
    expect(isSemanticArtifact(valid)).toBe(true);
    expect(isArtifactStateRecord(toStateRecord(valid, A))).toBe(true);
    const invalid: Array<Partial<SemanticArtifact>> = [
      { damageDeltas: [{ eventId: '', damageDelta: 1, actorId: A, ts: 1 }] },
      { damageDeltas: [{ eventId: 'e', damageDelta: -1, actorId: A, ts: 1 }] },
      { damageDeltas: [{ eventId: 'e', damageDelta: 1, actorId: A, ts: Number.NaN }] },
      { damageDeltas: Array.from({ length: 65 }, (_, i) => ({ eventId: `e${i}`, damageDelta: 1, actorId: A, ts: i })) },
      { repairDeltas: [{ eventId: 'e', repairDelta: Number.POSITIVE_INFINITY, actorId: A, ts: 1 }] },
      { repairDeltas: [{ eventId: 'e', repairDelta: 1, actorId: '', ts: 1 }] },
      { outputClaims: [null as never] },
      { outputClaims: [{ batchId: 'b1', actorId: A, ts: 1 } as never] },
      { claimWinners: [{ batchId: 'b1', claimedBy: A, claimId: 'c' } as never] },
    ];
    for (const over of invalid) {
      expect(isSemanticArtifact(fullArtifact(over))).toBe(false);
    }
    const badLedger = fullArtifact({ damageDeltas: [{ eventId: 'e', damageDelta: 1, actorId: A, ts: Number.NaN }] });
    expect(isArtifactStateRecord(toStateRecord(badLedger, A))).toBe(false);
    const claim: ArtifactOutputClaim = { batchId: 'b1', actorId: A, ts: 13, claimId: 'claim-1' };
    expect(isSemanticArtifact(fullArtifact({ outputClaims: [claim] }))).toBe(true);
    expect(isSemanticArtifact(fullArtifact({ outputClaims: [{ ...claim, claimId: '' }] }))).toBe(false);
  });
});

describe('P1.5 builder: new portal_gate / ritual objects are SemanticArtifacts; props is read-only legacy', () => {
  const worlds: YjsWorld[] = [];
  afterEach(() => { while (worlds.length) worlds.pop()!.close(); });

  test('portal_gate, ritual prefab and signpost writes land in artifacts (zero new props records) and still project into the unified prop view', async () => {
    const signer = createSigner(generateSecretKeyHex());
    const world = createYjsWorld({
      signer, links: () => [], send: () => {}, onChange: () => {},
      roomId: `p15-builder-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    });
    worlds.push(world);
    world.setWindow(['1_0']);
    world.flushView();
    const builder = createBuilder(world, signer.peerId, { isLighthouse: () => false, isBuiltOver: () => false });
    const actor = { id: `${signer.peerId}:tester`, name: 'Tester', pos: { x: 0, y: 0, z: 0 } } as unknown as ActorRuntime;
    const findSpot = (prefab: Parameters<typeof builder.check>[1], radius = 60) => {
      for (let x = 36; x <= 90; x += 1.5) {
        for (let z = 4; z <= 28; z += 1.5) {
          actor.pos = { x, y: 0, z };
          if (builder.check(actor, prefab, x, z) === 'ok') return { x, z };
        }
      }
      void radius;
      return null;
    };
    const doc = () => world.docOf('1_0')!;
    const rawProps = () => doc().getMap<unknown>('props');
    const rawArtifacts = () => doc().getMap<unknown>('artifacts');

    // portal_gate (RITUAL_PREFABS) must be written as a SemanticArtifact.
    expect(RITUAL_PREFABS).toContain('portal_gate');
    const gateSpot = findSpot('portal_gate');
    expect(gateSpot).not.toBeNull();
    expect(builder.place(actor, { prefabId: 'portal_gate', colorHex: '#6fb7b0', rotY: 0.25 }, gateSpot!.x, gateSpot!.z)).toBeNull();
    world.flushView();
    expect(rawProps().size).toBe(0);
    expect(rawArtifacts().size).toBe(1);
    const gateProp = world.view('1_0').props.find((p) => p.prefabId === 'portal_gate' && p.creatorPeerId === signer.peerId)!;
    expect(gateProp).toBeTruthy();
    expect(gateProp.activationState).toBe('blueprint'); // ritual prefabs still start as blueprints via the derived prop view
    const gateArtifact = world.view('1_0').artifacts.find((a) => a.artifactId === `prop_${gateProp.id}`);
    expect(gateArtifact).toMatchObject({ propKind: 'portal_gate', creatorPeerId: signer.peerId, parentId: '1_0' });
    expect(Array.isArray(gateArtifact?.traits)).toBe(true);
    expect(gateArtifact?.rot).toBe(0.25);

    // Ritual prefab (sculpture) also lands as an artifact, still blueprint until activated.
    const sculptureSpot = findSpot('sculpture');
    expect(sculptureSpot).not.toBeNull();
    expect(builder.place(actor, { prefabId: 'sculpture', colorHex: '#d9a441', rotY: 0 }, sculptureSpot!.x, sculptureSpot!.z)).toBeNull();
    world.flushView();
    expect(rawProps().size).toBe(0);
    expect(rawArtifacts().size).toBe(2);
    const sculptureProp = world.view('1_0').props.find((p) => p.prefabId === 'sculpture' && p.creatorPeerId === signer.peerId)!;
    expect(sculptureProp.activationState).toBe('blueprint');
    expect(world.view('1_0').artifacts.some((a) => a.artifactId === `prop_${sculptureProp.id}` && a.propKind === 'sculpture')).toBe(true);

    // Ritual activation still works end-to-end through the derived prop view.
    await world.activate({
      id: sculptureProp.id,
      resonators: [`${signer.peerId.slice(0, 24)}:a`, `${signer.peerId.slice(0, 24)}:b`, `${signer.peerId.slice(0, 24)}:c`],
      activatorPeerId: signer.peerId,
      createdAt: Date.now() + 1,
    }, ['1_0']);
    world.flushView();
    expect(world.view('1_0').props.find((p) => p.id === sculptureProp.id)?.activationState).toBe('active');

    // Signpost: placement + rewriting go through artifacts; the legacy props map stays untouched.
    const signSpot = findSpot('signpost');
    expect(signSpot).not.toBeNull();
    expect(builder.place(actor, { prefabId: 'signpost', colorHex: '#b98a52', rotY: 0, label: 'Notice' }, signSpot!.x, signSpot!.z)).toBeNull();
    world.flushView();
    expect(rawProps().size).toBe(0);
    expect(rawArtifacts().size).toBe(3);
    const signProp = world.view('1_0').props.find((p) => p.prefabId === 'signpost' && p.creatorPeerId === signer.peerId)!;
    expect(builder.writeSign(signProp.id, 'Updated notice')).toBeNull();
    world.flushView();
    expect(rawProps().size).toBe(0);
    expect(world.view('1_0').props.find((p) => p.id === signProp.id)?.text).toBe('Updated notice');
    expect(world.view('1_0').artifacts.find((a) => a.artifactId === `prop_${signProp.id}`)?.stateText).toBe('Updated notice');
  }, 25_000);

  test('builder source never writes the legacy props map; layers render exactly one track', () => {
    const builderSrc = read('src/app/builder.ts');
    expect(builderSrc).not.toContain('placeProp(');
    expect(builderSrc).not.toContain('movePropTo(');
    expect(builderSrc).toContain('propKind: spec.prefabId');
    expect(builderSrc).toContain('traits: resolveArtifactTraits');
    const unified = read('src/world/UnifiedPropsLayer.tsx');
    expect(unified).toContain('Object.prototype.hasOwnProperty.call(PREFABS, a.propKind)');
    expect(unified).not.toContain('RITUAL_SET');
    const placed = read('src/world/PlacedPropsLayer.tsx');
    expect(placed).not.toContain('migrated.has(');
    expect(placed).not.toContain('artifacts.slice(5)');
    const yjs = read('src/state/yjsWorld.ts');
    expect(yjs).toContain('artifactProps');
    expect(yjs).toContain('rawLegacyProps');
  });

  test('legacy props migrate idempotently into artifacts and never duplicate in the unified view', async () => {
    const signer = createSigner(generateSecretKeyHex());
    const world = createYjsWorld({
      signer, links: () => [], send: () => {}, onChange: () => {},
      roomId: `p15-legacy-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    });
    worlds.push(world);
    world.setWindow(['0_0']);
    world.flushView();
    // A legacy prop is read as before and also projected as a migrated SemanticArtifact row.
    const legacy = {
      id: 'legacy_bench_1', prefabId: 'bench' as const, pos: { x: 20, y: 0, z: 20 }, rotY: 0.3,
      colorHex: '#a8683f', creatorPeerId: signer.peerId, createdAt: 100, label: 'Old Bench',
    };
    expect(world.placeProp(legacy)).toBe(true);
    world.flushView();
    const rows = world.view('0_0').props.filter((p) => p.id === 'legacy_bench_1');
    expect(rows).toHaveLength(1); // legacy row shadowed by the derived artifact-backed row, never both
    expect(rows[0]).toMatchObject({ prefabId: 'bench', label: 'Old Bench', pos: { x: 20, y: 0, z: 20 } });
    expect(world.view('0_0').artifacts.some((a) => a.artifactId === 'prop_legacy_bench_1' && a.propKind === 'bench')).toBe(true);
    // Seed furniture remains artifact-only (no surprise legacy prop explosion).
    const seedLampIds = generateAllSeedArtifacts('0_0').filter((a) => a.propKind === 'lamp').map((a) => a.artifactId);
    expect(seedLampIds.length).toBeGreaterThan(0);
    expect(world.view('0_0').props.some((p) => p.id === seedLampIds[0])).toBe(false);
  }, 20_000);
});
