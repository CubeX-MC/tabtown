import type { PeerId } from '../adapters/index.js';
import { cleanAgentSpeech } from './speech.js';
import {
  makeOutputBatchId,
  outputClaimWinnerFor,
  type ArtifactOutputClaimWinner,
} from './artifactClaims.js';
import {
  addSlotToInventory,
  BACKPACK_SLOTS,
  consumeItemCount,
  countItemInInventory,
  ITEM_SPECS,
  isItemId,
  type ActorInventory,
  type ItemId,
} from './items.js';
import {
  evaluateSmelterState,
  insertSmelterSlot,
  resolveArtifactStation,
  settleArtifactStation,
  type ArtifactStationState,
  type StationSmelterState,
} from './stations.js';
import { escapeUntrustedWorldText, MAX_ARTIFACT_STATE } from './v2_1.js';
import type { SemanticArtifact } from './v2_1.js';
import {
  artifactCapabilityTags,
  normalizeArtifactTraits,
  resolveArtifactTraits,
  ARTIFACT_STORE_CAPACITY,
  ARTIFACT_STORE_MAX_SLOTS,
  type ArtifactProductionState,
  type ArtifactTrait,
  type ArtifactTraitStack,
} from './traits.js';

/**
 * Built-in deterministic production / container / signboard kernel.
 * Pure, zero-DOM, shared by browser and daemon: both must call the same
 * `applyArtifactAction` and commit its returned artifact + inventory atomically.
 *
 * User-facing text is never hardcoded to one language: `ProductionCopy` carries the
 * English default used by headless runtimes, and browser callers inject localized
 * copy (see `src/agent/artifactText.ts`). `stateText` stays a compact protocol
 * string derived from the same copy.
 */
export const ARTIFACT_ACTION_IDS = [
  'bake_bread',
  'warm_up',
  'add_fuel',
  'take_output',
  'store_item',
  'take_item',
  'read_sign',
  'leave_message',
] as const;

export type ArtifactActionId = (typeof ARTIFACT_ACTION_IDS)[number];

export const isArtifactActionId = (v: unknown): v is ArtifactActionId =>
  typeof v === 'string' && (ARTIFACT_ACTION_IDS as readonly string[]).includes(v);

export const BAKE_BREAD_RECIPE = {
  input: { itemId: 'flour', qty: 1 } as const,
  output: { itemId: 'bread', qty: 1 } as const,
  /** Visual "oven working" envelope; the product is deterministic on action. */
  workMs: 6_000,
  cooldownMs: 2_500,
} as const;

export const BAKE_BREAD_TRAITS: readonly ArtifactTrait[] = ['cooking_surface', 'heat_source'];
export const STORE_CAPACITY = ARTIFACT_STORE_CAPACITY;

/** Built-in trait -> action rules. A cooking surface only unlocks baking with a heat source. */
export const BUILTIN_TRAIT_AFFORDANCES: Readonly<Record<ArtifactTrait, readonly ArtifactActionId[]>> = {
  heat_source: ['warm_up', 'add_fuel'],
  cooking_surface: ['bake_bread'],
  container: ['store_item', 'take_item'],
  signboard: ['read_sign', 'leave_message'],
};

/** A composite rule: `cooking_surface + heat_source` is the only way to unlock `bake_bread`. */
export const ARTIFACT_ACTION_REQUIREMENTS: Readonly<Record<ArtifactActionId, readonly ArtifactTrait[]>> = {
  bake_bread: BAKE_BREAD_TRAITS,
  warm_up: ['heat_source'],
  add_fuel: ['heat_source'],
  take_output: [],
  store_item: ['container'],
  take_item: ['container'],
  read_sign: ['signboard'],
  leave_message: ['signboard'],
};

/** Localized text contract for the deterministic artifact kernel. */
export interface ProductionCopy {
  itemLabel: (itemId: ItemId) => string;
  state: {
    dismantled: string;
    needsTraits: (traits: string) => string;
    coolingDown: (seconds: number) => string;
    surfaceOccupied: (item: string, qty: number) => string;
    surfaceFull: (item: string, qty: number) => string;
    needsFlour: (qty: number, have: number) => string;
    smelterBusy: (item: string) => string;
    needsFuel: (have: number) => string;
    chamberOccupied: (item: string, qty: number) => string;
    chamberFull: string;
    nothingToTake: string;
    backpackFull: (item: string, qty: number) => string;
    needStorable: (have: number) => string;
    containerFull: (total: number, capacity: number) => string;
    containerSlotsFull: string;
    containerEmpty: string;
    needMessage: string;
    /** Shown when a claim targets an output batch that has already been replaced/consumed. */
    batchChanged?: string;
    unknownAction: string;
  };
  cost: {
    flour: (qty: number) => string;
    stack: (label: string, qty: number) => string;
    none: string;
    item: string;
    message: string;
  };
  yield: {
    warm: string;
    read: string;
    fuel: string;
    store: string;
    take: (item: string, qty: number) => string;
    message: string;
  };
  stateText: {
    baked: (item: string, qty: number) => string;
    surfaceCleared: string;
    fuelAdded: (label: string) => string;
    stored: (label: string) => string;
    withdrew: (label: string, qty: number) => string;
    message: (text: string) => string;
  };
  receipt: {
    baked: (item: string, qty: number) => string;
    took: (item: string, qty: number) => string;
    fuelAdded: (label: string) => string;
    stored: (label: string, artifactName: string) => string;
    withdrew: (label: string, qty: number) => string;
    messageLeft: (artifactName: string) => string;
    messageRead: (text: string) => string;
    warmed: (artifactName: string) => string;
  };
}

