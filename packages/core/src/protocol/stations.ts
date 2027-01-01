import {
  addSlotToInventory,
  consumeItemCount,
  countItemInInventory,
  ITEM_SPECS,
  isItemId,
  type ActorInventory,
  type ItemId,
} from './items.js';
import { computeFadeForProfile } from './fading.js';
import { isMediaRelicMeta, type MediaRelicMeta } from './mediaRelic.js';
import type { SemanticArtifact } from './v2_1.js';

export interface GramophoneState {
  disc: MediaRelicMeta | null;
  playing: boolean;
  startedAt: number | null;
  durationSec: number;
  loop: boolean;
}

export interface LecternState {
  relic: MediaRelicMeta | null;
}

export interface BookshelfState {
  slots: Array<MediaRelicMeta | null>;
}

export const BOOKSHELF_CAPACITY = 6;

export interface GramophoneView {
  isPlaying: boolean;
  offsetSec: number;
  progress01: number;
  finished: boolean;
}

/**
 * Pure timestamp playback evaluator for Gramophones (zero Yjs tick writes!).
 * All nearby peers compute `(nowMs - startedAt)` locally for synchronized playback.
 */
export const evaluateGramophoneState = (
  state: GramophoneState,
  nowMs: number,
): GramophoneView => {
  if (!state.disc || !state.playing || state.startedAt === null || state.durationSec <= 0) {
    return { isPlaying: false, offsetSec: 0, progress01: 0, finished: false };
  }
  const elapsedSec = Math.max(0, (nowMs - state.startedAt) / 1000);
  if (state.loop) {
    const offsetSec = elapsedSec % state.durationSec;
    return {
      isPlaying: true,
      offsetSec,
      progress01: Math.min(1, offsetSec / state.durationSec),
      finished: false,
    };
  }
  if (elapsedSec >= state.durationSec) {
    return {
      isPlaying: false,
      offsetSec: state.durationSec,
      progress01: 1,
      finished: true,
    };
  }
  return {
    isPlaying: true,
    offsetSec: elapsedSec,
    progress01: Math.min(1, elapsedSec / state.durationSec),
    finished: false,
  };
};

export const emptyGramophone = (): GramophoneState => ({
  disc: null,
  playing: false,
  startedAt: null,
  durationSec: 0,
  loop: true,
});

export const emptyLectern = (): LecternState => ({ relic: null });

export const emptyBookshelf = (): BookshelfState => ({
  slots: Array.from({ length: BOOKSHELF_CAPACITY }, () => null),
});

export interface ItemStack {
  itemId: ItemId;
  qty: number;
}

export interface StationSmelterState {
  input: ItemStack | null;
  fuel: ItemStack | null;
  output: ItemStack | null;
  burnStartedAt: number | null;
  burnDurationMs: number;
  cookStartedAt: number | null;
  cookDurationMs: number;
  /** Last time this smelter was settled. Simulation advances from here. */
  settledAt: number;
  /** Cook milliseconds already earned while fuel was burning. */
  cookElapsedMs: number;
  /**
   * Deterministic timestamp at which the current output stack was produced.
   * Stable across observers (derived from the settled cook end), used as the
   * Claim-by-Receipt output batch identity for smelters.
   */
  outputBornAt?: number | null;
}

export type ArtifactStationState =
  | { kind: 'workbench' }
  | { kind: 'smelter'; smelter: StationSmelterState }
  | { kind: 'gramophone'; gramophone: GramophoneState }
  | { kind: 'lectern'; lectern: LecternState }
  | { kind: 'bookshelf'; bookshelf: BookshelfState }
  | { kind: 'archive_desk' };

export interface WorkbenchRecipe {
  id: string;
  output: ItemId;
  outputQty: number;
  /** Shapeless ingredient counts. */
  shapeless?: Partial<Record<ItemId, number>>;
  /** Optional shaped 3×3, row-major. null is empty. */
  shaped?: ReadonlyArray<ItemId | null>;
}

export interface SmeltRecipe {
  input: ItemId;
  output: ItemId;
  cookDurationMs: number;
}

