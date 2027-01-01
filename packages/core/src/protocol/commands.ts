import type { PeerId } from '../adapters/index.js';
import { emptyInventory, type ActorInventory } from './items.js';
import type { SemanticArtifact } from './v2_1.js';
import {
  artifactAccessError,
  evaluateConstraint,
  validateAndCreateArtifact,
  type ArtifactAccessContext,
  type CreateArtifactInput,
} from './v2_1.js';
import { resolveArtifactPhysics } from './physics.js';
import { DEFAULT_INTERACTION_RADIUS_M, resolveInteractionRadius } from './traits.js';
import {
  actionAvailability,
  applyArtifactAction,
  claimableOutputOf,
  isArtifactActionId,
  type ApplyArtifactActionOptions,
  type ArtifactActionId,
  type ArtifactActionResult,
  type ClaimableOutput,
  type ProductionCopy,
} from './production.js';
import { evaluateGramophoneState } from './stations.js';
import { MAX_ARTIFACT_STATE, escapeUntrustedWorldText } from './v2_1.js';
import { cleanAgentSpeech } from './speech.js';
import { validateMicroGeometry } from './microGeometry.js';
import type { ArtifactParentKind, SignedClaim, Vec3 } from './types.js';
import type { SemanticLandmark } from './landmarks.js';
import { ARTIFACT_MUTATE_COOLDOWN_MS } from './v2_1.js';
import { DAMAGE_COOLDOWN_MS } from './physics.js';
import { canMoveArtifact } from './v2_1.js';
import { MAX_CHAT_LENGTH } from './constants.js';

/**
 * Phase P1.4 — the ONE authoritative WorldCommand validation / trait-handler pipeline.
 *
 * Every human UI action, local resident, Worker Agent and headless Daemon produces a
 * `WorldCommand` and runs it through `validateWorldCommand` (and `executeWorldCommand`
 * for the pure trait/production kernel). No adapter may re-implement reach, access,
 * constraint, cooldown or availability checks.
 */

/** Unified interaction-reach default: `artifact.interactionRadius ?? DEFAULT_REACH_M`. */
export const DEFAULT_REACH_M = DEFAULT_INTERACTION_RADIUS_M;

export const CommandErrorCode = {
  OUT_OF_RANGE: 'OUT_OF_RANGE',
  ACCESS_DENIED: 'ACCESS_DENIED',
  CONSTRAINT_FAILED: 'CONSTRAINT_FAILED',
  ON_COOLDOWN: 'ON_COOLDOWN',
  LOCKED_PRECONDITION: 'LOCKED_PRECONDITION',
  NOT_FOUND: 'NOT_FOUND',
  INVALID_STATE: 'INVALID_STATE',
  INVALID_ARGUMENT: 'INVALID_ARGUMENT',
} as const;
export type CommandErrorCode = (typeof CommandErrorCode)[keyof typeof CommandErrorCode];

/** Standard trait verbs absorbed into `artifact_action` (replacing ad-hoc special cases). */
export const TRAIT_ACTION_IDS = [
  'toggle_lamp',
  'wish_fountain',
  'play_piano',
  'gramophone_insert',
  'gramophone_eject',
  'gramophone_toggle',
  'shelf_insert',
  'shelf_take',
  'station_insert',
  'station_take',
  'craft_recipe',
  'archive_desk_open',
] as const;
export type TraitActionId = (typeof TRAIT_ACTION_IDS)[number];

export const isTraitActionId = (v: unknown): v is TraitActionId =>
  typeof v === 'string' && (TRAIT_ACTION_IDS as readonly string[]).includes(v);

export type WorldArtifactActionId = ArtifactActionId | TraitActionId;
export const isWorldArtifactActionId = (v: unknown): v is WorldArtifactActionId =>
  isArtifactActionId(v) || isTraitActionId(v);

// ---------- Shared artifact-kind predicates (single source of truth) ----------

export const isLampArtifact = (a: Pick<SemanticArtifact, 'propKind' | 'catalogId'>): boolean =>
  a.propKind === 'lamp' || a.propKind === 'street_lamp' || a.catalogId === 'lamp' || a.catalogId === 'street_lamp';

export const isFountainArtifact = (a: Pick<SemanticArtifact, 'propKind' | 'catalogId'>): boolean =>
  a.propKind === 'fountain' || a.catalogId === 'fountain';

export const isPianoArtifact = (a: Pick<SemanticArtifact, 'propKind' | 'catalogId'>): boolean =>
  a.catalogId === 'upright_piano' || a.catalogId === 'piano' || a.propKind === 'piano' || a.propKind === 'upright_piano';