export const DEFAULT_PRODUCTION_COPY: ProductionCopy = {
  itemLabel: (itemId) => ITEM_SPECS[itemId].label,
  state: {
    dismantled: 'This object has been dismantled',
    needsTraits: (traits) => `Requires traits: ${traits}`,
    coolingDown: (seconds) => `Cooling down (${seconds}s left)`,
    surfaceOccupied: (item, qty) => `Surface already holds ${item} x${qty}; take it first`,
    surfaceFull: (item, qty) => `Surface is full (${item} x${qty}); take it first`,
    needsFlour: (qty, have) => `Requires Flour x${qty} (backpack: ${have})`,
    smelterBusy: (item) => `Stove is busy processing ${item}; wait for it or take it first`,
    needsFuel: (have) => `Requires fuel x1 (backpack: ${have}); usable: Timber/Stick/Charcoal`,
    chamberOccupied: (item, qty) => `Hearth already holds ${item} x${qty}; take it first`,
    chamberFull: 'Hearth fuel is full',
    nothingToTake: 'Nothing to take from the surface',
    backpackFull: (item, qty) => `Backpack full; cannot take ${item} x${qty}`,
    needStorable: (have) => `Requires a storable item x1 (backpack: ${have})`,
    containerFull: (total, capacity) => `Container is full (${total}/${capacity})`,
    containerSlotsFull: 'Container slots are full',
    containerEmpty: 'Container is empty',
    needMessage: 'A message is required',
    batchChanged: 'That output batch is no longer available',
    unknownAction: 'Unknown action',
  },
  cost: {
    flour: (qty) => `Flour x${qty}`,
    stack: (label, qty) => `${label} x${qty}`,
    none: 'none',
    item: 'Item x1',
    message: 'A message',
  },
  yield: {
    warm: 'Warm up for a moment',
    read: 'Read the current message',
    fuel: 'Hotter fire',
    store: 'Store in container',
    take: (item, qty) => `${item} x${qty}`,
    message: 'Write to signboard',
  },
  stateText: {
    baked: (item, qty) => `Fresh ${item} x${qty} (surface)`,
    surfaceCleared: 'Surface cleared; ready for new output',
    fuelAdded: (label) => `Added ${label} x1 to the hearth`,
    stored: (label) => `Stored: ${label} x1`,
    withdrew: (label, qty) => `Withdrew: ${label} x${qty}`,
    message: (text) => `Message: ${text}`,
  },
  receipt: {
    baked: (item, qty) => `Baked ${item} x${qty} and placed it on the surface`,
    took: (item, qty) => `Took ${item} x${qty} into the backpack`,
    fuelAdded: (label) => `Added ${label} x1; the fire burns warmer`,
    stored: (label, artifactName) => `Stored ${label} x1 in ${artifactName}`,
    withdrew: (label, qty) => `Took ${label} x${qty} into the backpack`,
    messageLeft: (artifactName) => `Left the message on ${artifactName}`,
    messageRead: (text) => `Read the message: "${text}"`,
    warmed: (artifactName) => `Warmed up beside ${artifactName}`,
  },
};

export const itemLabel = (itemId: ItemId): string => DEFAULT_PRODUCTION_COPY.itemLabel(itemId);

export type ArtifactProductionLike = {
  artifactId?: string;
  name?: string;
  catalogId?: string;
  propKind?: string;
  buildingKind?: string;
  station?: ArtifactStationState;
  traits?: readonly ArtifactTrait[];
  production?: ArtifactProductionState;
  interactionRadius?: number;
  dismantled?: boolean;
  lastMutatedAt?: number;
  stateText?: string;
  activityKind?: string;
};

export interface ArtifactProductionView {
  output: ArtifactTraitStack | null;
  fuel: ArtifactTraitStack | null;
  burning: boolean;
  burningUntil: number;
  baking: boolean;
  progress01: number;
  contents: ArtifactTraitStack[];
  message?: string;
  lastBakedAt?: number;
}

const cloneStack = (s: ArtifactTraitStack | null | undefined): ArtifactTraitStack | null =>
  s ? { itemId: s.itemId, qty: s.qty } : null;

const mergeStack = (current: ArtifactTraitStack | null | undefined, incoming: ArtifactTraitStack): ArtifactTraitStack | 'full' | 'mismatch' => {
  const max = ITEM_SPECS[incoming.itemId]?.maxStack ?? 16;
  if (!current) return incoming.qty > max ? 'full' : { ...incoming };
  if (current.itemId !== incoming.itemId) return 'mismatch';
  if (current.qty + incoming.qty > max) return 'full';
  return { itemId: current.itemId, qty: current.qty + incoming.qty };
};

const smelterOf = (artifact: ArtifactProductionLike): StationSmelterState | null => {
  const station = resolveArtifactStation(artifact, artifact.lastMutatedAt ?? 0);
  return station?.kind === 'smelter' ? station.smelter : null;
};

/**
 * Time-settled fuel for heat sources without a smelter. Every unit is worth `fuelMs`; remaining
 * units are derived from `burningUntil - now` (pure timestamp math, no tick writes), so an expired
 * hearth reads as empty and can be refuelled with any fuel.
 */
const settledFuel = (
  production: ArtifactProductionState,
  now: number,
): { fuel: ArtifactTraitStack | null; burningUntil: number; live: boolean } => {
  const burningUntil = typeof production.burningUntil === 'number' ? production.burningUntil : 0;
  const fuel = production.fuel;
  if (!fuel) return { fuel: null, burningUntil, live: false };
  const unitMs = ITEM_SPECS[fuel.itemId]?.fuelMs ?? 0;
  if (unitMs <= 0 || burningUntil <= now) return { fuel: null, burningUntil, live: false };
  const qty = Math.min(fuel.qty, Math.ceil((burningUntil - now) / unitMs));
  return { fuel: { itemId: fuel.itemId, qty }, burningUntil, live: qty > 0 };
};

