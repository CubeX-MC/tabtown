import type { PeerId } from '../adapters/index.js';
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
  settleArtifactStation,
  stationForCatalog,
  type ArtifactStationState,
  type StationSmelterState,
} from './stations.js';
import { escapeUntrustedWorldText } from './v2_1.js';
import type { SemanticArtifact } from './v2_1.js';
import {
  artifactCapabilityTags,
  normalizeArtifactTraits,
  resolveArtifactTraits,
  type ArtifactProductionState,
  type ArtifactTrait,
  type ArtifactTraitStack,
} from './traits.js';

/**
 * Built-in deterministic production / container / signboard kernel.
 * Pure, zero-DOM, shared by browser and daemon: both must call the same
 * `applyArtifactAction` and commit its returned artifact + inventory atomically.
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
export const STORE_CAPACITY = 24;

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

const ITEM_LABELS_ZH: Partial<Record<ItemId, string>> = {
  flour: '面粉',
  bread: '热面包',
  wheat: '小麦',
  timber: '木柴',
  stick: '树枝',
  charcoal: '木炭',
  raw_meat: '生肉',
  cooked_meat: '熟肉',
  egg: '鸡蛋',
  cooked_egg: '熟蛋',
};

export const itemLabel = (itemId: ItemId): string => ITEM_LABELS_ZH[itemId] ?? ITEM_SPECS[itemId].label;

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
  if (artifact.station?.kind === 'smelter') return artifact.station.smelter;
  const generated = stationForCatalog(artifact.catalogId, artifact.lastMutatedAt ?? 0);
  return generated?.kind === 'smelter' ? generated.smelter : null;
};

/** Pure read model used by prompts, menus and renderers. */
export const artifactProductionView = (artifact: ArtifactProductionLike, now: number): ArtifactProductionView => {
  const production = artifact.production ?? {};
  let output = cloneStack(production.output);
  let fuel = cloneStack(production.fuel);
  let burningUntil = typeof production.burningUntil === 'number' ? production.burningUntil : 0;
  let progress01 = 0;

  const smelter = smelterOf(artifact);
  if (smelter) {
    const view = evaluateSmelterState(smelter, now);
    output = cloneStack(view.nextState.output);
    fuel = cloneStack(view.nextState.fuel);
    if (!output && production.output) output = cloneStack(production.output);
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

const firstStackOf = (inv: ActorInventory): { itemId: ItemId; qty: number } | null => {
  for (const slot of inv.slots) {
    if (slot?.kind === 'item' && ITEM_SPECS[slot.itemId]?.nonStackable !== true) return { itemId: slot.itemId, qty: slot.qty };
  }
  return null;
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
): ArtifactActionAvailability => {
  if (artifact.dismantled) return { available: false, reason: '物体已被拆除' };
  const traits = resolveArtifactTraits(artifact);
  const has = (t: ArtifactTrait) => traits.includes(t);

  if (action === 'bake_bread') {
    if (!has('cooking_surface')) return { available: false, reason: '需要 烹饪台面（cooking_surface）' };
    if (!has('heat_source')) return { available: false, reason: '需要 热源（heat_source）' };
    const production = artifact.production ?? {};
    const lastBakedAt = production.lastBakedAt;
    if (lastBakedAt !== undefined) {
      const waitMs = BAKE_BREAD_RECIPE.cooldownMs - (now - lastBakedAt);
      if (waitMs > 0) return { available: false, reason: `炉灶冷却中（还需 ${Math.ceil(waitMs / 1000)} 秒）` };
    }
    const view = artifactProductionView(artifact, now);
    if (view.output && view.output.itemId !== BAKE_BREAD_RECIPE.output.itemId) {
      return { available: false, reason: `台面已有 ${itemLabel(view.output.itemId)} x${view.output.qty}，请先取走` };
    }
    const maxOutput = ITEM_SPECS[BAKE_BREAD_RECIPE.output.itemId].maxStack;
    if (view.output && view.output.qty >= maxOutput) {
      return { available: false, reason: `台面已满（热面包 x${maxOutput}），请先取走` };
    }
    const have = countItemInInventory(inventory, BAKE_BREAD_RECIPE.input.itemId);
    if (have < BAKE_BREAD_RECIPE.input.qty) {
      return {
        available: false,
        reason: `需要 面粉 x${BAKE_BREAD_RECIPE.input.qty}（当前背包: ${have}）`,
        cost: '面粉 x1',
        yield: '热面包 x1',
      };
    }
    return { available: true, cost: '面粉 x1', yield: '热面包 x1' };
  }

  if (!actionRequiresArtifactTraits(action, artifact)) {
    const need = ARTIFACT_ACTION_REQUIREMENTS[action].filter((t) => !traits.includes(t)).join(' + ');
    return { available: false, reason: `需要 Trait：${need}` };
  }

  if (action === 'warm_up') return { available: true, yield: '暖和片刻' };
  if (action === 'read_sign') return { available: true, yield: '读取当前留言' };

  if (action === 'add_fuel') {
    const fuel = firstFuelOf(inventory);
    if (!fuel) return { available: false, reason: '需要 燃料 x1（当前背包: 0）；可用：木柴/树枝/木炭', cost: '燃料 x1', yield: '炉火更旺' };
    const label = itemLabel(fuel.itemId);
    const smelter = smelterOf(artifact);
    if (smelter) {
      const view = evaluateSmelterState(smelter, now);
      const slot = view.nextState.fuel;
      if (slot && slot.itemId !== fuel.itemId) return { available: false, reason: `炉膛已有 ${itemLabel(slot.itemId)} x${slot.qty}，请先取走`, cost: `${label} x1` };
      if (slot && slot.qty >= ITEM_SPECS[slot.itemId].maxStack) return { available: false, reason: '炉膛燃料已满', cost: `${label} x1` };
    } else {
      const prod = artifact.production?.fuel;
      if (prod && prod.itemId !== fuel.itemId) return { available: false, reason: `炉膛已有 ${itemLabel(prod.itemId)} x${prod.qty}`, cost: `${label} x1` };
      if (prod && prod.qty >= ITEM_SPECS[prod.itemId].maxStack) return { available: false, reason: '炉膛燃料已满', cost: `${label} x1` };
    }
    return { available: true, cost: `${label} x1`, yield: '炉火更旺' };
  }

  if (action === 'take_output') {
    const output = artifactProductionView(artifact, now).output;
    if (!output) return { available: false, reason: '台面上没有可取出的产物' };
    const added = addSlotToInventory(inventory, { kind: 'item', itemId: output.itemId, qty: output.qty });
    if (added.remainder > 0) return { available: false, reason: `背包已满，无法取走 ${itemLabel(output.itemId)} x${output.qty}` };
    return { available: true, cost: '无', yield: `${itemLabel(output.itemId)} x${output.qty}` };
  }

  if (action === 'store_item') {
    const item = firstStackOf(inventory);
    if (!item) return { available: false, reason: '需要 可存入的物品 x1（当前背包: 0）', cost: '物品 x1', yield: '存入容器' };
    const view = artifactProductionView(artifact, now);
    const total = view.contents.reduce((n, s) => n + s.qty, 0);
    if (total >= STORE_CAPACITY) return { available: false, reason: `容器已满（${total}/${STORE_CAPACITY}）` };
    if (view.contents.length >= 32) return { available: false, reason: '容器格子已满' };
    return { available: true, cost: `${itemLabel(item.itemId)} x1`, yield: '存入容器' };
  }

  if (action === 'take_item') {
    const view = artifactProductionView(artifact, now);
    const first = view.contents[0];
    if (!first) return { available: false, reason: '容器是空的' };
    const added = addSlotToInventory(inventory, { kind: 'item', itemId: first.itemId, qty: first.qty });
    if (added.remainder > 0) return { available: false, reason: `背包已满，无法取走 ${itemLabel(first.itemId)} x${first.qty}` };
    return { available: true, cost: '无', yield: `${itemLabel(first.itemId)} x${first.qty}` };
  }

  if (action === 'leave_message') return { available: true, cost: '一句留言', yield: '写入告示牌' };
  return { available: false, reason: '未知动作' };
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

const fail = (artifact: SemanticArtifact, inventory: ActorInventory, reason: string, error = 'not_available'): ArtifactActionResult => ({
  ok: false, artifact, inventory, error, reason,
});

const withHistory = (
  artifact: SemanticArtifact,
  opts: { actorPeerId?: PeerId; actorName?: string },
  now: number,
  verb: string,
  stateText: string,
  patch: Partial<SemanticArtifact>,
): SemanticArtifact => {
  const traits = resolveArtifactTraits(artifact);
  const entry = opts.actorPeerId
    ? { ts: now, actorPeerId: opts.actorPeerId, verb: escapeUntrustedWorldText(verb, 24) || 'use', statePreview: stateText.slice(0, 80) }
    : null;
  return {
    ...artifact,
    ...(traits.length ? { traits } : {}),
    ...patch,
    stateText,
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
  const station = artifact.station ?? stationForCatalog(artifact.catalogId, artifact.lastMutatedAt || now);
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
  opts: { actorPeerId?: PeerId; actorName?: string; speech?: string } = {},
): ArtifactActionResult => {
  const check = actionAvailability(action, inputArtifact, inputInventory, now);
  if (!check.available) return fail(inputArtifact, inputInventory, check.reason ?? 'not_available');

  // Settle any running station before changing slots (pure timestamp math, no tick writes).
  const base = inputArtifact.station ? settleArtifactStation(inputArtifact, now) : inputArtifact;
  const production = cloneProduction(base);

  if (action === 'bake_bread') {
    const nextInv = consumeItemCount(inputInventory, BAKE_BREAD_RECIPE.input.itemId, BAKE_BREAD_RECIPE.input.qty);
    if (!nextInv) return fail(inputArtifact, inputInventory, '需要 面粉 x1（当前背包: 0）');
    const view = artifactProductionView(base, now);
    const prev = view.output?.itemId === BAKE_BREAD_RECIPE.output.itemId ? view.output.qty : 0;
    const nextOutput: ArtifactTraitStack = { itemId: BAKE_BREAD_RECIPE.output.itemId, qty: prev + BAKE_BREAD_RECIPE.output.qty };
    const produced = { ...nextOutput };
    production.output = { ...nextOutput };
    production.lastBakedAt = now;
    production.burningUntil = now + BAKE_BREAD_RECIPE.workMs;
    let station: ArtifactStationState | undefined = base.station;
    if (base.station?.kind === 'smelter') {
      station = {
        kind: 'smelter',
        smelter: {
          ...base.station.smelter,
          output: { ...nextOutput },
          burnStartedAt: now,
          burnDurationMs: BAKE_BREAD_RECIPE.workMs,
          cookStartedAt: null,
          cookElapsedMs: 0,
        },
      };
    }
    const nextArtifact = withHistory(base, opts, now, 'bake', '刚出炉 热面包 x1（台面）', {
      ...(station ? { station } : {}),
      production,
      activityKind: 'cook',
    });
    return {
      ok: true,
      artifact: nextArtifact,
      inventory: nextInv,
      receipt: '成功烤出 热面包 x1，已放置于台面',
      changed: true,
      product: produced,
    };
  }

  if (action === 'take_output') {
    const view = artifactProductionView(base, now);
    const output = view.output;
    if (!output) return fail(inputArtifact, inputInventory, '台面上没有可取出的产物');
    const added = addSlotToInventory(inputInventory, { kind: 'item', itemId: output.itemId, qty: output.qty });
    if (added.remainder > 0) return fail(inputArtifact, inputInventory, '背包已满，无法取走产物', 'backpack_full');
    production.output = null;
    const smelter = currentSmelter(base, now);
    let station: ArtifactStationState | undefined = base.station;
    if (smelter && base.station?.kind === 'smelter') {
      station = { kind: 'smelter', smelter: { ...smelter, output: null } };
    }
    const nextArtifact = withHistory(base, opts, now, 'take', '台面已清空，可取用新产物', {
      production,
      ...(station ? { station } : {}),
      activityKind: production.burningUntil && production.burningUntil > now ? 'cook' : 'idle',
    });
    return {
      ok: true,
      artifact: nextArtifact,
      inventory: added.inventory,
      receipt: `取走 ${itemLabel(output.itemId)} x${output.qty}，已放入背包`,
      changed: true,
      product: null,
    };
  }

  if (action === 'add_fuel') {
    const fuel = firstFuelOf(inputInventory);
    if (!fuel) return fail(inputArtifact, inputInventory, '需要 燃料 x1（当前背包: 0）');
    const nextInv = consumeItemCount(inputInventory, fuel.itemId, 1);
    if (!nextInv) return fail(inputArtifact, inputInventory, '需要 燃料 x1（当前背包: 0）');
    const label = itemLabel(fuel.itemId);
    const fuelMs = ITEM_SPECS[fuel.itemId].fuelMs ?? 0;
    const smelter = currentSmelter(base, now);
    let station: ArtifactStationState | undefined = base.station;
    let activityKind: string | undefined = base.activityKind;
    if (smelter && base.station?.kind === 'smelter') {
      const put = insertSmelterSlot(base.station.smelter, 'fuel', fuel.itemId, 1, now);
      if (!put.ok) return fail(inputArtifact, inputInventory, '炉膛放不下这份燃料');
      station = { kind: 'smelter', smelter: put.state };
      production.fuel = { itemId: fuel.itemId, qty: 1 };
      production.burningUntil = now + fuelMs;
      activityKind = 'cook';
    } else {
      const merged = mergeStack(production.fuel, { itemId: fuel.itemId, qty: 1 });
      if (merged === 'mismatch' || merged === 'full') return fail(inputArtifact, inputInventory, '炉膛放不下这份燃料');
      production.fuel = merged;
      production.burningUntil = now + fuelMs;
      activityKind = 'cook';
    }
    const nextArtifact = withHistory(base, opts, now, 'fuel', `添入 ${label} x1 到炉膛`, {
      production,
      ...(station ? { station } : {}),
      activityKind,
    });
    return { ok: true, artifact: nextArtifact, inventory: nextInv, receipt: `添入 ${label} x1，炉火更旺了`, changed: true };
  }

  if (action === 'store_item') {
    const item = firstStackOf(inputInventory);
    if (!item) return fail(inputArtifact, inputInventory, '需要 可存入的物品 x1（当前背包: 0）');
    const nextInv = consumeItemCount(inputInventory, item.itemId, 1);
    if (!nextInv) return fail(inputArtifact, inputInventory, '需要 可存入的物品 x1（当前背包: 0）');
    const contents = (production.contents ?? []).map((s) => ({ ...s }));
    const idx = contents.findIndex((s) => s.itemId === item.itemId && s.qty < ITEM_SPECS[item.itemId].maxStack);
    if (idx >= 0) contents[idx] = { ...contents[idx]!, qty: contents[idx]!.qty + 1 };
    else contents.push({ itemId: item.itemId, qty: 1 });
    production.contents = contents;
    const label = itemLabel(item.itemId);
    const nextArtifact = withHistory(base, opts, now, 'store', `储物：${label} x1`, { production });
    return { ok: true, artifact: nextArtifact, inventory: nextInv, receipt: `已将 ${label} x1 存入 ${escapeUntrustedWorldText(base.name, 24)}`, changed: true };
  }

  if (action === 'take_item') {
    const view = artifactProductionView(base, now);
    const first = view.contents[0];
    if (!first) return fail(inputArtifact, inputInventory, '容器是空的');
    const added = addSlotToInventory(inputInventory, { kind: 'item', itemId: first.itemId, qty: first.qty });
    if (added.remainder > 0) return fail(inputArtifact, inputInventory, '背包已满，无法取走物品', 'backpack_full');
    const contents = (production.contents ?? []).slice(1).map((s) => ({ ...s }));
    production.contents = contents;
    const label = itemLabel(first.itemId);
    const nextArtifact = withHistory(base, opts, now, 'withdraw', `取出：${label} x${first.qty}`, { production });
    return { ok: true, artifact: nextArtifact, inventory: added.inventory, receipt: `取走 ${label} x${first.qty}，已放入背包`, changed: true };
  }

  if (action === 'leave_message') {
    const message = escapeUntrustedWorldText(opts.speech ?? '', 120).trim();
    if (!message) return fail(inputArtifact, inputInventory, '需要一句留言内容', 'missing_message');
    production.message = message;
    const nextArtifact = withHistory(base, opts, now, 'write', `留言：${message}`, { production });
    return { ok: true, artifact: nextArtifact, inventory: inputInventory, receipt: `已把留言写在 ${escapeUntrustedWorldText(base.name, 24)} 上`, changed: true };
  }

  if (action === 'read_sign') {
    const text = escapeUntrustedWorldText(artifactProductionView(base, now).message ?? base.stateText, 120);
    return { ok: true, artifact: inputArtifact, inventory: inputInventory, receipt: `读到留言：“${text}”`, changed: false };
  }

  if (action === 'warm_up') {
    return { ok: true, artifact: inputArtifact, inventory: inputInventory, receipt: `在 ${escapeUntrustedWorldText(base.name, 24)} 旁暖和了一会儿`, changed: false };
  }

  return fail(inputArtifact, inputInventory, '未知动作');
};

/** Capability tags + core menu labels for the two-stage affordance advertisement. */
export const artifactMenuTags = (artifact: ArtifactProductionLike): string[] => artifactCapabilityTags(artifact);

export const artifactTraitSummary = (artifact: ArtifactProductionLike): ArtifactTrait[] =>
  normalizeArtifactTraits(resolveArtifactTraits(artifact));