export const isGramophoneArtifact = (a: SemanticArtifact): boolean =>
  a.station?.kind === 'gramophone' || a.catalogId === 'gramophone';

export const isShelfArtifact = (a: SemanticArtifact): boolean =>
  a.station?.kind === 'lectern' || a.station?.kind === 'bookshelf' || a.catalogId === 'lectern' || a.catalogId === 'bookshelf' || a.catalogId === 'library_bookshelf';

export const isArchiveDeskArtifact = (a: SemanticArtifact): boolean =>
  a.station?.kind === 'archive_desk' || a.catalogId === 'archive_desk';

export const isSmelterArtifact = (a: SemanticArtifact): boolean =>
  a.station?.kind === 'smelter' || a.catalogId === 'cooking_stove' || a.catalogId === 'smelter';

export const isWorkbenchArtifact = (a: SemanticArtifact): boolean =>
  a.station?.kind === 'workbench' || a.catalogId === 'craft_workbench' || a.catalogId === 'workbench';

// ---------- Command types ----------

export interface WorldArtifactActionCommand {
  type: 'artifact_action';
  actorId?: string;
  artifactId: string;
  action: WorldArtifactActionId;
  speech?: string;
  /** Claim-by-Receipt: redeem only this output batch. */
  batchId?: string;
  attachedClaim?: SignedClaim;
  phrase?: string;
  slot?: 'input' | 'fuel' | 'output';
  itemId?: string;
  qty?: number;
  recipeId?: string;
  count?: number;
  slotIndex?: number;
  targetSlotIndex?: number;
  sourceSlotIndex?: number;
  backpackSlotIndex?: number;
}

export type WorldCommand =
  | { type: 'create_artifact'; actorId?: string; draft: CreateArtifactInput }
  | {
      type: 'mutate_artifact';
      actorId?: string;
      artifactId: string;
      actionVerb: string;
      newStateText: string;
      activityKind?: string;
      microGeo?: SemanticArtifact['microGeo'];
      attachedClaim?: SignedClaim;
    }
  | WorldArtifactActionCommand
  | { type: 'transfer_artifact'; actorId?: string; artifactId: string; targetKind: ArtifactParentKind; targetId: string; pos?: Vec3 }
  | { type: 'dismantle_artifact'; actorId?: string; artifactId: string }
  | { type: 'damage_artifact'; actorId?: string; artifactId: string; toolItemId?: string; eventId?: string }
  | { type: 'repair_artifact'; actorId?: string; artifactId: string; itemId: string; eventId?: string }
  | { type: 'name_landmark'; actorId?: string; landmarkId: string; name: string }
  | { type: 'speak'; actorId?: string; text: string; channel: 'proximity' | 'chunk'; targetActorId?: string }
  | { type: 'move_to'; actorId?: string; x: number; z: number };

export interface WorldCommandSnapshot {
  artifacts: readonly SemanticArtifact[];
  landmarks?: readonly SemanticLandmark[];
}

export interface WorldActorContext {
  actorPeerId: PeerId;
  actorId?: string;
  actorName?: string;
  /** Flat actor position used for the unified reach gate. */
  pos?: { x: number; z: number };
  inventory?: ActorInventory;
  attachedClaim?: SignedClaim;
  holderPositiveTrust?: ReadonlySet<PeerId>;
  /** Optional per-holder trust lookup (used when the holder varies by artifact). */
  trustOf?: (holderPeerId: PeerId) => ReadonlySet<PeerId> | undefined;
  /** Optional claim lookup by artifact (e.g. browser exchange or daemon claim ledger). */
  claimFor?: (artifact: SemanticArtifact) => SignedClaim | undefined;
  now: number;
  lastMutateAt?: number;
  lastDamageAt?: number;
  mutateCooldownMs?: number;
  damageCooldownMs?: number;
  copy?: ProductionCopy;
}

export type WorldActionHandlerId = ArtifactActionId | TraitActionId | 'mutate_artifact' | 'create_artifact' | 'transfer_artifact' | 'dismantle_artifact' | 'damage_artifact' | 'repair_artifact' | 'name_landmark' | 'speak' | 'move_to';

export interface WorldCommandValidation {
  ok: boolean;
  code?: CommandErrorCode;
  /** Legacy-compatible detail (e.g. `access_denied:holder_only`, `too_far`, availability reason). */
  reason?: string;
  artifact?: SemanticArtifact;
  landmark?: SemanticLandmark;
  distanceM?: number;
  requiredRadiusM?: number;
  handler?: WorldActionHandlerId;
  batch?: ClaimableOutput | null;
  cooldownRemainingMs?: number;
  /** P6.2: concrete materials missing for this command, so adapters can say what is short. */
  missingItems?: readonly { itemId: string; qty: number }[];
  created?: SemanticArtifact;
}