/** Pure read model used by prompts, menus and renderers. */
export const artifactProductionView = (artifact: ArtifactProductionLike, now: number): ArtifactProductionView => {
  const production = artifact.production ?? {};
  let output = cloneStack(production.output);
  const settled = settledFuel(production, now);
  let fuel = cloneStack(settled.fuel);
  let burningUntil = settled.burningUntil;
  let progress01 = 0;

  const smelter = smelterOf(artifact);
  if (smelter) {
    const view = evaluateSmelterState(smelter, now);
    output = cloneStack(view.nextState.output);
    fuel = cloneStack(view.nextState.fuel);
    if (view.isBurning) return {
      output,
      fuel,
      burning: true,
      burningUntil: Math.max(burningUntil, now + 1),
      baking: true,
      progress01: view.cookProgress01,
      contents: (production.contents ?? []).map((s) => ({ ...s })),
      ...(production.message !== undefined ? { message: production.message } : {}),
      ...(production.lastBakedAt !== undefined ? { lastBakedAt: production.lastBakedAt } : {}),
    };
  }

  const lastBakedAt = production.lastBakedAt;
  const bakedElapsed = lastBakedAt === undefined ? Infinity : Math.max(0, now - lastBakedAt);
  const baking = artifact.activityKind === 'cook' && lastBakedAt !== undefined && bakedElapsed < BAKE_BREAD_RECIPE.workMs;
  const burning = burningUntil > now;
  if (baking) progress01 = Math.min(1, bakedElapsed / BAKE_BREAD_RECIPE.workMs);

  return {
    output,
    fuel,
    burning: burning || baking,
    burningUntil: Math.max(burningUntil, burning ? now + 1 : 0),
    baking,
    progress01,
    contents: (production.contents ?? []).map((s) => ({ ...s })),
    ...(production.message !== undefined ? { message: production.message } : {}),
    ...(lastBakedAt !== undefined ? { lastBakedAt } : {}),
  };
};

export interface ClaimableOutput {
  batchId: string;
  itemId: ItemId;
  qty: number;
  source: 'station' | 'production';
}

/**
 * Current exclusive output batch with its stable, arrival-order-independent id.
 * Smelter batches are anchored to the deterministic cook completion timestamp
 * (`outputBornAt`); oven/kitchen batches to the persisted `outputBatchId` (or the
 * deterministic bake timestamp when only legacy state exists).
 */
export const claimableOutputOf = (
  artifact: ArtifactProductionLike & { artifactId?: string },
  now: number,
): ClaimableOutput | null => {
  const artifactId = artifact.artifactId ?? 'artifact';
  const production = artifact.production ?? {};
  const smelter = smelterOf(artifact);
  if (smelter) {
    const settled = evaluateSmelterState(smelter, now).nextState;
    if (settled.output) {
      const anchor = settled.outputBornAt ?? production.lastBakedAt ?? 0;
      return {
        batchId: production.outputBatchId && (production.outputBatchId.includes(':smelter:') || !artifact.station)
          ? production.outputBatchId
          : makeOutputBatchId(artifactId, `smelter:${anchor}`),
        itemId: settled.output.itemId,
        qty: settled.output.qty,
        source: 'station',
      };
    }
  }
  // A smelter (explicit or catalog-derived) is the only source of truth; never fall back to the mirror.
  const output = smelter ? null : production.output;
  if (output) {
    return {
      batchId: production.outputBatchId
        ?? makeOutputBatchId(artifactId, `prod:${production.lastBakedAt ?? 0}:${output.itemId}:${output.qty}`),
      itemId: output.itemId,
      qty: output.qty,
      source: 'production',
    };
  }
  return null;
};

/** Rebuild a minimal actor inventory from perception pack slots (for pre-decision availability). */
export const inventoryFromPackSlots = (
  slots: readonly { slotIndex: number; itemId: string; qty: number }[],
): ActorInventory => {
  const capacity = Math.max(BACKPACK_SLOTS, ...slots.map((s) => s.slotIndex + 1));
  const inventory: ActorInventory = { capacity, heldSlot: 0, slots: Array.from({ length: capacity }, () => null) };
  for (const s of slots) {
    if (!isItemId(s.itemId) || s.slotIndex < 0 || s.slotIndex >= capacity) continue;
    inventory.slots[s.slotIndex] = { kind: 'item', itemId: s.itemId, qty: Math.max(1, Math.min(ITEM_SPECS[s.itemId].maxStack, Math.floor(s.qty))) };
  }
  return inventory;
};

export interface ArtifactActionAvailability {
  available: boolean;
  reason?: string;
  cost?: string;
  yield?: string;
}

export const actionRequiresArtifactTraits = (action: ArtifactActionId, artifact: ArtifactProductionLike): boolean => {
  const traits = resolveArtifactTraits(artifact);
  return ARTIFACT_ACTION_REQUIREMENTS[action].every((t) => traits.includes(t));
};

/**
 * First backpack slot a container can hold losslessly: a plain `{ itemId, qty }` stack.
 * Slots carrying bindings, claim refs, labels or relic metadata cannot round-trip through a
 * container's compact stack and are therefore never auto-selected.
 */
const firstStackOf = (inv: ActorInventory): { itemId: ItemId; qty: number; slotIndex: number } | null => {
  for (let i = 0; i < inv.slots.length; i += 1) {
    const slot = inv.slots[i];
    if (slot?.kind !== 'item') continue;
    if (ITEM_SPECS[slot.itemId]?.nonStackable === true) continue;
    if (slot.boundContainerId !== undefined || slot.claimRef !== undefined || slot.relic !== undefined || slot.label !== undefined) continue;
    return { itemId: slot.itemId, qty: slot.qty, slotIndex: i };
  }
  return null;
};

/** Remove one unit from exactly the selected slot (never by item id). */
const takeOneFromSlot = (inv: ActorInventory, slotIndex: number, itemId: ItemId): ActorInventory | null => {
  const slot = inv.slots[slotIndex];
  if (slot?.kind !== 'item' || slot.itemId !== itemId || slot.qty < 1) return null;
  const slots = inv.slots.map((s) => (s ? { ...s } : null));
  const target = slots[slotIndex] as Extract<ActorInventory['slots'][number], { kind: 'item' }>;
  target.qty -= 1;
  if (target.qty <= 0) slots[slotIndex] = null;
  return { ...inv, slots };
};

