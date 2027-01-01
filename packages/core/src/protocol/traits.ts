import { isItemId, ITEM_SPECS, type ItemId } from './items.js';
import { REACH } from './reach.js';

/**
 * Built-in SemanticArtifact traits that drive dynamic Affordance menus.
 * Traits are either declared explicitly on an artifact or inferred from its
 * catalogId / propKind / station. They are pure protocol data shared by browser
 * and daemon runtimes and are persisted in Yjs `artifactStates`.
 */
export const ARTIFACT_TRAIT_IDS = [
  'heat_source',
  'cooking_surface',
  'container',
  'signboard',
] as const;

export type ArtifactTrait = (typeof ARTIFACT_TRAIT_IDS)[number];

export interface ArtifactTraitStack {
  itemId: ItemId;
  qty: number;
}

/** Small deterministic production/container/sign state attached to an artifact. */
export interface ArtifactProductionState {
  /** Surface product, e.g. a hot bread stack waiting to be taken. */
  output?: ArtifactTraitStack | null;
  /** Fuel stored by non-station heat sources (campfire etc.). */
  fuel?: ArtifactTraitStack | null;
  /** Timestamp until which a non-station heat source stays hot. */
  burningUntil?: number;
  /** Container contents. */
  contents?: ArtifactTraitStack[];
  /** Last signboard message. */
  message?: string;
  /** Last time a production action succeeded. */
  lastBakedAt?: number;
  /** Stable identity of the currently claimable output batch (Claim-by-Receipt). */
  outputBatchId?: string;
  updatedAt?: number;
}

/** Container capacity shared by the action kernel and every production validator. */
export const ARTIFACT_STORE_CAPACITY = 24;
export const ARTIFACT_STORE_MAX_SLOTS = 32;

export const DEFAULT_INTERACTION_RADIUS_M = REACH.artifact;
export const MIN_INTERACTION_RADIUS_M = 2.0;
export const MAX_INTERACTION_RADIUS_M = 6.0;

const CATALOG_TRAITS: Readonly<Record<string, readonly ArtifactTrait[]>> = {
  cooking_stove: ['cooking_surface', 'heat_source'],
  campfire_hearth: ['heat_source'],
  icebox_cooler: ['container'],
  crate: ['container'],
  lockbox: ['container'],
  public_chalkboard: ['signboard'],
  signpost: ['signboard'],
  board: ['signboard'],
  notebox: ['signboard'],
};

const PROP_TRAITS: Readonly<Record<string, readonly ArtifactTrait[]>> = {
  campfire_hearth: ['heat_source'],
  campfire: ['heat_source'],
  cooking_stove: ['cooking_surface', 'heat_source'],
  stove: ['cooking_surface', 'heat_source'],
  icebox_cooler: ['container'],
  crate: ['container'],
  lockbox: ['container'],
  signpost: ['signboard'],
  board: ['signboard'],
  notebox: ['signboard'],
};

const STATION_TRAITS: Readonly<Record<string, readonly ArtifactTrait[]>> = {
  smelter: ['cooking_surface', 'heat_source'],
};

export const isArtifactTrait = (v: unknown): v is ArtifactTrait =>
  typeof v === 'string' && (ARTIFACT_TRAIT_IDS as readonly string[]).includes(v);

export const normalizeArtifactTraits = (raw: unknown): ArtifactTrait[] => {
  if (!Array.isArray(raw)) return [];
  const out: ArtifactTrait[] = [];
  for (const value of raw.slice(0, 8)) {
    if (isArtifactTrait(value) && !out.includes(value)) out.push(value);
  }
  return out;
};

/**
 * A stack a production slot can represent losslessly: a known item, integer qty within that
 * item's stack limit, and no per-instance metadata (relics, media) that a bare stack cannot hold.
 */
const isSimpleStack = (s: unknown): s is ArtifactTraitStack => {
  if (!s || typeof s !== 'object' || Array.isArray(s)) return false;
  const st = s as Record<string, unknown>;
  if (!isItemId(st.itemId)) return false;
  const spec = ITEM_SPECS[st.itemId];
  if (spec.nonStackable === true) return false;
  return typeof st.qty === 'number' && Number.isInteger(st.qty) && st.qty >= 1 && st.qty <= spec.maxStack;
};