export interface WorldCommandOutcome extends WorldCommandValidation {
  /** True when the core applied the effect itself (production kernel or pure trait handler). */
  applied?: boolean;
  changed?: boolean;
  /** Post-action artifact (pure handlers / production kernel). */
  artifact?: SemanticArtifact;
  inventory?: ActorInventory;
  result?: ArtifactActionResult;
  receipt?: string;
  /** Extra adapter hints (e.g. localized play phrase, lamp lit state). */
  detail?: Record<string, unknown>;
}

// ---------- Trait handlers ----------

export interface TraitHandlerResult {
  artifact: SemanticArtifact;
  changed: boolean;
  receipt?: string;
  detail?: Record<string, unknown>;
}

export interface TraitHandler {
  id: TraitActionId;
  kind: 'pure' | 'adapter' | 'ui';
  matches: (artifact: SemanticArtifact) => boolean;
  validate?: (artifact: SemanticArtifact, cmd: WorldArtifactActionCommand, ctx: WorldActorContext) => { ok: true } | { ok: false; code: CommandErrorCode; reason?: string };
  apply?: (artifact: SemanticArtifact, cmd: WorldArtifactActionCommand, ctx: WorldActorContext) => TraitHandlerResult | { error: string; reason?: string };
}

const withActorStamp = (artifact: SemanticArtifact, ctx: WorldActorContext, patch: Partial<SemanticArtifact>): SemanticArtifact => ({
  ...artifact,
  ...patch,
  lastMutatedAt: ctx.now,
  ...(ctx.actorName ? { lastActorName: escapeUntrustedWorldText(ctx.actorName, 24) } : {}),
});