const firstFuelOf = (inv: ActorInventory): { itemId: ItemId; qty: number } | null => {
  for (const slot of inv.slots) {
    if (slot?.kind === 'item' && (ITEM_SPECS[slot.itemId]?.fuelMs ?? 0) > 0) return { itemId: slot.itemId, qty: slot.qty };
  }
  return null;
};

export const actionAvailability = (
  action: ArtifactActionId,
  artifact: ArtifactProductionLike,
  inventory: ActorInventory,
  now: number,
  copy: ProductionCopy = DEFAULT_PRODUCTION_COPY,
): ArtifactActionAvailability => {
  if (artifact.dismantled) return { available: false, reason: copy.state.dismantled };
  const traits = resolveArtifactTraits(artifact);
  const has = (t: ArtifactTrait) => traits.includes(t);
  const nameOf = (itemId: ItemId) => copy.itemLabel(itemId);

  if (action === 'bake_bread') {
    if (!has('cooking_surface')) return { available: false, reason: copy.state.needsTraits('cooking_surface') };
    if (!has('heat_source')) return { available: false, reason: copy.state.needsTraits('heat_source') };
    const production = artifact.production ?? {};
    const lastBakedAt = production.lastBakedAt;
    if (lastBakedAt !== undefined) {
      const waitMs = BAKE_BREAD_RECIPE.cooldownMs - (now - lastBakedAt);
      if (waitMs > 0) return { available: false, reason: copy.state.coolingDown(Math.ceil(waitMs / 1000)) };
    }
    // Never interrupt a smelter that is already processing ingredients.
    const smelter = smelterOf(artifact);
    if (smelter) {
      const busy = evaluateSmelterState(smelter, now).nextState.input;
      if (busy) return { available: false, reason: copy.state.smelterBusy(nameOf(busy.itemId)) };
    }
    const view = artifactProductionView(artifact, now);
    if (view.output && view.output.itemId !== BAKE_BREAD_RECIPE.output.itemId) {
      return { available: false, reason: copy.state.surfaceOccupied(nameOf(view.output.itemId), view.output.qty) };
    }
    const maxOutput = ITEM_SPECS[BAKE_BREAD_RECIPE.output.itemId].maxStack;
    if (view.output && view.output.qty >= maxOutput) {
      return { available: false, reason: copy.state.surfaceFull(nameOf(BAKE_BREAD_RECIPE.output.itemId), maxOutput) };
    }
    const have = countItemInInventory(inventory, BAKE_BREAD_RECIPE.input.itemId);
    if (have < BAKE_BREAD_RECIPE.input.qty) {
      return {
        available: false,
        reason: copy.state.needsFlour(BAKE_BREAD_RECIPE.input.qty, have),
        cost: copy.cost.flour(BAKE_BREAD_RECIPE.input.qty),
        yield: copy.yield.take(nameOf(BAKE_BREAD_RECIPE.output.itemId), BAKE_BREAD_RECIPE.output.qty),
      };
    }
    return { available: true, cost: copy.cost.flour(BAKE_BREAD_RECIPE.input.qty), yield: copy.yield.take(nameOf(BAKE_BREAD_RECIPE.output.itemId), BAKE_BREAD_RECIPE.output.qty) };
  }

  if (!actionRequiresArtifactTraits(action, artifact)) {
    const need = ARTIFACT_ACTION_REQUIREMENTS[action].filter((t) => !traits.includes(t)).join(' + ');
    return { available: false, reason: copy.state.needsTraits(need) };
  }

  if (action === 'warm_up') return { available: true, yield: copy.yield.warm };
  if (action === 'read_sign') return { available: true, yield: copy.yield.read };

  if (action === 'add_fuel') {
    const fuel = firstFuelOf(inventory);
    if (!fuel) return { available: false, reason: copy.state.needsFuel(0), cost: copy.cost.stack(copy.itemLabel('timber'), 1), yield: copy.yield.fuel };
    const label = nameOf(fuel.itemId);
    const smelter = smelterOf(artifact);
    if (smelter) {
      const view = evaluateSmelterState(smelter, now);
      const slot = view.nextState.fuel;
      if (slot && slot.itemId !== fuel.itemId) return { available: false, reason: copy.state.chamberOccupied(nameOf(slot.itemId), slot.qty), cost: copy.cost.stack(label, 1) };
      if (slot && slot.qty >= ITEM_SPECS[slot.itemId].maxStack) return { available: false, reason: copy.state.chamberFull, cost: copy.cost.stack(label, 1) };
    } else {
      const prod = settledFuel(artifact.production ?? {}, now).fuel;
      if (prod && prod.itemId !== fuel.itemId) return { available: false, reason: copy.state.chamberOccupied(nameOf(prod.itemId), prod.qty), cost: copy.cost.stack(label, 1) };
      if (prod && prod.qty >= ITEM_SPECS[prod.itemId].maxStack) return { available: false, reason: copy.state.chamberFull, cost: copy.cost.stack(label, 1) };
    }
    return { available: true, cost: copy.cost.stack(label, 1), yield: copy.yield.fuel };
  }

  if (action === 'take_output') {
    const output = artifactProductionView(artifact, now).output;
    if (!output) return { available: false, reason: copy.state.nothingToTake };
    const added = addSlotToInventory(inventory, { kind: 'item', itemId: output.itemId, qty: output.qty });
    if (added.remainder > 0) return { available: false, reason: copy.state.backpackFull(nameOf(output.itemId), output.qty) };
    return { available: true, cost: copy.cost.none, yield: copy.yield.take(nameOf(output.itemId), output.qty) };
  }

  if (action === 'store_item') {
    const item = firstStackOf(inventory);
    if (!item) return { available: false, reason: copy.state.needStorable(0), cost: copy.cost.item, yield: copy.yield.store };
    const view = artifactProductionView(artifact, now);
    const total = view.contents.reduce((n, s) => n + s.qty, 0);
    if (total >= STORE_CAPACITY) return { available: false, reason: copy.state.containerFull(total, STORE_CAPACITY) };
    if (view.contents.length >= ARTIFACT_STORE_MAX_SLOTS) return { available: false, reason: copy.state.containerSlotsFull };
    return { available: true, cost: copy.cost.stack(nameOf(item.itemId), 1), yield: copy.yield.store };
  }

  if (action === 'take_item') {
    const view = artifactProductionView(artifact, now);
    const first = view.contents[0];
    if (!first) return { available: false, reason: copy.state.containerEmpty };
    const added = addSlotToInventory(inventory, { kind: 'item', itemId: first.itemId, qty: first.qty });
    if (added.remainder > 0) return { available: false, reason: copy.state.backpackFull(nameOf(first.itemId), first.qty) };
    return { available: true, cost: copy.cost.none, yield: copy.yield.take(nameOf(first.itemId), first.qty) };
  }

  if (action === 'leave_message') return { available: true, cost: copy.cost.message, yield: copy.yield.message };
  return { available: false, reason: copy.state.unknownAction };
};