export const WORKBENCH_RECIPES: readonly WorkbenchRecipe[] = [
  { id: 'sticks', output: 'stick', outputQty: 4, shapeless: { timber: 2 } },
  { id: 'flour', output: 'flour', outputQty: 1, shapeless: { wheat: 2 } },
  { id: 'bandage_herbs', output: 'bandage', outputQty: 1, shapeless: { herb: 3 } },
  { id: 'bandage_cloth', output: 'bandage', outputQty: 1, shapeless: { herb: 2, cloth: 1 } },
  { id: 'bread', output: 'bread', outputQty: 1, shaped: ['wheat', 'wheat', 'wheat', null, null, null, null, null, null] },
  { id: 'cloth', output: 'cloth', outputQty: 1, shapeless: { wool: 2 } },
  { id: 'campfire_kit', output: 'campfire_kit', outputQty: 1, shapeless: { timber: 1, stone: 1 } },
  { id: 'herb_tea', output: 'herb_tea', outputQty: 1, shapeless: { herb: 2, berry: 1 } },
  { id: 'crate', output: 'crate', outputQty: 1, shapeless: { timber: 3 } },
  { id: 'stone_axe', output: 'stone_axe', outputQty: 1, shapeless: { stick: 2, stone: 3 } },
];

export const SMELT_RECIPES: readonly SmeltRecipe[] = [
  { input: 'raw_meat', output: 'cooked_meat', cookDurationMs: 10_000 },
  { input: 'wheat', output: 'bread', cookDurationMs: 9_000 },
  { input: 'timber', output: 'charcoal', cookDurationMs: 12_000 },
  { input: 'iron_ore', output: 'iron_ingot', cookDurationMs: 12_000 },
  { input: 'egg', output: 'cooked_egg', cookDurationMs: 8_000 },
];

/** Lazy lookup helpers avoid circular-import TDZ when stations.ts loads before items.ts finishes initializing ITEM_SPECS. */
export const isSmelterFuelItem = (itemId: string): boolean => {
  const spec = ITEM_SPECS[itemId as ItemId];
  return Boolean(spec && (spec.fuelMs ?? 0) > 0);
};
export const isSmelterInputItem = (itemId: string): boolean =>
  SMELT_RECIPES.some((r) => r.input === itemId);

const SMELT_BY_INPUT = new Map(SMELT_RECIPES.map((r) => [r.input, r]));

export const emptySmelter = (nowMs = 0): StationSmelterState => ({
  input: null,
  fuel: null,
  output: null,
  burnStartedAt: null,
  burnDurationMs: 0,
  cookStartedAt: null,
  cookDurationMs: 0,
  settledAt: nowMs,
  cookElapsedMs: 0,
  outputBornAt: null,
});

export const stationForCatalog = (catalogId: string | undefined, nowMs = 0): ArtifactStationState | undefined => {
  if (catalogId === 'craft_workbench') return { kind: 'workbench' };
  if (catalogId === 'cooking_stove') return { kind: 'smelter', smelter: emptySmelter(nowMs) };
  if (catalogId === 'gramophone') return { kind: 'gramophone', gramophone: emptyGramophone() };
  if (catalogId === 'lectern') return { kind: 'lectern', lectern: emptyLectern() };
  if (catalogId === 'bookshelf' || catalogId === 'library_bookshelf') return { kind: 'bookshelf', bookshelf: emptyBookshelf() };
  if (catalogId === 'archive_desk') return { kind: 'archive_desk' };
  return undefined;
};

const stackOf = (v: unknown): v is ItemStack => {
  const s = v as Partial<ItemStack> | null;
  if (!s || !isItemId(s.itemId)) return false;
  const max = ITEM_SPECS[s.itemId].maxStack;
  return typeof s.qty === 'number' && Number.isInteger(s.qty) && s.qty >= 1 && s.qty <= max;
};