export const TRAIT_ACTION_HANDLERS: Readonly<Record<TraitActionId, TraitHandler>> = {
  toggle_lamp: {
    id: 'toggle_lamp',
    kind: 'pure',
    matches: isLampArtifact,
    apply: (artifact, _cmd, ctx) => {
      const nextLit = artifact.activityKind === 'off' || artifact.stateText === 'off';
      const updated = withActorStamp(artifact, ctx, {
        activityKind: nextLit ? 'lit' : 'off',
        stateText: nextLit ? 'lit' : 'off',
        lastActionVerb: nextLit ? 'light' : 'dim',
      });
      return { artifact: updated, changed: true, detail: { lit: nextLit } };
    },
  },
  wish_fountain: {
    id: 'wish_fountain',
    kind: 'pure',
    matches: isFountainArtifact,
    apply: (artifact, _cmd, ctx) => ({
      artifact: withActorStamp(artifact, ctx, {
        lastActionVerb: 'wish',
        stateText: 'Made a wish at the plaza fountain',
      }),
      changed: true,
    }),
  },
  play_piano: {
    id: 'play_piano',
    kind: 'pure',
    matches: isPianoArtifact,
    apply: (artifact, cmd, ctx) => {
      const phrase = escapeUntrustedWorldText(String(cmd.phrase ?? 'C4 E4 G4 C5'), 80) || 'C4 E4 G4 C5';
      return {
        artifact: withActorStamp(artifact, ctx, {
          activityKind: 'music',
          lastActionVerb: 'play',
          stateText: `Played on the street piano: ${phrase}`.slice(0, MAX_ARTIFACT_STATE),
        }),
        changed: true,
        detail: { phrase },
      };
    },
  },
  gramophone_toggle: {
    id: 'gramophone_toggle',
    kind: 'pure',
    matches: isGramophoneArtifact,
    validate: (artifact) => {
      if (artifact.station?.kind !== 'gramophone' || !artifact.station.gramophone.disc) {
        return { ok: false, code: CommandErrorCode.LOCKED_PRECONDITION, reason: 'gramophone_empty' };
      }
      return { ok: true };
    },
    apply: (artifact, _cmd, ctx) => {
      if (artifact.station?.kind !== 'gramophone') return { error: 'not_gramophone', reason: 'not_gramophone' };
      const g = artifact.station.gramophone;
      const view = evaluateGramophoneState(g, ctx.now);
      const playing = !view.isPlaying;
      const updated = withActorStamp(artifact, ctx, {
        station: { kind: 'gramophone', gramophone: { ...g, playing, startedAt: playing ? ctx.now - view.offsetSec * 1000 : null } },
        lastActionVerb: playing ? 'play' : 'pause',
      });
      return { artifact: updated, changed: true, detail: { playing } };
    },
  },
  gramophone_insert: {
    id: 'gramophone_insert',
    kind: 'adapter',
    matches: isGramophoneArtifact,
    validate: (artifact, cmd, ctx) => {
      if (artifact.station?.kind !== 'gramophone') return { ok: true };
      if (artifact.station.gramophone.disc) return { ok: false, code: CommandErrorCode.LOCKED_PRECONDITION, reason: 'gramophone_occupied' };
      const slot = ctx.inventory?.slots[Number(cmd.slotIndex ?? 0)];
      if (!slot || slot.kind !== 'item' || slot.itemId !== 'disc_relic' || !slot.relic || slot.relic.kind !== 'midi') {
        return { ok: false, code: CommandErrorCode.LOCKED_PRECONDITION, reason: 'need_midi_disc' };
      }
      return { ok: true };
    },
  },
  gramophone_eject: {
    id: 'gramophone_eject',
    kind: 'adapter',
    matches: isGramophoneArtifact,
    validate: (artifact) => {
      if (artifact.station?.kind !== 'gramophone' || !artifact.station.gramophone.disc) {
        return { ok: false, code: CommandErrorCode.LOCKED_PRECONDITION, reason: 'gramophone_empty' };
      }
      return { ok: true };
    },
  },
  shelf_insert: {
    id: 'shelf_insert',
    kind: 'adapter',
    matches: isShelfArtifact,
    validate: (artifact, cmd, ctx) => {
      const slot = ctx.inventory?.slots[Number(cmd.backpackSlotIndex ?? cmd.slotIndex ?? 0)];
      if (!slot || slot.kind !== 'item' || !slot.relic) {
        return { ok: false, code: CommandErrorCode.LOCKED_PRECONDITION, reason: 'need_relic' };
      }
      if (artifact.station?.kind === 'lectern') {
        if (slot.itemId === 'disc_relic') return { ok: false, code: CommandErrorCode.LOCKED_PRECONDITION, reason: 'lectern_rejects_disc' };
        if (artifact.station.lectern.relic) return { ok: false, code: CommandErrorCode.LOCKED_PRECONDITION, reason: 'lectern_occupied' };
      } else if (artifact.station?.kind === 'bookshelf') {
        const slots = artifact.station.bookshelf.slots;
        if (slots.length === 0 || slots.every((s) => s !== null)) {
          return { ok: false, code: CommandErrorCode.LOCKED_PRECONDITION, reason: 'shelf_full' };
        }
      }
      return { ok: true };
    },
  },
  shelf_take: {
    id: 'shelf_take',
    kind: 'adapter',
    matches: isShelfArtifact,
    validate: (artifact, cmd) => {
      if (artifact.station?.kind === 'lectern') {
        return artifact.station.lectern.relic
          ? { ok: true }
          : { ok: false, code: CommandErrorCode.LOCKED_PRECONDITION, reason: 'slot_empty' };
      }
      if (artifact.station?.kind === 'bookshelf') {
        const idx = Number(cmd.sourceSlotIndex ?? 0);
        return artifact.station.bookshelf.slots[idx] != null
          ? { ok: true }
          : { ok: false, code: CommandErrorCode.LOCKED_PRECONDITION, reason: 'slot_empty' };
      }
      return { ok: false, code: CommandErrorCode.LOCKED_PRECONDITION, reason: 'not_shelf' };
    },
  },
  station_insert: {
    id: 'station_insert',
    kind: 'adapter',
    matches: isSmelterArtifact,
    validate: (artifact, cmd, ctx) => {
      if (!isSmelterArtifact(artifact)) return { ok: false, code: CommandErrorCode.INVALID_STATE, reason: 'not_smelter' };
      const itemId = String(cmd.itemId ?? '');
      const qty = Math.max(1, Math.floor(Number(cmd.qty ?? 1)));
      if (!itemId) return { ok: false, code: CommandErrorCode.INVALID_ARGUMENT, reason: 'invalid_item' };
      if (ctx.inventory && !ctx.inventory.slots.some((s) => s?.kind === 'item' && s.itemId === itemId && s.qty >= qty)) {
        return { ok: false, code: CommandErrorCode.LOCKED_PRECONDITION, reason: 'missing_item' };
      }
      return { ok: true };
    },
  },
  station_take: {
    id: 'station_take',
    kind: 'adapter',
    matches: isSmelterArtifact,
    validate: (artifact, cmd) => {
      if (!isSmelterArtifact(artifact)) return { ok: false, code: CommandErrorCode.INVALID_STATE, reason: 'not_smelter' };
      const slot = cmd.slot === 'input' || cmd.slot === 'fuel' || cmd.slot === 'output' ? cmd.slot : 'output';
      if (slot === 'output' || !artifact.station || artifact.station.kind !== 'smelter') return { ok: true };
      const stack = artifact.station.smelter[slot];
      if (stack) return { ok: true };
      // A station may be lazily built from its catalog; an empty slot stays locked.
      return { ok: false, code: CommandErrorCode.LOCKED_PRECONDITION, reason: 'empty_slot' };
    },
  },
  craft_recipe: {
    id: 'craft_recipe',
    kind: 'adapter',
    matches: isWorkbenchArtifact,
    validate: (artifact) => isWorkbenchArtifact(artifact)
      ? { ok: true }
      : { ok: false, code: CommandErrorCode.INVALID_STATE, reason: 'not_workbench' },
  },
  archive_desk_open: {
    id: 'archive_desk_open',
    kind: 'ui',
    matches: isArchiveDeskArtifact,
  },
};