export interface ArtifactActionResult {
  ok: boolean;
  artifact: SemanticArtifact;
  inventory: ActorInventory;
  error?: string;
  reason?: string;
  receipt?: string;
  changed?: boolean;
  product?: ArtifactTraitStack | null;
}

export interface ApplyArtifactActionOptions {
  actorPeerId?: PeerId;
  actorName?: string;
  speech?: string;
  /** Claim-by-Receipt: when set, take_output redeems ONLY this exact output batch. */
  batchId?: string;
  /** Optional localized copy; defaults to English (headless / protocol default). */
  copy?: ProductionCopy;
}

const fail = (artifact: SemanticArtifact, inventory: ActorInventory, reason: string, error = 'not_available'): ArtifactActionResult => ({
  ok: false, artifact, inventory, error, reason,
});

const withHistory = (
  artifact: SemanticArtifact,
  opts: ApplyArtifactActionOptions,
  now: number,
  verb: string,
  stateText: string,
  patch: Partial<SemanticArtifact>,
): SemanticArtifact => {
  const traits = resolveArtifactTraits(artifact);
  const safeState = escapeUntrustedWorldText(stateText, MAX_ARTIFACT_STATE);
  const entry = opts.actorPeerId
    ? { ts: now, actorPeerId: opts.actorPeerId, verb: escapeUntrustedWorldText(verb, 24) || 'use', statePreview: safeState.slice(0, 80) }
    : null;
  return {
    ...artifact,
    ...(traits.length ? { traits } : {}),
    ...patch,
    stateText: safeState,
    lastActionVerb: verb,
    lastMutatedAt: now,
    ...(opts.actorName ? { lastActorName: escapeUntrustedWorldText(opts.actorName, 24) } : {}),
    ...(entry ? { historyTail: [...artifact.historyTail, entry].slice(-5) } : {}),
  };
};

const cloneProduction = (artifact: SemanticArtifact): ArtifactProductionState => ({
  ...(artifact.production ?? {}),
  ...(artifact.production?.contents ? { contents: artifact.production.contents.map((s) => ({ ...s })) } : {}),
  ...(artifact.production?.output ? { output: { ...artifact.production.output } } : {}),
  ...(artifact.production?.fuel ? { fuel: { ...artifact.production.fuel } } : {}),
});

const currentSmelter = (artifact: SemanticArtifact, now: number): StationSmelterState | null => {
  const station = resolveArtifactStation(artifact, now);
  if (station?.kind !== 'smelter') return null;
  return evaluateSmelterState(station.smelter, now).nextState;
};

/**
 * Validate preconditions from scratch and atomically produce the post-action
 * artifact + inventory. On any failure both inputs are returned unchanged.
 */