export const isArtifactStation = (v: unknown): v is ArtifactStationState => {
  const s = v as Partial<ArtifactStationState> | null;
  if (!s || typeof s !== 'object') return false;
  if (s.kind === 'workbench' || s.kind === 'archive_desk') return true;
  if (s.kind === 'gramophone') {
    const g = (s as { gramophone?: Partial<GramophoneState> }).gramophone;
    return !!g && (g.disc === null || isMediaRelicMeta(g.disc)) &&
      typeof g.playing === 'boolean' &&
      (g.startedAt === null || (typeof g.startedAt === 'number' && Number.isFinite(g.startedAt))) &&
      typeof g.durationSec === 'number' && Number.isFinite(g.durationSec) && g.durationSec >= 0 && g.durationSec <= 600 &&
      typeof g.loop === 'boolean';
  }
  if (s.kind === 'lectern') {
    const l = (s as { lectern?: Partial<LecternState> }).lectern;
    return !!l && (l.relic === null || isMediaRelicMeta(l.relic));
  }
  if (s.kind === 'bookshelf') {
    const b = (s as { bookshelf?: Partial<BookshelfState> }).bookshelf;
    return !!b && Array.isArray(b.slots) && b.slots.length === BOOKSHELF_CAPACITY &&
      b.slots.every((x) => x === null || isMediaRelicMeta(x));
  }
  if (s.kind !== 'smelter') return false;
  const m = (s as { smelter?: Partial<StationSmelterState> }).smelter;
  if (!m) return false;
  const slot = (x: unknown) => x === null || stackOf(x);
  return slot(m.input) && slot(m.fuel) && slot(m.output) &&
    (m.burnStartedAt === null || (typeof m.burnStartedAt === 'number' && Number.isFinite(m.burnStartedAt))) &&
    typeof m.burnDurationMs === 'number' && Number.isFinite(m.burnDurationMs) && m.burnDurationMs >= 0 && m.burnDurationMs <= 600_000 &&
    (m.cookStartedAt === null || (typeof m.cookStartedAt === 'number' && Number.isFinite(m.cookStartedAt))) &&
    typeof m.cookDurationMs === 'number' && Number.isFinite(m.cookDurationMs) && m.cookDurationMs >= 0 && m.cookDurationMs <= 120_000 &&
    typeof m.settledAt === 'number' && Number.isFinite(m.settledAt) &&
    typeof m.cookElapsedMs === 'number' && Number.isFinite(m.cookElapsedMs) && m.cookElapsedMs >= 0 &&
    (m.outputBornAt === undefined || m.outputBornAt === null || (typeof m.outputBornAt === 'number' && Number.isFinite(m.outputBornAt)));
};

const fuelMsOf = (itemId: ItemId): number => ITEM_SPECS[itemId].fuelMs ?? 0;

const canOutput = (output: ItemStack | null, itemId: ItemId): boolean => {
  if (!output) return true;
  return output.itemId === itemId && output.qty < ITEM_SPECS[itemId].maxStack;
};

const takeOne = (stack: ItemStack | null): ItemStack | null => {
  if (!stack) return null;
  return stack.qty <= 1 ? null : { itemId: stack.itemId, qty: stack.qty - 1 };
};

const addOne = (stack: ItemStack | null, itemId: ItemId): ItemStack =>
  stack ? { itemId, qty: stack.qty + 1 } : { itemId, qty: 1 };

export interface SmelterView {
  nextState: StationSmelterState;
  isBurning: boolean;
  cookProgress01: number;
  fuelProgress01: number;
}

/**
 * Fast-forward a smelter from settledAt to nowMs. No tick loop on the wire:
 * callers settle only when a player or agent inserts, takes, or reads.
 */