// ---------- Validation helpers ----------

const fail = (
  code: CommandErrorCode,
  reason: string,
  extra: Partial<WorldCommandValidation> = {},
): WorldCommandValidation => ({ ok: false, code, reason, ...extra });

const distanceOf = (artifact: SemanticArtifact, ctx: WorldActorContext): number | undefined => {
  if (!artifact.pos || !ctx.pos) return undefined;
  return Math.hypot(artifact.pos.x - ctx.pos.x, artifact.pos.z - ctx.pos.z);
};

const accessContextFor = (artifact: SemanticArtifact, ctx: WorldActorContext, explicitClaim?: SignedClaim): ArtifactAccessContext => ({
  actorPeerId: ctx.actorPeerId,
  ...((explicitClaim ?? ctx.attachedClaim ?? ctx.claimFor?.(artifact)) ? { attachedClaim: explicitClaim ?? ctx.attachedClaim ?? ctx.claimFor?.(artifact) } : {}),
  ...((ctx.holderPositiveTrust ?? ctx.trustOf?.(artifact.holderPeerId)) ? { holderPositiveTrust: ctx.holderPositiveTrust ?? ctx.trustOf?.(artifact.holderPeerId) } : {}),
});

const checkArtifactBasics = (
  artifact: SemanticArtifact,
  ctx: WorldActorContext,
  opts: { requireReach?: boolean; attachedClaim?: SignedClaim; skipAccess?: boolean } = {},
): WorldCommandValidation | null => {
  if (artifact.dismantled) return fail(CommandErrorCode.INVALID_STATE, 'artifact_dismantled', { artifact });
  const distanceM = distanceOf(artifact, ctx);
  const requiredRadiusM = resolveInteractionRadius(artifact);
  const ownInventory = artifact.parentKind === 'actor_inventory' && artifact.parentId === ctx.actorPeerId;
  if (opts.requireReach !== false && !ownInventory && distanceM !== undefined && distanceM > requiredRadiusM) {
    return fail(CommandErrorCode.OUT_OF_RANGE, 'too_far', { artifact, distanceM, requiredRadiusM });
  }
  if (!opts.skipAccess) {
    const accessError = artifactAccessError(artifact, accessContextFor(artifact, ctx, opts.attachedClaim), ctx.now);
    if (accessError) return fail(CommandErrorCode.ACCESS_DENIED, accessError, { artifact, distanceM, requiredRadiusM });
  }
  return null;
};

const checkConstraint = (
  artifact: SemanticArtifact,
  ctx: WorldActorContext,
  targetPos: Vec3 | undefined,
  attachedClaim?: SignedClaim,
): WorldCommandValidation | null => {
  if (!artifact.constraint || artifact.constraint.kind === 'none') return null;
  const pos = targetPos ?? artifact.pos;
  if (!pos) return null;
  const holderPos = artifact.holderPeerId === ctx.actorPeerId && ctx.pos ? { x: ctx.pos.x, y: 0, z: ctx.pos.z } : artifact.pos;
  const verdict = evaluateConstraint(artifact.constraint, pos, holderPos, ctx.now, attachedClaim ?? ctx.attachedClaim ?? ctx.claimFor?.(artifact));
  if (verdict.status === 'violated') {
    return fail(CommandErrorCode.CONSTRAINT_FAILED, `constraint_violated:${artifact.constraint.kind}`, { artifact });
  }
  return null;
};

// ---------- The single validation pipeline ----------