export const applyArtifactAction = (
  inputArtifact: SemanticArtifact,
  inputInventory: ActorInventory,
  action: ArtifactActionId,
  now: number,
  opts: ApplyArtifactActionOptions = {},
): ArtifactActionResult => {
  const copy = opts.copy ?? DEFAULT_PRODUCTION_COPY;
  const check = actionAvailability(action, inputArtifact, inputInventory, now, copy);
  if (!check.available) return fail(inputArtifact, inputInventory, check.reason ?? copy.state.unknownAction);

  // Settle any running station before changing slots (pure timestamp math, no tick writes).
  const base = inputArtifact.station ? settleArtifactStation(inputArtifact, now) : inputArtifact;
  const production = cloneProduction(base);
  const labelOf = (itemId: ItemId) => copy.itemLabel(itemId);

  if (action === 'bake_bread') {
    const nextInv = consumeItemCount(inputInventory, BAKE_BREAD_RECIPE.input.itemId, BAKE_BREAD_RECIPE.input.qty);
    if (!nextInv) return fail(inputArtifact, inputInventory, copy.state.needsFlour(BAKE_BREAD_RECIPE.input.qty, 0));
    const view = artifactProductionView(base, now);
    const prev = view.output?.itemId === BAKE_BREAD_RECIPE.output.itemId ? view.output.qty : 0;
    const nextOutput: ArtifactTraitStack = { itemId: BAKE_BREAD_RECIPE.output.itemId, qty: prev + BAKE_BREAD_RECIPE.output.qty };
    const produced = { ...nextOutput };
    const breadLabel = labelOf(BAKE_BREAD_RECIPE.output.itemId);
    production.output = { ...nextOutput };
    production.lastBakedAt = now;
    production.outputBatchId = makeOutputBatchId(base.artifactId, `bake:${now}:${opts.actorPeerId ?? 'anon'}`);
    // Baking animation timing is independent of fuel: never shorten or extend a live fuel burn.
    if (!settledFuel(production, now).live) production.burningUntil = now + BAKE_BREAD_RECIPE.workMs;
    let station: ArtifactStationState | undefined = base.station;
    if (base.station?.kind === 'smelter') {
      // Keep existing burn timers / in-flight cooking untouched; only place the bread on the surface.
      const settled = evaluateSmelterState(base.station.smelter, now).nextState;
      station = {
        kind: 'smelter',
        smelter: {
          ...settled,
          output: { ...nextOutput },
          outputBornAt: settled.output ? (settled.outputBornAt ?? now) : now,
        },
      };
    }
    const nextArtifact = withHistory(base, opts, now, 'bake', copy.stateText.baked(breadLabel, nextOutput.qty), {
      ...(station ? { station } : {}),
      production,
      activityKind: 'cook',
    });
    return {
      ok: true,
      artifact: nextArtifact,
      inventory: nextInv,
      receipt: copy.receipt.baked(breadLabel, BAKE_BREAD_RECIPE.output.qty),
      changed: true,
      product: produced,
    };
  }

  if (action === 'take_output') {
    // Claim-by-Receipt redemption: `batchId` is checked against the committed batch so a
    // winning claim can never consume a newer/different output batch.
    const claimable = claimableOutputOf(base, now);
    if (!claimable) return fail(inputArtifact, inputInventory, copy.state.nothingToTake);
    if (opts.batchId !== undefined && opts.batchId !== claimable.batchId) {
      return fail(inputArtifact, inputInventory, copy.state.batchChanged ?? copy.state.nothingToTake, 'batch_changed');
    }
    const output: ArtifactTraitStack = { itemId: claimable.itemId, qty: claimable.qty };
    const added = addSlotToInventory(inputInventory, { kind: 'item', itemId: output.itemId, qty: output.qty });
    if (added.remainder > 0) return fail(inputArtifact, inputInventory, copy.state.backpackFull(labelOf(output.itemId), output.qty), 'backpack_full');
    production.output = null;
    production.outputBatchId = undefined;
    const smelter = currentSmelter(base, now);
    let station: ArtifactStationState | undefined = base.station;
    if (smelter && base.station?.kind === 'smelter') {
      station = { kind: 'smelter', smelter: { ...smelter, output: null, outputBornAt: null } };
    }
    const nextArtifact = withHistory(base, opts, now, 'take', copy.stateText.surfaceCleared, {
      production,
      ...(station ? { station } : {}),
      activityKind: production.burningUntil && production.burningUntil > now ? 'cook' : 'idle',
    });
    return {
      ok: true,
      artifact: nextArtifact,
      inventory: added.inventory,
      receipt: copy.receipt.took(labelOf(output.itemId), output.qty),
      changed: true,
      product: null,
    };
  }

  if (action === 'add_fuel') {
    const fuel = firstFuelOf(inputInventory);
    if (!fuel) return fail(inputArtifact, inputInventory, copy.state.needsFuel(0));
    const nextInv = consumeItemCount(inputInventory, fuel.itemId, 1);
    if (!nextInv) return fail(inputArtifact, inputInventory, copy.state.needsFuel(0));
    const label = labelOf(fuel.itemId);
    const fuelMs = ITEM_SPECS[fuel.itemId].fuelMs ?? 0;
    const smelter = currentSmelter(base, now);
    let station: ArtifactStationState | undefined = base.station;
    let activityKind: string | undefined = base.activityKind;
    if (smelter && base.station?.kind === 'smelter') {
      const put = insertSmelterSlot(base.station.smelter, 'fuel', fuel.itemId, 1, now);
      if (!put.ok) return fail(inputArtifact, inputInventory, copy.state.chamberFull);
      station = { kind: 'smelter', smelter: put.state };
      production.fuel = put.state.fuel ? { ...put.state.fuel } : { itemId: fuel.itemId, qty: 1 };
      production.burningUntil = now + fuelMs;
      activityKind = 'cook';
    } else {
      const live = settledFuel(production, now);
      const merged = mergeStack(live.fuel, { itemId: fuel.itemId, qty: 1 });
      if (merged === 'mismatch' || merged === 'full') return fail(inputArtifact, inputInventory, copy.state.chamberFull);
      production.fuel = merged;
      // Append to the remaining burn time instead of resetting it.
      production.burningUntil = (live.live ? live.burningUntil : now) + fuelMs;
      activityKind = 'cook';
    }
    const nextArtifact = withHistory(base, opts, now, 'fuel', copy.stateText.fuelAdded(label), {
      production,
      ...(station ? { station } : {}),
      activityKind,
    });
    return { ok: true, artifact: nextArtifact, inventory: nextInv, receipt: copy.receipt.fuelAdded(label), changed: true };
  }

  if (action === 'store_item') {
    const item = firstStackOf(inputInventory);
    if (!item) return fail(inputArtifact, inputInventory, copy.state.needStorable(0));
    const nextInv = takeOneFromSlot(inputInventory, item.slotIndex, item.itemId);
    if (!nextInv) return fail(inputArtifact, inputInventory, copy.state.needStorable(0));
    const contents = (production.contents ?? []).map((s) => ({ ...s }));
    const idx = contents.findIndex((s) => s.itemId === item.itemId && s.qty < ITEM_SPECS[item.itemId].maxStack);
    if (idx >= 0) contents[idx] = { ...contents[idx]!, qty: contents[idx]!.qty + 1 };
    else contents.push({ itemId: item.itemId, qty: 1 });
    production.contents = contents;
    const label = labelOf(item.itemId);
    const nextArtifact = withHistory(base, opts, now, 'store', copy.stateText.stored(label), { production });
    return { ok: true, artifact: nextArtifact, inventory: nextInv, receipt: copy.receipt.stored(label, escapeUntrustedWorldText(base.name, 24)), changed: true };
  }

  if (action === 'take_item') {
    const view = artifactProductionView(base, now);
    const first = view.contents[0];
    if (!first) return fail(inputArtifact, inputInventory, copy.state.containerEmpty);
    const added = addSlotToInventory(inputInventory, { kind: 'item', itemId: first.itemId, qty: first.qty });
    if (added.remainder > 0) return fail(inputArtifact, inputInventory, copy.state.backpackFull(labelOf(first.itemId), first.qty), 'backpack_full');
    const contents = (production.contents ?? []).slice(1).map((s) => ({ ...s }));
    production.contents = contents;
    const label = labelOf(first.itemId);
    const nextArtifact = withHistory(base, opts, now, 'withdraw', copy.stateText.withdrew(label, first.qty), { production });
    return { ok: true, artifact: nextArtifact, inventory: added.inventory, receipt: copy.receipt.withdrew(label, first.qty), changed: true };
  }

  if (action === 'leave_message') {
    const message = escapeUntrustedWorldText(cleanAgentSpeech(opts.speech ?? '', 120), 120).trim();
    if (!message) return fail(inputArtifact, inputInventory, copy.state.needMessage, 'missing_message');
    production.message = message;
    const nextArtifact = withHistory(base, opts, now, 'write', copy.stateText.message(message), { production });
    return { ok: true, artifact: nextArtifact, inventory: inputInventory, receipt: copy.receipt.messageLeft(escapeUntrustedWorldText(base.name, 24)), changed: true };
  }

  if (action === 'read_sign') {
    const text = escapeUntrustedWorldText(artifactProductionView(base, now).message ?? base.stateText, 120);
    return { ok: true, artifact: inputArtifact, inventory: inputInventory, receipt: copy.receipt.messageRead(text), changed: false };
  }

  if (action === 'warm_up') {
    return { ok: true, artifact: inputArtifact, inventory: inputInventory, receipt: copy.receipt.warmed(escapeUntrustedWorldText(base.name, 24)), changed: false };
  }

  return fail(inputArtifact, inputInventory, copy.state.unknownAction);
};