export const evaluateSmelterState = (state: StationSmelterState, nowMs: number): SmelterView => {
  const next: StationSmelterState = {
    ...state,
    input: state.input ? { ...state.input } : null,
    fuel: state.fuel ? { ...state.fuel } : null,
    output: state.output ? { ...state.output } : null,
    outputBornAt: state.outputBornAt ?? null,
  };
  let t = next.settledAt;
  const target = Math.max(t, nowMs);
  let guard = 0;
  while (t < target && guard < 20_000) {
    guard += 1;
    const recipe = next.input ? SMELT_BY_INPUT.get(next.input.itemId) : undefined;
    const cookable = !!recipe && canOutput(next.output, recipe.output);
    const burning = next.burnStartedAt !== null && next.burnDurationMs > 0 && t < next.burnStartedAt + next.burnDurationMs;

    if (!burning) {
      next.burnStartedAt = null;
      next.burnDurationMs = 0;
      if (next.cookStartedAt !== null) {
        next.cookElapsedMs = Math.min(next.cookDurationMs, next.cookElapsedMs + Math.max(0, t - next.cookStartedAt));
        next.cookStartedAt = null;
      }
      const fuelMs = next.fuel ? fuelMsOf(next.fuel.itemId) : 0;
      if (cookable && fuelMs > 0 && next.fuel) {
        next.fuel = takeOne(next.fuel);
        next.burnStartedAt = t;
        next.burnDurationMs = fuelMs;
        next.cookDurationMs = recipe!.cookDurationMs;
        next.cookStartedAt = t;
        continue;
      }
      break;
    }

    const burnEnd = next.burnStartedAt! + next.burnDurationMs;
    if (cookable && recipe) {
      if (next.cookStartedAt === null) {
        next.cookDurationMs = recipe.cookDurationMs;
        next.cookStartedAt = t - next.cookElapsedMs;
      }
      const cookEnd = next.cookStartedAt + next.cookDurationMs;
      const eventAt = Math.min(target, burnEnd, cookEnd);
      if (eventAt >= cookEnd && cookEnd <= burnEnd) {
        const hadOutput = next.output !== null;
        next.input = takeOne(next.input);
        next.output = addOne(next.output, recipe.output);
        if (!hadOutput) next.outputBornAt = cookEnd;
        next.cookStartedAt = null;
        next.cookElapsedMs = 0;
        t = cookEnd;
        continue;
      }
      t = eventAt;
      if (t >= burnEnd) {
        next.cookElapsedMs = Math.min(next.cookDurationMs, Math.max(0, t - next.cookStartedAt));
        next.cookStartedAt = null;
        next.burnStartedAt = null;
        next.burnDurationMs = 0;
      }
      continue;
    }

    t = Math.min(target, burnEnd);
    if (t >= burnEnd) {
      next.burnStartedAt = null;
      next.burnDurationMs = 0;
    }
  }
  next.settledAt = target;

  const burningNow = next.burnStartedAt !== null && next.burnDurationMs > 0 && target < next.burnStartedAt + next.burnDurationMs;
  const fuelProgress01 = burningNow ? Math.max(0, Math.min(1, 1 - (target - next.burnStartedAt!) / next.burnDurationMs)) : 0;
  let cookProgress01 = 0;
  if (next.cookDurationMs > 0) {
    const cooked = next.cookElapsedMs + (next.cookStartedAt !== null ? Math.max(0, target - next.cookStartedAt) : 0);
    cookProgress01 = Math.max(0, Math.min(1, cooked / next.cookDurationMs));
  }
  return { nextState: next, isBurning: burningNow, cookProgress01, fuelProgress01 };
};

const countsOf = (grid: ReadonlyArray<ItemId | null>): Map<ItemId, number> => {
  const counts = new Map<ItemId, number>();
  for (const cell of grid) {
    if (!cell) continue;
    counts.set(cell, (counts.get(cell) ?? 0) + 1);
  }
  return counts;
};

const sameCounts = (a: Map<ItemId, number>, need: Partial<Record<ItemId, number>>): boolean => {
  const entries = Object.entries(need) as [ItemId, number][];
  if (a.size !== entries.length) return false;
  return entries.every(([id, n]) => a.get(id) === n);
};

/** Shift a shaped pattern so matching ignores empty margins, like a 2×2 inside 3×3. */
const shapedMatches = (grid: ReadonlyArray<ItemId | null>, pattern: ReadonlyArray<ItemId | null>): boolean => {
  if (grid.length !== 9 || pattern.length !== 9) return false;
  const occupied = (g: ReadonlyArray<ItemId | null>) => {
    let minR = 3, minC = 3, maxR = -1, maxC = -1;
    for (let i = 0; i < 9; i += 1) {
      if (!g[i]) continue;
      const r = Math.floor(i / 3), c = i % 3;
      minR = Math.min(minR, r); minC = Math.min(minC, c); maxR = Math.max(maxR, r); maxC = Math.max(maxC, c);
    }
    return { minR, minC, maxR, maxC, empty: maxR < 0 };
  };
  const a = occupied(grid);
  const b = occupied(pattern);
  if (a.empty || b.empty) return a.empty && b.empty;
  if (a.maxR - a.minR !== b.maxR - b.minR || a.maxC - a.minC !== b.maxC - b.minC) return false;
  for (let r = 0; r <= a.maxR - a.minR; r += 1) {
    for (let c = 0; c <= a.maxC - a.minC; c += 1) {
      if (grid[(a.minR + r) * 3 + (a.minC + c)] !== pattern[(b.minR + r) * 3 + (b.minC + c)]) return false;
    }
  }
  return true;
};