export const validateWorldCommand = (
  snapshot: WorldCommandSnapshot,
  ctx: WorldActorContext,
  cmd: WorldCommand,
): WorldCommandValidation => {
  const findArtifact = (id: string) => snapshot.artifacts.find((a) => a.artifactId === id) ?? null;
  const now = ctx.now;

  switch (cmd.type) {
    case 'create_artifact': {
      if (cmd.draft.creatorPeerId !== ctx.actorPeerId) {
        return fail(CommandErrorCode.ACCESS_DENIED, 'access_denied:creator_mismatch');
      }
      const created = validateAndCreateArtifact(cmd.draft, snapshot.artifacts);
      if (!created.ok) {
        const error = created.error;
        const code = error.startsWith('mount_cap') || error.startsWith('constraint_ttl')
          ? CommandErrorCode.LOCKED_PRECONDITION
          : CommandErrorCode.INVALID_ARGUMENT;
        return { ok: false, code, reason: error };
      }
      return { ok: true, created: created.artifact, handler: 'create_artifact' };
    }
    case 'mutate_artifact': {
      const artifact = findArtifact(cmd.artifactId);
      if (!artifact) return fail(CommandErrorCode.NOT_FOUND, 'artifact_not_found');
      const basic = checkArtifactBasics(artifact, ctx, { attachedClaim: cmd.attachedClaim });
      if (basic) return basic;
      const constraint = checkConstraint(artifact, ctx, artifact.pos, cmd.attachedClaim);
      if (constraint) return constraint;
      const cooldown = ctx.mutateCooldownMs ?? ARTIFACT_MUTATE_COOLDOWN_MS;
      const remaining = artifact.lastMutatedAt + cooldown - now;
      if (artifact.lastMutatedAt > 0 && remaining > 0) {
        return fail(CommandErrorCode.ON_COOLDOWN, 'mutate_cooldown', { artifact, cooldownRemainingMs: remaining });
      }
      if (cmd.microGeo !== undefined) {
        const geo = validateMicroGeometry(cmd.microGeo);
        if (!geo.ok) return fail(CommandErrorCode.INVALID_ARGUMENT, geo.error, { artifact });
      }
      return { ok: true, artifact, handler: 'mutate_artifact', distanceM: distanceOf(artifact, ctx), requiredRadiusM: resolveInteractionRadius(artifact) };
    }
    case 'artifact_action': {
      const artifact = findArtifact(cmd.artifactId);
      if (!artifact) return fail(CommandErrorCode.NOT_FOUND, 'artifact_not_found');
      if (!isWorldArtifactActionId(cmd.action)) return fail(CommandErrorCode.INVALID_ARGUMENT, 'invalid_artifact_action');
      const basic = checkArtifactBasics(artifact, ctx, { attachedClaim: cmd.attachedClaim });
      if (basic) return basic;
      const constraint = checkConstraint(artifact, ctx, artifact.pos, cmd.attachedClaim);
      if (constraint) return constraint;
      const base = {
        ok: true as const,
        artifact,
        distanceM: distanceOf(artifact, ctx),
        requiredRadiusM: resolveInteractionRadius(artifact),
      };
      if (isArtifactActionId(cmd.action)) {
        const inventory = ctx.inventory ?? emptyInventory();
        const availability = actionAvailability(cmd.action, artifact, inventory, now, ctx.copy);
        if (!availability.available) {
          return fail(CommandErrorCode.LOCKED_PRECONDITION, availability.reason ?? 'not_available', {
            artifact: base.artifact, distanceM: base.distanceM, requiredRadiusM: base.requiredRadiusM,
          });
        }
        if (cmd.action === 'take_output') {
          const batch = claimableOutputOf(artifact, now);
          if (!batch) {
            return fail(CommandErrorCode.LOCKED_PRECONDITION, 'nothing_to_take', {
              artifact: base.artifact, distanceM: base.distanceM, requiredRadiusM: base.requiredRadiusM, batch: null,
            });
          }
          if (cmd.batchId !== undefined && cmd.batchId !== batch.batchId) {
            return fail(CommandErrorCode.LOCKED_PRECONDITION, 'batch_changed', {
              artifact: base.artifact, distanceM: base.distanceM, requiredRadiusM: base.requiredRadiusM, batch,
            });
          }
          return { ...base, handler: cmd.action, batch };
        }
        return { ...base, handler: cmd.action };
      }
      const handler = TRAIT_ACTION_HANDLERS[cmd.action];
      if (!handler.matches(artifact)) {
        return fail(CommandErrorCode.NOT_FOUND, 'artifact_kind_mismatch', {
          artifact: base.artifact, distanceM: base.distanceM, requiredRadiusM: base.requiredRadiusM,
        });
      }
      const extra = handler.validate?.(artifact, cmd, ctx);
      if (extra && !extra.ok) {
        const missingItems = extra.reason === 'missing_item' && cmd.itemId
          ? [{ itemId: cmd.itemId, qty: Math.max(1, Math.floor(Number(cmd.qty ?? 1))) }]
          : extra.reason === 'need_midi_disc'
            ? [{ itemId: 'disc_relic', qty: 1 }]
            : undefined;
        return fail(extra.code, extra.reason ?? cmd.action, {
          artifact: base.artifact, distanceM: base.distanceM, requiredRadiusM: base.requiredRadiusM,
          ...(missingItems ? { missingItems } : {}),
        });
      }
      return { ...base, handler: cmd.action };
    }
    case 'damage_artifact': {
      const artifact = findArtifact(cmd.artifactId);
      if (!artifact) return fail(CommandErrorCode.NOT_FOUND, 'artifact_not_found');
      const basic = checkArtifactBasics(artifact, ctx);
      if (basic) return basic;
      const cooldown = ctx.damageCooldownMs ?? DAMAGE_COOLDOWN_MS;
      const remaining = (ctx.lastDamageAt ?? 0) + cooldown - now;
      if (ctx.lastDamageAt !== undefined && ctx.lastDamageAt > 0 && remaining > 0) {
        return fail(CommandErrorCode.ON_COOLDOWN, 'damage_cooldown', { artifact, cooldownRemainingMs: remaining });
      }
      return { ok: true, artifact, handler: 'damage_artifact', distanceM: distanceOf(artifact, ctx), requiredRadiusM: resolveInteractionRadius(artifact) };
    }
    case 'repair_artifact': {
      const artifact = findArtifact(cmd.artifactId);
      if (!artifact) return fail(CommandErrorCode.NOT_FOUND, 'artifact_not_found');
      const basic = checkArtifactBasics(artifact, ctx);
      if (basic) return basic;
      const physics = resolveArtifactPhysics(artifact);
      if (artifact.dismantled || physics.durability <= 0) return fail(CommandErrorCode.INVALID_STATE, 'artifact_destroyed', { artifact });
      if (!['timber', 'stone', 'iron_ingot'].includes(cmd.itemId)) {
        return fail(CommandErrorCode.LOCKED_PRECONDITION, 'invalid_repair_material', { artifact });
      }
      if (physics.durability >= physics.maxDurability) return fail(CommandErrorCode.LOCKED_PRECONDITION, 'already_repaired', { artifact });
      if (ctx.inventory && !ctx.inventory.slots.some((s) => s?.kind === 'item' && s.itemId === cmd.itemId && s.qty > 0)) {
        return fail(CommandErrorCode.LOCKED_PRECONDITION, 'missing_item', { artifact, missingItems: [{ itemId: cmd.itemId, qty: 1 }] });
      }
      return { ok: true, artifact, handler: 'repair_artifact', distanceM: distanceOf(artifact, ctx), requiredRadiusM: resolveInteractionRadius(artifact) };
    }
    case 'transfer_artifact': {
      const artifact = findArtifact(cmd.artifactId);
      if (!artifact) return fail(CommandErrorCode.NOT_FOUND, 'artifact_not_found');
      if (artifact.dismantled) return fail(CommandErrorCode.INVALID_STATE, 'artifact_dismantled', { artifact });
      if (!canMoveArtifact(artifact, ctx.actorPeerId)) {
        return fail(CommandErrorCode.ACCESS_DENIED, `access_denied:${artifact.accessRule}`, { artifact });
      }
      if (!artifact.portable) return fail(CommandErrorCode.LOCKED_PRECONDITION, 'artifact_not_portable', { artifact });
      if (!['prop', 'chunk_ground', 'actor_inventory'].includes(cmd.targetKind)) {
        return fail(CommandErrorCode.INVALID_ARGUMENT, 'invalid_parent_kind', { artifact });
      }
      if (cmd.targetKind === 'chunk_ground' && !cmd.pos) return fail(CommandErrorCode.INVALID_ARGUMENT, 'pos_required', { artifact });
      const distanceM = distanceOf(artifact, ctx);
      const requiredRadiusM = resolveInteractionRadius(artifact);
      if (cmd.targetKind === 'actor_inventory' && distanceM !== undefined && distanceM > requiredRadiusM) {
        return fail(CommandErrorCode.OUT_OF_RANGE, 'too_far', { artifact, distanceM, requiredRadiusM });
      }
      const constraint = checkConstraint(artifact, ctx, cmd.targetKind === 'chunk_ground' ? cmd.pos : undefined);
      if (constraint) return constraint;
      return { ok: true, artifact, handler: 'transfer_artifact', distanceM, requiredRadiusM };
    }
    case 'dismantle_artifact': {
      const artifact = findArtifact(cmd.artifactId);
      if (!artifact) return fail(CommandErrorCode.NOT_FOUND, 'artifact_not_found');
      if (artifact.creatorPeerId !== ctx.actorPeerId && artifact.holderPeerId !== ctx.actorPeerId) {
        return fail(CommandErrorCode.ACCESS_DENIED, 'access_denied:not_owner', { artifact });
      }
      if (artifact.dismantled) return fail(CommandErrorCode.INVALID_STATE, 'artifact_dismantled', { artifact });
      return { ok: true, artifact, handler: 'dismantle_artifact', distanceM: distanceOf(artifact, ctx), requiredRadiusM: resolveInteractionRadius(artifact) };
    }
    case 'name_landmark': {
      const landmark = snapshot.landmarks?.find((l) => l.id === cmd.landmarkId) ?? null;
      if (!landmark) return fail(CommandErrorCode.NOT_FOUND, 'landmark_not_found');
      if (landmark.status === 'destroyed') return fail(CommandErrorCode.INVALID_STATE, 'landmark_destroyed', { landmark });
      const name = escapeUntrustedWorldText(cmd.name, 32);
      if (!name) return fail(CommandErrorCode.INVALID_ARGUMENT, 'empty_landmark_name', { landmark });
      return { ok: true, landmark, handler: 'name_landmark' };
    }
    case 'speak': {
      if (cmd.channel !== 'proximity' && cmd.channel !== 'chunk') return fail(CommandErrorCode.INVALID_ARGUMENT, 'invalid_channel');
      const text = cleanAgentSpeech(cmd.text, MAX_CHAT_LENGTH);
      if (!text) return fail(CommandErrorCode.INVALID_ARGUMENT, 'empty_text');
      return { ok: true, handler: 'speak' };
    }
    case 'move_to': {
      if (!Number.isFinite(cmd.x) || !Number.isFinite(cmd.z) || Math.abs(cmd.x) > 850 || Math.abs(cmd.z) > 850) {
        return fail(CommandErrorCode.INVALID_ARGUMENT, 'invalid_coordinates');
      }
      return { ok: true, handler: 'move_to' };
    }
    default:
      return fail(CommandErrorCode.INVALID_ARGUMENT, 'invalid_command');
  }
};