/** Capability tags + core menu labels for the two-stage affordance advertisement. */
export const artifactMenuTags = (artifact: ArtifactProductionLike): string[] => artifactCapabilityTags(artifact);

export const artifactTraitSummary = (artifact: ArtifactProductionLike): ArtifactTrait[] =>
  normalizeArtifactTraits(resolveArtifactTraits(artifact));

// ---------- Claim-by-Receipt redemption timing (P1.2) ----------

/** Convergence window used when at least one peer is connected. Solo play redeems instantly. */
export const OUTPUT_CLAIM_WINDOW_MS = 300;

export interface OutputClaimCoordinatorOptions {
  selfActorId: PeerId;
  windowMs?: number;
  /** Re-read the latest artifact before redeeming; `undefined` means it no longer exists. */
  currentArtifact?: (artifactId: string) => SemanticArtifact | undefined;
  /**
   * Durable idempotency keys restored from storage after a browser refresh / Daemon restart.
   * A batch already in this list is never granted again even if a stale snapshot still shows it.
   */
  initialRedeemed?: Iterable<string>;
  /** Persist one idempotency key after a successful redemption or explicit markRedeemed(). */
  onRedeemed?: (batchId: string) => void;
  /** True while any connected peer could still contribute a competing claim. */
  hasPeers: () => boolean;
  now: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
  /**
   * Apply the winning receipt locally (move the output stack into this actor's inventory).
   * Must return true only when the redemption actually happened; the coordinator then
   * records the idempotency key so the same batch can never be granted twice.
   */
  onRedeem: (
    artifact: SemanticArtifact,
    batchId: string,
    winner: ArtifactOutputClaimWinner,
    output: { itemId: ItemId; qty: number },
  ) => boolean;
  /**
   * P1-9: called once when this actor had a pending claim for a batch but another actor won it
   * (or the batch was consumed) before local redemption. `winner` may be null when no claim receipt
   * was seen for the batch.
   */
  onClaimLost?: (
    artifact: SemanticArtifact,
    batchId: string,
    winner: ArtifactOutputClaimWinner | null,
  ) => void;
}

export interface OutputClaimCoordinator {
  /** Feed the latest composed artifact. Returns true when a redemption happened synchronously. */
  observe(artifact: SemanticArtifact): boolean;
  /** Peer sync confirmation arrived: redeem pending winners without waiting out the window. */
  flush(): boolean;
  /** Redeem immediately when currently entitled (used by callers after their own claim write). */
  redeemNow(): boolean;
  markRedeemed(batchId: string): void;
  isRedeemed(batchId: string): boolean;
  redeemedBatchIds(): string[];
  /** Pending batch id for one object (P1-9), or the first pending batch id when omitted. */
  pendingBatchId(artifactId?: string): string | null;
  reset(): void;
}

/**
 * Pure-TypeScript redemption scheduler shared by browser and Daemon (P1.2 / P1-9):
 * - pending redemptions are tracked per artifactId, so observing unrelated objects never cancels
 *   another object's pending claim;
 * - solo (no connected peers): redeem as soon as compose shows `claimedBy === self`;
 * - with peers: wait `windowMs` (or an explicit flush/sync confirmation), then re-check
 *   the latest composed artifact for that object before granting anything;
 * - only the deterministic winner ever redeems, and each batchId at most once locally;
 * - if the winner flips away from this actor while pending, `onClaimLost` fires once so the UI
 *   can tell the player who beat them to it.
 */
