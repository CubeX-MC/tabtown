import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  CommandErrorCode,
  DEFAULT_REACH_M,
  TRAIT_ACTION_HANDLERS,
  executeWorldCommand,
  validateWorldCommand,
  isLampArtifact,
  isFountainArtifact,
  isPianoArtifact,
  type WorldActorContext,
  type WorldCommand,
  type WorldCommandSnapshot,
} from '../packages/core/src/protocol/commands';
import { createOutputClaim } from '../packages/core/src/protocol/artifactClaims';
import { emptyInventory, countItemInInventory } from '../packages/core/src/protocol/items';
import { applyArtifactAction, inventoryFromPackSlots } from '../packages/core/src/protocol/production';
import { composeArtifacts, toStateRecord } from '../packages/core/src/protocol/artifactSync';
import type { SemanticArtifact } from '../packages/core/src/protocol/v2_1';
import {
  browserCommandEntryOf,
  runBrowserWorldCommand,
  validateBrowserWorldCommand,
} from '../src/app/worldCommandGateway';
import { createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import { createLoopbackBus } from '../packages/daemon/src/adapters/transport';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';
import { createSigner, generateSecretKeyHex } from '../packages/core/src/crypto/signing';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const SELF = 'f'.repeat(64);
const NOW = 1_000_000;

const artifact = (over: Partial<SemanticArtifact> & { artifactId: string; name: string }): SemanticArtifact => ({
  parentKind: 'chunk_ground',
  parentId: '0_0',
  pos: { x: 0, y: 0, z: 0 },
  creatorPeerId: A,
  holderPeerId: A,
  stateText: 'idle',
  accessRule: 'holder_only',
  portable: false,
  createdAt: 1,
  lastMutatedAt: 1,
  lastWitnessedAt: 1,
  recentWitnesses: [],
  historyTail: [],
  ...over,
});

const lamp = (over: Partial<SemanticArtifact> = {}) => artifact({
  artifactId: 'lamp_1', name: 'Lamp', propKind: 'lamp', stateText: 'off', activityKind: 'off', ...over,
});
const streetLamp = (over: Partial<SemanticArtifact> = {}) => artifact({
  artifactId: 'lamp_street', name: 'Street Lamp', catalogId: 'street_lamp', stateText: 'off', activityKind: 'off', ...over,
});
const piano = (over: Partial<SemanticArtifact> = {}) => artifact({
  artifactId: 'piano_1', name: 'Upright Piano', catalogId: 'upright_piano', ...over,
});
const fountain = (over: Partial<SemanticArtifact> = {}) => artifact({
  artifactId: 'fountain_1', name: 'Fountain', propKind: 'fountain', ...over,
});

const ctx = (peerId: string, pos: { x: number; z: number } | undefined = { x: 0, z: 0.5 }, extra: Partial<WorldActorContext> = {}): WorldActorContext => ({
  actorPeerId: peerId,
  actorName: peerId === A ? 'Alice' : 'Bob',
  ...(pos ? { pos } : {}),
  inventory: emptyInventory(),
  now: NOW,
  ...extra,
});

describe('P1.4 WorldCommand validator (single authoritative pipeline)', () => {
  test('non-holder on holder_only lamp / piano / fountain is denied with ACCESS_DENIED for every trait verb', () => {
    const snapshot: WorldCommandSnapshot = { artifacts: [lamp(), streetLamp(), piano(), fountain()] };
    const cases: Array<[string, WorldCommand['type'] extends never ? never : Extract<WorldCommand, { type: 'artifact_action' }>['action']]> = [
      ['lamp_1', 'toggle_lamp'],
      ['lamp_street', 'toggle_lamp'],
      ['piano_1', 'play_piano'],
      ['fountain_1', 'wish_fountain'],
    ];
    for (const [artifactId, action] of cases) {
      const verdict = validateWorldCommand(snapshot, ctx(B), { type: 'artifact_action', actorId: 'bob:self', artifactId, action });
      expect(verdict).toMatchObject({ ok: false, code: CommandErrorCode.ACCESS_DENIED, reason: 'access_denied:holder_only' });
      expect(verdict.artifact?.artifactId).toBe(artifactId);
      // executeWorldCommand refuses before touching state as well.
      const outcome = executeWorldCommand(snapshot, ctx(B), { type: 'artifact_action', artifactId, action });
      expect(outcome.ok).toBe(false);
      expect(outcome.code).toBe(CommandErrorCode.ACCESS_DENIED);
    }
    // Same artifacts are allowed for the holder.
    for (const [artifactId, action] of cases) {
      const verdict = validateWorldCommand(snapshot, ctx(A), { type: 'artifact_action', actorId: 'alice:self', artifactId, action });
      expect(verdict.ok).toBe(true);
      expect(verdict.handler).toBe(action);
    }
  });

  test('holder executes pure trait handlers deterministically (lamp, street_lamp, fountain, piano)', () => {
    const snapshot: WorldCommandSnapshot = { artifacts: [lamp(), streetLamp(), piano(), fountain()] };
    const a = ctx(A);
    const lit = executeWorldCommand(snapshot, a, { type: 'artifact_action', actorId: 'a:self', artifactId: 'lamp_1', action: 'toggle_lamp' });
    expect(lit).toMatchObject({ ok: true, applied: true, changed: true });
    expect(lit.artifact).toMatchObject({ activityKind: 'lit', stateText: 'lit', lastActionVerb: 'light', lastActorName: 'Alice', lastMutatedAt: NOW });
    expect(lit.detail).toEqual({ lit: true });
    // Toggling the updated artifact returns to off.
    const off = executeWorldCommand({ artifacts: [lit.artifact!] }, a, { type: 'artifact_action', artifactId: 'lamp_1', action: 'toggle_lamp' });
    expect(off.artifact).toMatchObject({ activityKind: 'off', stateText: 'off', lastActionVerb: 'dim' });
    expect(off.detail).toEqual({ lit: false });

    // catalogId street_lamp is recognized by the same handler (previously the client rejected it).
    expect(isLampArtifact({ catalogId: 'street_lamp' })).toBe(true);
    expect(isLampArtifact({ propKind: 'lamp' })).toBe(true);
    expect(isFountainArtifact({ catalogId: 'fountain' })).toBe(true);
    expect(isPianoArtifact({ propKind: 'piano' })).toBe(true);
    const street = executeWorldCommand(snapshot, a, { type: 'artifact_action', artifactId: 'lamp_street', action: 'toggle_lamp' });
    expect(street).toMatchObject({ ok: true, applied: true });
    expect(street.artifact?.stateText).toBe('lit');

    const wish = executeWorldCommand(snapshot, a, { type: 'artifact_action', artifactId: 'fountain_1', action: 'wish_fountain' });
    expect(wish).toMatchObject({ ok: true, applied: true });
    expect(wish.artifact).toMatchObject({ lastActionVerb: 'wish', stateText: 'Made a wish at the plaza fountain', lastActorName: 'Alice' });

    const play = executeWorldCommand(snapshot, a, { type: 'artifact_action', artifactId: 'piano_1', action: 'play_piano', phrase: '  C4   E4  G4 ' });
    expect(play).toMatchObject({ ok: true, applied: true });
    expect(play.artifact).toMatchObject({ activityKind: 'music', lastActionVerb: 'play', stateText: 'Played on the street piano: C4 E4 G4' });
    expect(play.detail).toEqual({ phrase: 'C4 E4 G4' });
  });

  test('trait verbs are registered for every absorbed special case', () => {
    for (const id of [
      'toggle_lamp', 'wish_fountain', 'play_piano', 'gramophone_insert', 'gramophone_eject', 'gramophone_toggle',
      'shelf_insert', 'shelf_take', 'station_insert', 'station_take', 'craft_recipe', 'archive_desk_open',
    ] as const) {
      expect(TRAIT_ACTION_HANDLERS[id].id).toBe(id);
    }
    expect(TRAIT_ACTION_HANDLERS.gramophone_toggle.kind).toBe('pure');
    expect(TRAIT_ACTION_HANDLERS.toggle_lamp.kind).toBe('pure');
    expect(TRAIT_ACTION_HANDLERS.shelf_insert.kind).toBe('adapter');
    expect(TRAIT_ACTION_HANDLERS.archive_desk_open.kind).toBe('ui');
    const gramophone = artifact({
      artifactId: 'gram_1', name: 'Gramophone', catalogId: 'gramophone',
      station: { kind: 'gramophone', gramophone: { disc: null, playing: false, startedAt: null, durationSec: 30, loop: true } },
    });
    // Empty gramophone toggle is a locked precondition, not a silent success.
    const denied = executeWorldCommand({ artifacts: [gramophone] }, ctx(A), {
      type: 'artifact_action', artifactId: 'gram_1', action: 'gramophone_toggle',
    });
    expect(denied).toMatchObject({ ok: false, code: CommandErrorCode.LOCKED_PRECONDITION, reason: 'gramophone_empty' });
    // Wrong artifact kind for a trait verb is NOT_FOUND (kind mismatch).
    const wrongKind = validateWorldCommand({ artifacts: [piano()] }, ctx(A), {
      type: 'artifact_action', artifactId: 'piano_1', action: 'toggle_lamp',
    });
    expect(wrongKind).toMatchObject({ ok: false, code: CommandErrorCode.NOT_FOUND, reason: 'artifact_kind_mismatch' });
  });

  test('unified reach gate: interactionRadius ?? DEFAULT_REACH_M', () => {
    expect(DEFAULT_REACH_M).toBe(2.8);
    const near = { artifacts: [lamp()] };
    expect(validateWorldCommand(near, ctx(A, { x: 0, z: 2.7 }), {
      type: 'artifact_action', artifactId: 'lamp_1', action: 'toggle_lamp',
    }).ok).toBe(true);
    expect(validateWorldCommand(near, ctx(A, { x: 0, z: 2.9 }), {
      type: 'artifact_action', artifactId: 'lamp_1', action: 'toggle_lamp',
    })).toMatchObject({ ok: false, code: CommandErrorCode.OUT_OF_RANGE, reason: 'too_far', requiredRadiusM: 2.8 });
    // Explicit interactionRadius widens the gate for every command kind.
    const wide = { artifacts: [lamp({ interactionRadius: 5 })] };
    expect(validateWorldCommand(wide, ctx(A, { x: 0, z: 4.5 }), {
      type: 'artifact_action', artifactId: 'lamp_1', action: 'toggle_lamp',
    }).ok).toBe(true);
    expect(validateWorldCommand(wide, ctx(A, { x: 0, z: 5.5 }), {
      type: 'artifact_action', artifactId: 'lamp_1', action: 'toggle_lamp',
    })).toMatchObject({ ok: false, code: CommandErrorCode.OUT_OF_RANGE, requiredRadiusM: 5 });
  });

  test('mutate cooldown, damage cooldown, constraint, dismantled and not-found error codes', () => {
    const target = lamp({ lastMutatedAt: NOW - 1_000 });
    const snap = { artifacts: [target] };
    expect(validateWorldCommand(snap, ctx(A), {
      type: 'mutate_artifact', artifactId: 'lamp_1', actionVerb: 'polish', newStateText: 'shiny',
    })).toMatchObject({ ok: false, code: CommandErrorCode.ON_COOLDOWN, reason: 'mutate_cooldown', cooldownRemainingMs: 2_000 });
    expect(validateWorldCommand(snap, ctx(A, undefined, { now: NOW + 2_000 }), {
      type: 'mutate_artifact', artifactId: 'lamp_1', actionVerb: 'polish', newStateText: 'shiny',
    }).ok).toBe(true);
    expect(validateWorldCommand(snap, ctx(A, undefined, { lastDamageAt: NOW - 100, damageCooldownMs: 500 }), {
      type: 'damage_artifact', artifactId: 'lamp_1',
    })).toMatchObject({ ok: false, code: CommandErrorCode.ON_COOLDOWN, reason: 'damage_cooldown' });
    expect(validateWorldCommand(snap, ctx(A, undefined, { lastDamageAt: NOW - 600, damageCooldownMs: 500 }), {
      type: 'damage_artifact', artifactId: 'lamp_1',
    }).ok).toBe(true);

    const locked = lamp({
      artifactId: 'locked_lamp',
      portable: true,
      constraint: { kind: 'zone_lock', anchorPos: { x: 50, y: 0, z: 50 }, radiusM: 5, expiresAt: NOW + 60_000 },
    });
    expect(validateWorldCommand({ artifacts: [locked] }, ctx(A), {
      type: 'artifact_action', artifactId: 'locked_lamp', action: 'toggle_lamp',
    })).toMatchObject({ ok: false, code: CommandErrorCode.CONSTRAINT_FAILED });
    // Same artifact with the lock anchored at its own position is compliant for a nearby holder.
    const compliant = lamp({
      artifactId: 'locked_lamp', constraint: { kind: 'zone_lock', anchorPos: { x: 0, y: 0, z: 0 }, radiusM: 5, expiresAt: NOW + 60_000 },
    });
    expect(validateWorldCommand({ artifacts: [compliant] }, ctx(A), {
      type: 'artifact_action', artifactId: 'locked_lamp', action: 'toggle_lamp',
    }).ok).toBe(true);
    expect(validateWorldCommand({ artifacts: [locked] }, ctx(A), {
      type: 'transfer_artifact', artifactId: 'locked_lamp', targetKind: 'chunk_ground', targetId: '0_0', pos: { x: 9, y: 0, z: 9 },
    })).toMatchObject({ ok: false, code: CommandErrorCode.CONSTRAINT_FAILED });

    expect(validateWorldCommand(snap, ctx(A), {
      type: 'artifact_action', artifactId: 'missing', action: 'toggle_lamp',
    })).toMatchObject({ ok: false, code: CommandErrorCode.NOT_FOUND, reason: 'artifact_not_found' });
    const dismantled = lamp({ dismantled: true });
    expect(validateWorldCommand({ artifacts: [dismantled] }, ctx(A), {
      type: 'artifact_action', artifactId: 'lamp_1', action: 'toggle_lamp',
    })).toMatchObject({ ok: false, code: CommandErrorCode.INVALID_STATE, reason: 'artifact_dismantled' });
  });

  test('production actions flow through executeWorldCommand with availability -> LOCKED_PRECONDITION', () => {
    const oven = artifact({
      artifactId: 'oven_1', name: 'Stove', catalogId: 'cooking_stove', accessRule: 'public', holderPeerId: A,
      traits: ['cooking_surface', 'heat_source'],
      production: { output: { itemId: 'bread', qty: 1 }, lastBakedAt: NOW - 5_000, outputBatchId: 'out:oven_1:b1' },
    });
    const snap = { artifacts: [oven] };
    // take_output with the wrong batch id is locked with a precise reason.
    expect(validateWorldCommand(snap, ctx(B), {
      type: 'artifact_action', artifactId: 'oven_1', action: 'take_output', batchId: 'out:oven_1:other',
    })).toMatchObject({ ok: false, code: CommandErrorCode.LOCKED_PRECONDITION, reason: 'batch_changed' });
    const taken = executeWorldCommand(snap, ctx(B), {
      type: 'artifact_action', artifactId: 'oven_1', action: 'take_output', batchId: 'out:oven_1:b1',
    });
    expect(taken).toMatchObject({ ok: true, applied: true, changed: true });
    expect(countItemInInventory(taken.inventory!, 'bread')).toBe(1);
    expect(taken.result?.artifact.production?.output ?? null).toBeNull();
    // No output left -> locked precondition.
    expect(validateWorldCommand({ artifacts: [taken.artifact!] }, ctx(B), {
      type: 'artifact_action', artifactId: 'oven_1', action: 'take_output',
    })).toMatchObject({ ok: false, code: CommandErrorCode.LOCKED_PRECONDITION });
    // bake_bread without flour -> locked precondition with the availability reason.
    const denied = executeWorldCommand({ artifacts: [oven] }, ctx(B), {
      type: 'artifact_action', artifactId: 'oven_1', action: 'bake_bread',
    });
    expect(denied.ok).toBe(false);
    expect(denied.code).toBe(CommandErrorCode.LOCKED_PRECONDITION);
    expect(denied.reason).toContain('Requires Flour');
    // With flour, the production kernel applies atomically and assigns a new output batch id.
    const withFlour = ctx(B, { x: 0, z: 0.5 }, { inventory: inventoryFromPackSlots([{ slotIndex: 0, itemId: 'flour', qty: 1 }]) });
    const baked = executeWorldCommand({ artifacts: [oven] }, withFlour, {
      type: 'artifact_action', artifactId: 'oven_1', action: 'bake_bread',
    });
    expect(baked).toMatchObject({ ok: true, applied: true });
    expect(countItemInInventory(baked.inventory!, 'bread')).toBe(0); // bread stays on the surface as x2
    expect(baked.artifact?.production?.output).toEqual({ itemId: 'bread', qty: 2 });
    expect(countItemInInventory(baked.inventory!, 'flour')).toBe(0);
    expect(baked.artifact?.production?.outputBatchId).toMatch(/^out:oven_1:bake:/);
    // leave_message without speech -> kernel rejects -> LOCKED_PRECONDITION missing_message.
    const sign = artifact({ artifactId: 'sign_1', name: 'Sign', catalogId: 'public_chalkboard', traits: ['signboard'], accessRule: 'public' });
    expect(executeWorldCommand({ artifacts: [sign] }, ctx(B), {
      type: 'artifact_action', artifactId: 'sign_1', action: 'leave_message',
    })).toMatchObject({ ok: false, code: CommandErrorCode.LOCKED_PRECONDITION });
    const wrote = executeWorldCommand({ artifacts: [sign] }, ctx(B), {
      type: 'artifact_action', artifactId: 'sign_1', action: 'leave_message', speech: 'hello world',
    });
    expect(wrote).toMatchObject({ ok: true, applied: true });
    expect(wrote.artifact?.production?.message).toBe('hello world');
  });

  test('create / transfer / dismantle / name_landmark / speak / move_to command shapes validate', () => {
    const crafted = validateWorldCommand({ artifacts: [] }, ctx(A), {
      type: 'create_artifact',
      draft: {
        artifactId: 'new_1', name: 'New Thing', parentKind: 'chunk_ground', parentId: '0_0', pos: { x: 1, y: 0, z: 1 },
        creatorPeerId: A, stateText: 'fresh', accessRule: 'public', now: NOW,
      },
    });
    expect(crafted.ok).toBe(true);
    expect(crafted.created?.artifactId).toBe('new_1');
    // Impersonating another creator is denied.
    expect(validateWorldCommand({ artifacts: [] }, ctx(B), {
      type: 'create_artifact',
      draft: {
        artifactId: 'new_2', name: 'Impostor', parentKind: 'chunk_ground', parentId: '0_0', pos: { x: 1, y: 0, z: 1 },
        creatorPeerId: A, stateText: 'fresh', accessRule: 'public', now: NOW,
      },
    })).toMatchObject({ ok: false, code: CommandErrorCode.ACCESS_DENIED });

    const item = artifact({ artifactId: 'chair_1', name: 'Chair', propKind: 'chair', accessRule: 'holder_only', portable: true });
    expect(validateWorldCommand({ artifacts: [item] }, ctx(A), {
      type: 'transfer_artifact', artifactId: 'chair_1', targetKind: 'chunk_ground', targetId: '0_0', pos: { x: 1, y: 0, z: 1 },
    }).ok).toBe(true);
    expect(validateWorldCommand({ artifacts: [item] }, ctx(B), {
      type: 'transfer_artifact', artifactId: 'chair_1', targetKind: 'chunk_ground', targetId: '0_0', pos: { x: 1, y: 0, z: 1 },
    })).toMatchObject({ ok: false, code: CommandErrorCode.ACCESS_DENIED });
    expect(validateWorldCommand({ artifacts: [item] }, ctx(A), {
      type: 'dismantle_artifact', artifactId: 'chair_1',
    }).ok).toBe(true);
    expect(validateWorldCommand({ artifacts: [item] }, ctx(B), {
      type: 'dismantle_artifact', artifactId: 'chair_1',
    })).toMatchObject({ ok: false, code: CommandErrorCode.ACCESS_DENIED });

    const landmarks = [{
      id: 'lm_1', kind: 'fountain', chunk: '0_0' as const, pos: { x: 0, y: 0, z: 0 }, source: 'built' as const,
      canonical_name: null, aliases: {}, named_by: null, named_at: null, status: 'active' as const, updated_at: 1,
    }];
    expect(validateWorldCommand({ artifacts: [], landmarks }, ctx(B), {
      type: 'name_landmark', landmarkId: 'lm_1', name: 'Moon Fountain',
    }).ok).toBe(true);
    expect(validateWorldCommand({ artifacts: [], landmarks: [{ ...landmarks[0]!, status: 'destroyed' }] }, ctx(B), {
      type: 'name_landmark', landmarkId: 'lm_1', name: 'Moon Fountain',
    })).toMatchObject({ ok: false, code: CommandErrorCode.INVALID_STATE });
    expect(validateWorldCommand({ artifacts: [] }, ctx(B), { type: 'name_landmark', landmarkId: 'lm_1', name: 'x' }))
      .toMatchObject({ ok: false, code: CommandErrorCode.NOT_FOUND });
    expect(validateWorldCommand({ artifacts: [] }, ctx(B), { type: 'speak', text: '   ', channel: 'proximity' }))
      .toMatchObject({ ok: false, code: CommandErrorCode.INVALID_ARGUMENT });
    expect(validateWorldCommand({ artifacts: [] }, ctx(B), { type: 'speak', text: 'hi', channel: 'chunk' }).ok).toBe(true);
    expect(validateWorldCommand({ artifacts: [] }, ctx(B), { type: 'move_to', x: Number.NaN, z: 0 }))
      .toMatchObject({ ok: false, code: CommandErrorCode.INVALID_ARGUMENT });
    expect(validateWorldCommand({ artifacts: [] }, ctx(B), { type: 'move_to', x: 3, z: 4 }).ok).toBe(true);
  });
});

describe('P1.4 four entry points share the same ACCESS_DENIED verdict', () => {
  const snapshot = (): WorldCommandSnapshot => ({ artifacts: [lamp(), piano(), fountain()] });
  const bob = () => ctx(B);
  const commands: WorldCommand[] = [
    { type: 'artifact_action', actorId: 'bob', artifactId: 'lamp_1', action: 'toggle_lamp' },
    { type: 'artifact_action', actorId: 'bob', artifactId: 'piano_1', action: 'play_piano' },
    { type: 'artifact_action', actorId: 'bob', artifactId: 'fountain_1', action: 'wish_fountain' },
  ];

  test('human, container resident and Worker Agent browser entries all return ACCESS_DENIED', () => {
    const selfId = `${SELF}:self`;
    const human = { id: selfId, kind: 'human' };
    const resident = { id: `${SELF}:resident`, kind: 'sprite' };
    const worker = { id: `${SELF}:worker`, kind: 'agent' };
    expect(browserCommandEntryOf(human, selfId)).toBe('human');
    expect(browserCommandEntryOf(resident, selfId)).toBe('container_resident');
    expect(browserCommandEntryOf(worker, selfId)).toBe('worker_agent');
    for (const actor of [human, resident, worker]) {
      const entry = browserCommandEntryOf(actor, selfId);
      for (const command of commands) {
        const validated = validateBrowserWorldCommand(entry, snapshot(), bob(), command);
        expect(validated.entry).toBe(entry);
        expect(validated.outcome).toMatchObject({ ok: false, code: 'ACCESS_DENIED', reason: 'access_denied:holder_only' });
        const run = runBrowserWorldCommand(entry, snapshot(), bob(), command);
        expect(run.entry).toBe(entry);
        expect(run.outcome.ok).toBe(false);
        expect(run.outcome.code).toBe('ACCESS_DENIED');
      }
    }
  });

  test('Daemon entry returns ACCESS_DENIED for a non-holder calling trait commands on a holder_only artifact', async () => {
    const bus = createLoopbackBus();
    const mk = async (name: string) => {
      const secretKeyHex = generateSecretKeyHex();
      const signer = createSigner(secretKeyHex);
      const daemon = await createDaemonCitizen({
        secretKeyHex, displayName: name, chunks: ['0_0'], storage: createMemoryStorage(),
        transport: bus.connect(signer.peerId), nativeStepMs: 0, antiEntropyMs: 0,
      });
      await daemon.start();
      return daemon;
    };
    const holder = await mk('Holder');
    const visitor = await mk('Visitor');
    try {
      const created = await holder.callTool('create_artifact', {
        name: 'Private Piano', parentKind: 'chunk_ground', parentId: '0_0', pos: { x: 0, y: 0, z: 0 },
        stateText: 'idle', accessRule: 'holder_only', catalogId: 'upright_piano',
      });
      expect(created.ok).toBe(true);
      const artifactId = (created.data as { artifactId: string }).artifactId;
      await holder.callTool('move_to', { x: 0, z: 0 });
      await visitor.callTool('move_to', { x: 0, z: 0 });

      // Daemon legacy trait tool entry: top-level ACCESS_DENIED + structured code.
      const legacy = await visitor.callTool('play_piano', { artifactId });
      expect(legacy.ok).toBe(false);
      expect(legacy.error).toBe('ACCESS_DENIED');
      expect((legacy.data as { code?: string }).code).toBe('ACCESS_DENIED');
      // Daemon artifact_action entry with a trait verb: legacy access string + structured code.
      const viaAction = await visitor.callTool('artifact_action', { artifactId, action: 'play_piano' });
      expect(viaAction.ok).toBe(false);
      expect(viaAction.error).toBe('access_denied:holder_only');
      expect((viaAction.data as { code?: string; reason?: string }).code).toBe('ACCESS_DENIED');
      expect((viaAction.data as { reason?: string }).reason).toBe('access_denied:holder_only');

      // The holder succeeds through the same validator + handler.
      const allowed = await holder.callTool('artifact_action', { artifactId, action: 'play_piano', phrase: 'C4 E4 G4' });
      expect(allowed.ok).toBe(true);
      const seen = (holder.readResource('town://artifacts') as Array<{ artifactId: string; stateText?: string; activityKind?: string }>)
        .find((a) => a.artifactId === artifactId);
      expect(seen?.stateText).toContain('Played on the street piano: C4 E4 G4');
      expect(seen?.activityKind).toBe('music');
    } finally {
      await holder.stop();
      await visitor.stop();
    }
  }, 20_000);
});

describe('P1.4 browser entry points are wired to the one pipeline (source guard)', () => {
  const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8');
  test('human UI, agent controller deps, resident handler and daemon all route through commands.ts', () => {
    const townClient = read('src/app/townClient.ts');
    expect(townClient).toContain("from './worldCommandGateway'");
    expect(townClient).toContain('validateSelfTraitAction');
    expect(townClient).toContain('executeWorldCommand(');
    expect(townClient).toContain('browserEntryFor(actor)');
    expect(townClient).not.toContain("art.propKind !== 'lamp'");
    const gateway = read('src/app/worldCommandGateway.ts');
    expect(gateway).toContain("../../packages/core/src/protocol/commands");
    expect(gateway).toContain('validateWorldCommand');
    const stage = read('src/ui/ArtifactStage.tsx');
    expect(stage).toContain('isLampArtifact(artifact)');
    expect(stage).toContain('isFountainArtifact(artifact)');
    expect(stage).not.toContain("artifact.propKind === 'lamp'");
    expect(stage).not.toContain("artifact.propKind === 'fountain'");
    const direct = read('src/world/directActions.ts');
    expect(direct).toContain('isLampArtifact(art)');
    expect(direct).toContain('isFountainArtifact(art)');
    expect(direct).toContain('isPianoArtifact(art)');
    const mouse = read('src/world/controls/mouseControls.ts');
    expect(mouse).toContain('isLampArtifact(a)');
    expect(mouse).toContain('isPianoArtifact(a)');
    const interact = read('src/app/interact.ts');
    expect(interact).toContain('isArchiveDeskArtifact');
    expect(interact).toContain('town.archiveDesk(');
    const controller = read('src/agent/agentController.ts');
    expect(controller).toContain('deps.survivalAs?.(actor, action)');
    expect(controller).toContain('deps.artifactActionAs?.(actor, action)');
    const daemon = read('packages/daemon/src/daemon.ts');
    expect(daemon).toContain('executeWorldCommand(');
    expect(daemon).toContain('validateWorldCommand(');
    expect(daemon).toContain('TRAIT_ACTION_HANDLERS');
  });
});

// Keep an explicit assertion that pure validation never mutates the snapshot artifacts.
test('validateWorldCommand is pure (no artifact or inventory mutation)', () => {
  const target = lamp({ stateText: 'off', activityKind: 'off' });
  const inventory = emptyInventory();
  const snapshot: WorldCommandSnapshot = { artifacts: [target] };
  validateWorldCommand(snapshot, ctx(A, undefined, { inventory }), {
    type: 'artifact_action', artifactId: 'lamp_1', action: 'toggle_lamp',
  });
  expect(target.stateText).toBe('off');
  expect(inventory).toEqual(emptyInventory());
  // Sanity: composition of a hand-written claim record remains independent from command validation helpers.
  const claim = createOutputClaim(A, 'batch', NOW, 'claim-1');
  expect(toStateRecord(composeArtifacts([], [], [target])[0] ?? target, A).artifactId).toBe('lamp_1');
  expect(claim.actorId).toBe(A);
  // applyArtifactAction kernel (P1.2) stays usable directly without the command layer.
  expect(applyArtifactAction(target, emptyInventory(), 'warm_up', NOW).ok).toBe(false);
});