/**
 * Validate then apply the core-owned part of the command.
 * Production actions and pure trait handlers are applied here; adapter-backed trait
 * handlers (gramophone insert/eject, shelf, smelter, workbench, archive UI) stop at
 * validation and return `applied: false` so the adapter performs its resource effect.
 */
export const executeWorldCommand = (
  snapshot: WorldCommandSnapshot,
  ctx: WorldActorContext,
  cmd: WorldCommand,
): WorldCommandOutcome => {
  const verdict = validateWorldCommand(snapshot, ctx, cmd);
  if (!verdict.ok) return verdict;
  if (cmd.type !== 'artifact_action' || !verdict.artifact) return { ...verdict, applied: false };

  const artifact = verdict.artifact;
  if (isArtifactActionId(cmd.action)) {
    const opts: ApplyArtifactActionOptions = {
      actorPeerId: ctx.actorPeerId,
      ...(ctx.actorName ? { actorName: ctx.actorName } : {}),
      ...(cmd.speech ? { speech: cmd.speech } : {}),
      ...(cmd.batchId !== undefined ? { batchId: cmd.batchId } : {}),
      ...(ctx.copy ? { copy: ctx.copy } : {}),
    };
    const result = applyArtifactAction(artifact, ctx.inventory ?? emptyInventory(), cmd.action, ctx.now, opts);
    if (!result.ok) {
      return { ...verdict, ok: false, code: CommandErrorCode.LOCKED_PRECONDITION, reason: result.reason ?? result.error ?? 'not_available', result };
    }
    return {
      ...verdict,
      applied: Boolean(result.changed),
      changed: Boolean(result.changed),
      artifact: result.artifact,
      inventory: result.inventory,
      result,
      ...(result.receipt ? { receipt: result.receipt } : {}),
    };
  }

  const handler = TRAIT_ACTION_HANDLERS[cmd.action];
  if (handler.kind !== 'pure' || !handler.apply) return { ...verdict, applied: false };
  const applied = handler.apply(artifact, cmd, ctx);
  if ('error' in applied) {
    return { ...verdict, ok: false, code: CommandErrorCode.LOCKED_PRECONDITION, reason: applied.reason ?? applied.error };
  }
  return {
    ...verdict,
    applied: applied.changed,
    changed: applied.changed,
    artifact: applied.artifact,
    inventory: ctx.inventory,
    ...(applied.receipt ? { receipt: applied.receipt } : {}),
    ...(applied.detail ? { detail: applied.detail } : {}),
  };
};

/** Convenience wrapper: resolve a trait handler's current artifact directly (for UI tests). */
export const resolveArtifactTraitAction = (
  artifact: SemanticArtifact,
  action: TraitActionId,
): TraitHandler | null => {
  const handler = TRAIT_ACTION_HANDLERS[action];
  return handler.matches(artifact) ? handler : null;
};