export const matchWorkbenchRecipe = (grid: ReadonlyArray<ItemId | null>): WorkbenchRecipe | null => {
  const counts = countsOf(grid);
  if (counts.size === 0) return null;
  for (const recipe of WORKBENCH_RECIPES) {
    if (recipe.shaped && shapedMatches(grid, recipe.shaped)) return recipe;
    if (recipe.shapeless && sameCounts(counts, recipe.shapeless)) return recipe;
  }
  return null;
};

export const recipeById = (recipeId: string): WorkbenchRecipe | undefined =>
  WORKBENCH_RECIPES.find((r) => r.id === recipeId);

export const canCraftWorkbench = (inv: ActorInventory, recipe: WorkbenchRecipe, count = 1): boolean => {
  const need = recipe.shapeless ?? countsFromShaped(recipe.shaped);
  return Object.entries(need).every(([id, n]) => countItemInInventory(inv, id as ItemId) >= (n ?? 0) * count);
};

const countsFromShaped = (shaped: ReadonlyArray<ItemId | null> | undefined): Partial<Record<ItemId, number>> => {
  const out: Partial<Record<ItemId, number>> = {};
  for (const cell of shaped ?? []) {
    if (!cell) continue;
    out[cell] = (out[cell] ?? 0) + 1;
  }
  return out;
};

export const craftWorkbenchRecipe = (
  inv: ActorInventory,
  recipeId: string,
  count = 1,
): { ok: true; inventory: ActorInventory; output: ItemStack } | { ok: false; error: string; inventory: ActorInventory } => {
  const recipe = recipeById(recipeId);
  const n = Math.max(1, Math.min(8, Math.floor(count)));
  if (!recipe) return { ok: false, error: 'unknown_recipe', inventory: inv };
  if (!canCraftWorkbench(inv, recipe, n)) return { ok: false, error: 'insufficient_materials', inventory: inv };
  const need = recipe.shapeless ?? countsFromShaped(recipe.shaped);
  let working: ActorInventory | null = inv;
  for (const [id, qty] of Object.entries(need)) {
    working = consumeItemCount(working, id as ItemId, (qty ?? 0) * n);
    if (!working) return { ok: false, error: 'insufficient_materials', inventory: inv };
  }
  const added = addSlotToInventory(working, { kind: 'item', itemId: recipe.output, qty: recipe.outputQty * n });
  if (added.remainder > 0) return { ok: false, error: 'backpack_full', inventory: inv };
  return { ok: true, inventory: added.inventory, output: { itemId: recipe.output, qty: recipe.outputQty * n } };
};

const safeId = (id: string): string => id.replace(/[^a-z0-9_]/g, '').slice(0, 24);

const stackText = (stack: ItemStack | null): string => (stack ? `${safeId(stack.itemId)}×${stack.qty}` : 'empty');