export const createOutputClaimCoordinator = (opts: OutputClaimCoordinatorOptions): OutputClaimCoordinator => {
  const windowMs = Math.max(0, opts.windowMs ?? OUTPUT_CLAIM_WINDOW_MS);
  const redeemed = new Set<string>(opts.initialRedeemed ?? []);
  const latestByArtifact = new Map<string, SemanticArtifact>();
  const pending = new Map<string, { batchId: string; handle: unknown }>();
  const lostReported = new Set<string>();

  const rememberRedeemed = (batchId: string): void => {
    if (redeemed.has(batchId)) return;
    redeemed.add(batchId);
    try {
      opts.onRedeemed?.(batchId);
    } catch {
      // A storage failure must never regress the in-memory idempotency key.
    }
  };

  const cancelPending = (artifactId: string): void => {
    const item = pending.get(artifactId);
    if (!item) return;
    opts.clearTimer(item.handle);
    pending.delete(artifactId);
  };

  const reportLost = (artifact: SemanticArtifact, batchId: string, winner: ArtifactOutputClaimWinner | null): void => {
    if (redeemed.has(batchId) || lostReported.has(batchId)) return;
    lostReported.add(batchId);
    try {
      opts.onClaimLost?.(artifact, batchId, winner);
    } catch {
      // UI notification failures must never break sync or redemption for other objects.
    }
  };

  const tryRedeem = (artifactId: string): boolean => {
    const cached = latestByArtifact.get(artifactId);
    const artifact = opts.currentArtifact ? opts.currentArtifact(artifactId) : cached;
    if (!artifact) {
      const stale = cached ? claimableOutputOf(cached, opts.now()) : null;
      if (cached && stale && !redeemed.has(stale.batchId)) reportLost(cached, stale.batchId, null);
      return false;
    }
    latestByArtifact.set(artifactId, artifact);
    const claimable = claimableOutputOf(artifact, opts.now());
    const previous = cached ? claimableOutputOf(cached, opts.now()) : null;
    if (!claimable) {
      if (previous && !redeemed.has(previous.batchId)) reportLost(artifact, previous.batchId, null);
      return false;
    }
    if (redeemed.has(claimable.batchId)) return false;
    if (previous && previous.batchId !== claimable.batchId && !redeemed.has(previous.batchId)) {
      reportLost(artifact, previous.batchId, null);
    }
    const winner = outputClaimWinnerFor(artifact, claimable.batchId);
    if (!winner || winner.claimedBy !== opts.selfActorId) {
      reportLost(artifact, claimable.batchId, winner ?? null);
      return false;
    }
    let ok = false;
    try {
      ok = opts.onRedeem(artifact, claimable.batchId, winner, { itemId: claimable.itemId, qty: claimable.qty });
    } catch {
      ok = false;
    }
    if (ok) {
      rememberRedeemed(claimable.batchId);
      lostReported.delete(claimable.batchId);
      if (pending.get(artifactId)?.batchId === claimable.batchId) pending.delete(artifactId);
    }
    return ok;
  };

  const observe = (artifact: SemanticArtifact): boolean => {
    const artifactId = artifact.artifactId;
    latestByArtifact.set(artifactId, artifact);
    const pendingHere = pending.get(artifactId);
    const claimable = claimableOutputOf(artifact, opts.now());
    if (!claimable) {
      if (pendingHere) {
        // The pending batch is gone: someone else consumed it, or the output was replaced.
        const winner = outputClaimWinnerFor(artifact, pendingHere.batchId);
        if (!redeemed.has(pendingHere.batchId)) {
          reportLost(artifact, pendingHere.batchId, winner && winner.claimedBy !== opts.selfActorId ? winner : null);
        }
        cancelPending(artifactId);
      }
      return false;
    }
    if (redeemed.has(claimable.batchId)) {
      if (pendingHere) cancelPending(artifactId);
      return false;
    }
    const winner = outputClaimWinnerFor(artifact, claimable.batchId);
    const weWon = !!winner && winner.claimedBy === opts.selfActorId;
    if (!weWon) {
      if (pendingHere) {
        if (pendingHere.batchId === claimable.batchId) {
          // A later-arriving earlier receipt flipped the winner before our window closed.
          reportLost(artifact, pendingHere.batchId, winner ?? null);
        } else if (!redeemed.has(pendingHere.batchId)) {
          reportLost(artifact, pendingHere.batchId, null);
        }
        cancelPending(artifactId);
      }
      return false;
    }
    if (!opts.hasPeers()) {
      cancelPending(artifactId);
      return tryRedeem(artifactId);
    }
    if (pendingHere?.batchId === claimable.batchId) return false;
    if (pendingHere) cancelPending(artifactId);
    const batchId = claimable.batchId;
    const handle = opts.setTimer(() => {
      const current = pending.get(artifactId);
      if (!current || current.batchId !== batchId) return;
      pending.delete(artifactId); // timer fired: should not be cleared from inside its own callback
      tryRedeem(artifactId);
    }, windowMs);
    pending.set(artifactId, { batchId, handle });
    return false;
  };

  return {
    observe,
    flush: () => {
      const ids = [...pending.keys()];
      for (const id of ids) {
        const item = pending.get(id);
        pending.delete(id);
        if (item) opts.clearTimer(item.handle);
      }
      let any = false;
      for (const id of ids) {
        if (tryRedeem(id)) any = true;
      }
      return any;
    },
    redeemNow: () => {
      const ids = [...latestByArtifact.keys()];
      for (const id of ids) cancelPending(id);
      let any = false;
      for (const id of ids) {
        if (tryRedeem(id)) any = true;
      }
      return any;
    },
    markRedeemed: (batchId) => rememberRedeemed(batchId),
    isRedeemed: (batchId) => redeemed.has(batchId),
    redeemedBatchIds: () => [...redeemed],
    pendingBatchId: (artifactId?: string) => artifactId !== undefined
      ? pending.get(artifactId)?.batchId ?? null
      : pending.values().next().value?.batchId ?? null,
    reset: () => {
      for (const id of [...pending.keys()]) cancelPending(id);
      redeemed.clear();
      latestByArtifact.clear();
      lostReported.clear();
    },
  };
};