export const isArtifactProductionState = (v: unknown): v is ArtifactProductionState => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const p = v as Record<string, unknown>;
  // output / fuel may be empty (null/undefined); every contents entry must be a real stack.
  const nullable = (s: unknown): boolean => s === null || s === undefined || isSimpleStack(s);
  if (!nullable(p.output)) return false;
  if (!nullable(p.fuel)) return false;
  if (p.fuel !== null && p.fuel !== undefined && !((ITEM_SPECS[(p.fuel as ArtifactTraitStack).itemId]?.fuelMs ?? 0) > 0)) return false;
  if (p.contents !== undefined) {
    if (!Array.isArray(p.contents) || p.contents.length > ARTIFACT_STORE_MAX_SLOTS || !p.contents.every(isSimpleStack)) return false;
    if ((p.contents as ArtifactTraitStack[]).reduce((n, s) => n + s.qty, 0) > ARTIFACT_STORE_CAPACITY) return false;
  }
  if (p.burningUntil !== undefined && (typeof p.burningUntil !== 'number' || !Number.isFinite(p.burningUntil))) return false;
  if (p.message !== undefined && (typeof p.message !== 'string' || p.message.length > 120)) return false;
  if (p.updatedAt !== undefined && (typeof p.updatedAt !== 'number' || !Number.isFinite(p.updatedAt))) return false;
  if (p.lastBakedAt !== undefined && (typeof p.lastBakedAt !== 'number' || !Number.isFinite(p.lastBakedAt))) return false;
  if (p.outputBatchId !== undefined && (typeof p.outputBatchId !== 'string' || p.outputBatchId.length > 160)) return false;
  return true;
};

export const isInteractionRadius = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= MIN_INTERACTION_RADIUS_M && v <= MAX_INTERACTION_RADIUS_M;

type TraitSource = {
  catalogId?: string;
  propKind?: string;
  buildingKind?: string;
  station?: { kind: string };
  traits?: readonly ArtifactTrait[];
};

export const inferArtifactTraits = (a: TraitSource): ArtifactTrait[] => {
  const out: ArtifactTrait[] = [];
  const add = (list: readonly ArtifactTrait[] | undefined) => {
    for (const t of list ?? []) if (!out.includes(t)) out.push(t);
  };
  if (a.catalogId) add(CATALOG_TRAITS[a.catalogId]);
  if (a.propKind) add(PROP_TRAITS[a.propKind]);
  if (a.station) add(STATION_TRAITS[a.station.kind]);
  return out;
};

/** Explicit traits plus built-in trait inference. Never trusts arbitrary strings. */
export const resolveArtifactTraits = (a: TraitSource): ArtifactTrait[] => {
  const out = inferArtifactTraits(a);
  for (const t of normalizeArtifactTraits(a.traits)) if (!out.includes(t)) out.push(t);
  return out;
};

export const resolveInteractionRadius = (a: { interactionRadius?: number }): number =>
  isInteractionRadius(a.interactionRadius) ? a.interactionRadius! : DEFAULT_INTERACTION_RADIUS_M;

/**
 * Minimal capability tags advertised at planning distance.
 * `cooking_surface + heat_source` is required for `bake_bread`.
 */
export const artifactCapabilityTags = (a: TraitSource): string[] => {
  const traits = resolveArtifactTraits(a);
  const tags: string[] = [];
  const add = (tag: string) => { if (!tags.includes(tag)) tags.push(tag); };
  if (traits.includes('cooking_surface') && traits.includes('heat_source')) add('bake_bread');
  if (traits.includes('heat_source')) { add('warm_up'); add('add_fuel'); }
  if (traits.includes('container')) { add('store_item'); add('take_item'); }
  if (traits.includes('signboard')) { add('read_sign'); add('leave_message'); }
  return tags.slice(0, 6);
};