const fmtSec = (sec: number): string => {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** Compact, prompt-injection-safe station line for agents. */
export const summarizeStationForAgents = (artifact: SemanticArtifact, nowMs: number): string => {
  if (artifact.relic) {
    const fade = computeFadeForProfile(artifact.relic.lastTouchedAt, nowMs, artifact.relic.kind === 'midi' ? 'midi_tape' : 'text_ink');
    const kindLabel = artifact.relic.form === 'disc' || (artifact.relic.form as string) === 'cassette' ? 'Disc' : artifact.relic.form === 'floppy' ? 'Floppy' : 'Book';
    return `${kindLabel} on ground: "${artifact.relic.title}" (${fade.tier})`;
  }
  const station = artifact.station ?? stationForCatalog(artifact.catalogId, nowMs);
  if (!station) return '';
  if (station.kind === 'workbench') return 'Workbench [ready]: 3x3 craft grid';
  if (station.kind === 'archive_desk') return 'Archive Desk [ready]: mint books, discs, floppies & pointers';
  if (station.kind === 'gramophone') {
    const g = station.gramophone;
    if (!g.disc) return 'Gramophone [empty]: insert a .mid Vinyl Disc to play';
    const v = evaluateGramophoneState(g, nowMs);
    return `Gramophone [${v.isPlaying ? 'playing' : 'paused'} "${g.disc.title}" ${fmtSec(v.offsetSec)}/${fmtSec(g.durationSec)}]`;
  }
  if (station.kind === 'lectern') {
    const r = station.lectern.relic;
    return r ? `Lectern [displaying "${r.title}"]` : 'Lectern [empty]';
  }
  if (station.kind === 'bookshelf') {
    const filled = station.bookshelf.slots.filter((x): x is MediaRelicMeta => x !== null);
    const names = filled.slice(0, 3).map((x) => `"${x.title}"`).join(', ');
    return `Bookshelf [${filled.length}/${BOOKSHELF_CAPACITY} items${names ? `: ${names}` : ''}]`;
  }
  const view = evaluateSmelterState(station.smelter, nowMs);
  const pct = Math.round(view.cookProgress01 * 100);
  const burn = view.isBurning ? `burning ${pct}%` : 'idle';
  const s = view.nextState;
  return `Stove [${burn}]: input=${stackText(s.input)}, fuel=${stackText(s.fuel)}, output=${stackText(s.output)}`;
};

const mergeStack = (slot: ItemStack | null, itemId: ItemId, qty: number): ItemStack | null | 'full' | 'mismatch' => {
  const max = ITEM_SPECS[itemId].maxStack;
  if (!slot) return qty > max ? 'full' : { itemId, qty };
  if (slot.itemId !== itemId) return 'mismatch';
  if (slot.qty + qty > max) return 'full';
  return { itemId, qty: slot.qty + qty };
};

export const insertSmelterSlot = (
  state: StationSmelterState,
  slot: 'input' | 'fuel',
  itemId: string,
  qty: number,
  nowMs: number,
): { ok: true; state: StationSmelterState; taken: number } | { ok: false; error: string } => {
  if (!isItemId(itemId)) return { ok: false, error: 'invalid_item' };
  const n = Math.max(1, Math.floor(qty));
  if (slot === 'fuel' && !(ITEM_SPECS[itemId].fuelMs && ITEM_SPECS[itemId].fuelMs! > 0)) return { ok: false, error: 'not_fuel' };
  if (slot === 'input' && !SMELT_BY_INPUT.has(itemId)) return { ok: false, error: 'not_smeltable' };
  const settled = evaluateSmelterState(state, nowMs).nextState;
  const merged = mergeStack(settled[slot], itemId, n);
  if (merged === 'mismatch') return { ok: false, error: 'slot_occupied' };
  if (merged === 'full' || !merged) return { ok: false, error: 'slot_full' };
  return { ok: true, state: { ...settled, [slot]: merged }, taken: n };
};

export const takeSmelterSlot = (
  state: StationSmelterState,
  slot: 'input' | 'fuel' | 'output',
  nowMs: number,
): { ok: true; state: StationSmelterState; stack: ItemStack } | { ok: false; error: string } => {
  const settled = evaluateSmelterState(state, nowMs).nextState;
  const stack = settled[slot];
  if (!stack) return { ok: false, error: 'empty_slot' };
  return {
    ok: true,
    state: { ...settled, [slot]: null, ...(slot === 'output' ? { outputBornAt: null } : {}) },
    stack: { ...stack },
  };
};

/**
 * The single authoritative station for an artifact. Explicit `artifact.station` always wins (an
 * explicitly empty smelter slot is a valid state). Only a legacy artifact with no station at all
 * is derived from its catalog id, migrating a stale `production.output` into the generated smelter
 * so every entry point (browser, daemon, TAP) starts from the same state.
 */
export const resolveArtifactStation = (
  artifact: {
    station?: ArtifactStationState;
    catalogId?: string;
    lastMutatedAt?: number;
    production?: { output?: ItemStack | null; lastBakedAt?: number };
  },
  nowMs: number,
): ArtifactStationState | undefined => {
  if (artifact.station) return artifact.station;
  const generated = stationForCatalog(artifact.catalogId, artifact.lastMutatedAt || nowMs);
  const legacy = artifact.production?.output;
  if (generated?.kind === 'smelter' && legacy && stackOf(legacy)) {
    return {
      kind: 'smelter',
      smelter: {
        ...generated.smelter,
        output: { itemId: legacy.itemId, qty: legacy.qty },
        outputBornAt: artifact.production?.lastBakedAt ?? artifact.lastMutatedAt ?? 0,
      },
    };
  }
  return generated;
};

export const settleArtifactStation = (artifact: SemanticArtifact, nowMs: number): SemanticArtifact => {
  const station = resolveArtifactStation(artifact, nowMs);
  if (!station) return artifact;
  if (station.kind !== 'smelter') return artifact.station ? artifact : { ...artifact, station };
  const view = evaluateSmelterState(station.smelter, nowMs);
  return { ...artifact, station: { kind: 'smelter', smelter: view.nextState } };
};
