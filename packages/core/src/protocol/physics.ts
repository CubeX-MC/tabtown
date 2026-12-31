import type { ActorVitals } from './vitals.js';
import type { MediaRelicMeta } from './mediaRelic.js';
import type { SemanticArtifact } from './v2_1.js';
import type { PeerId } from '../adapters/index.js';

/**
 * Monotonic durability ledger (Delta-Record CRDT, Phase P1.1).
 *
 * Durability is never written as an absolute LWW value by a server/client action:
 * every damaging/repairing act appends an idempotent event keyed by `eventId`.
 * `composeArtifacts` deduplicates by `eventId` and sums the deltas, so concurrent
 * hits from two peers never overwrite each other:
 *   durability = max(0, maxDurability - Σ damageDelta + Σ repairDelta)
 */
export interface ArtifactDamageEvent {
  eventId: string;
  /** Positive amount of durability removed by this strike. */
  damageDelta: number;
  actorId: PeerId;
  ts: number;
}

export interface ArtifactRepairEvent {
  eventId: string;
  /** Positive amount of durability restored by this repair. */
  repairDelta: number;
  actorId: PeerId;
  ts: number;
}

/** Per-record ledger bound; the oldest own events are folded into one idempotent aggregate. */
export const MAX_ARTIFACT_DELTA_EVENTS = 24;

export type DurabilityLedgerEvent = ArtifactDamageEvent | ArtifactRepairEvent;

const compareLedgerEvents = (a: DurabilityLedgerEvent, b: DurabilityLedgerEvent): number =>
  a.ts - b.ts || (a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0);

const mergeByEventId = <T extends DurabilityLedgerEvent>(a: readonly T[] | undefined, b: readonly T[] | undefined): T[] => {
  const merged = new Map<string, T>();
  for (const event of [...(a ?? []), ...(b ?? [])]) {
    if (!event || typeof event.eventId !== 'string' || merged.has(event.eventId)) continue;
    merged.set(event.eventId, event);
  }
  return [...merged.values()].sort(compareLedgerEvents);
};

export const mergeDamageEvents = (
  a: readonly ArtifactDamageEvent[] | undefined,
  b: readonly ArtifactDamageEvent[] | undefined,
): ArtifactDamageEvent[] => mergeByEventId(a, b);

export const mergeRepairEvents = (
  a: readonly ArtifactRepairEvent[] | undefined,
  b: readonly ArtifactRepairEvent[] | undefined,
): ArtifactRepairEvent[] => mergeByEventId(a, b);

const positiveFinite = (n: unknown): number =>
  typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0;

export const totalArtifactDamage = (events: readonly ArtifactDamageEvent[] | undefined): number =>
  mergeByEventId(events, undefined).reduce((sum, e) => sum + positiveFinite(e.damageDelta), 0);

export const totalArtifactRepair = (events: readonly ArtifactRepairEvent[] | undefined): number =>
  mergeByEventId(events, undefined).reduce((sum, e) => sum + positiveFinite(e.repairDelta), 0);

/** Deterministic durability formula shared by the damage/repair helpers and CRDT composition. */
export const composeArtifactDurability = (
  maxDurability: number,
  damageDeltas: readonly ArtifactDamageEvent[] | undefined,
  repairDeltas: readonly ArtifactRepairEvent[] | undefined,
): number => {
  const max = Number.isFinite(maxDurability) && maxDurability > 0 ? maxDurability : 0;
  return Math.max(0, max - totalArtifactDamage(damageDeltas) + totalArtifactRepair(repairDeltas));
};

const nextLedgerEventId = (
  prefix: 'dmg' | 'rep',
  artifactId: string,
  actorId: string,
  ts: number,
  existing: readonly DurabilityLedgerEvent[],
): string => {
  const base = `${prefix}:${artifactId}:${actorId.slice(0, 12)}:${ts}`;
  const taken = new Set(existing.map((e) => e.eventId));
  if (!taken.has(base)) return base;
  let n = 1;
  while (taken.has(`${base}:${n}`)) n += 1;
  return `${base}:${n}`;
};

const compactOwnEvents = <T extends DurabilityLedgerEvent>(
  artifactId: string,
  actorId: string,
  kind: 'dmg' | 'rep',
  events: readonly T[],
  valueKey: 'damageDelta' | 'repairDelta',
): T[] => {
  const sorted = [...events].sort(compareLedgerEvents);
  // Legacy anchors are shared across peers by deterministic id; never fold them into an actor aggregate.
  const mine = sorted.filter((e) => e.actorId === actorId && !e.eventId.startsWith('legacy-dmg:'));
  if (mine.length <= MAX_ARTIFACT_DELTA_EVENTS) return sorted;
  const keep = MAX_ARTIFACT_DELTA_EVENTS - 1;
  const folded = mine.slice(0, mine.length - keep);
  const recent = mine.slice(mine.length - keep);
  const total = folded.reduce((sum, e) => sum + positiveFinite((e as unknown as Record<string, unknown>)[valueKey]), 0);
  const aggregate = {
    // Bounded, deterministic aggregate id (never embeds a previous aggregate id, which would grow unboundedly).
    eventId: `agg:${kind}:${artifactId.slice(0, 16)}:${actorId.slice(0, 12)}:${folded.length}:${Math.round(total * 1000)}:${folded[folded.length - 1]!.ts}`,
    actorId,
    ts: folded[folded.length - 1]!.ts,
    [valueKey]: total,
  } as unknown as T;
  const others = sorted.filter((e) => e.actorId !== actorId);
  return [...others, aggregate, ...recent].sort(compareLedgerEvents);
};

/** Fold legacy absolute damage into an idempotent anchor event when a ledger is created on top of it. */
const legacyDamageAnchor = (artifact: SemanticArtifact, physics: ArtifactPhysics, actorId: string): ArtifactDamageEvent[] => {
  const deficit = physics.maxDurability - physics.durability;
  if (!(deficit > 0.0001)) return [];
  return [{
    eventId: `legacy-dmg:${artifact.artifactId}:${Math.round(deficit * 1000)}`,
    damageDelta: deficit,
    actorId,
    ts: Math.max(0, artifact.lastMutatedAt || 0),
  }];
};

/** Continuous physical properties shared by every SemanticArtifact. Zero DOM. */
export interface ArtifactPhysics {
  massKg: number;
  durability: number;
  maxDurability: number;
  hardness: number;
  footprintRadiusM: number;
}

export type HaulSurface = 'plaza' | 'road' | 'grass' | 'rough';

export interface HaulParticipant {
  vitals: ActorVitals;
  posture?: string;
  heldItemId?: string;
}

export interface HaulPhysicsInput {
  massKg: number;
  participants: readonly HaulParticipant[];
  surface: HaulSurface;
  slopeTan: number;
}

export interface HaulPhysicsResult {
  canMove: boolean;
  speedMultiplier: number;
  hungerDrainPerMin: number;
  strain01: number;
  loadRatio: number;
  totalForce: number;
  effectiveMass: number;
}

export const POCKET_MAX_MASS_KG = 5;
export const MAX_MOVABLE_RATIO = 3;
import { DAMAGE_PROP_COOLDOWN_MS, isHeavyTool } from './conflict.js';
export const DAMAGE_COOLDOWN_MS = DAMAGE_PROP_COOLDOWN_MS;
export const HAUL_POSE_INTERVAL_MS = 120;

const clamp = (n: number, min: number, max: number): number => Math.max(min, Math.min(max, n));
const clamp01 = (n: number): number => clamp(n, 0, 1);

const SURFACE_FACTOR: Readonly<Record<HaulSurface, number>> = {
  plaza: 0.8,
  road: 0.8,
  grass: 1,
  rough: 1.25,
};

export const computeActorForce = (
  vitals: ActorVitals,
  opts?: { posture?: string; heldItemId?: string },
): number => {
  if (vitals.state === 'downed') return 0;
  const hp = clamp01(vitals.hp / 100);
  const hunger = clamp01(vitals.hunger / 100);
  const base = 120 * (0.3 + 0.7 * hp) * (0.2 + 0.8 * hunger);
  return opts?.posture === 'crouch' ? base * 0.75 : base;
};

export const computeEffectiveMass = (
  massKg: number,
  surface: HaulSurface,
  slopeTan: number,
): number => {
  const surfaceFactor = SURFACE_FACTOR[surface] ?? 1;
  const slope = Number.isFinite(slopeTan) ? slopeTan : 0;
  const slopeFactor = slope > 0
    ? 1 + clamp(slope, 0, 1.5) * 2.5
    : Math.max(0.45, 1 + clamp(slope, -1, 0) * 1.6);
  return Math.max(0.01, massKg) * surfaceFactor * slopeFactor;
};

export const evaluateHaulPhysics = (input: HaulPhysicsInput): HaulPhysicsResult => {
  const totalForce = input.participants.reduce((sum, p) => sum + computeActorForce(p.vitals, p), 0);
  const effectiveMass = computeEffectiveMass(input.massKg, input.surface, input.slopeTan);
  const loadRatio = totalForce > 0 ? effectiveMass / totalForce : Number.POSITIVE_INFINITY;
  if (loadRatio >= MAX_MOVABLE_RATIO) {
    return {
      canMove: false,
      speedMultiplier: 0,
      hungerDrainPerMin: 9,
      strain01: 1,
      loadRatio,
      totalForce,
      effectiveMass,
    };
  }
  const speedMultiplier = clamp(1 / (1 + 1.15 * loadRatio ** 1.6), 0.1, 1);
  const hungerDrainPerMin = 2.6 + 6.5 * loadRatio ** 1.55;
  return {
    canMove: true,
    speedMultiplier,
    hungerDrainPerMin,
    strain01: clamp01(loadRatio / MAX_MOVABLE_RATIO),
    loadRatio,
    totalForce,
    effectiveMass,
  };
};

const strikePower = (toolItemId?: string): number => {
  if (!toolItemId) return 10;
  if (toolItemId === 'stick' || toolItemId === 'timber') return 14;
  if (toolItemId === 'stone') return 20;
  if (toolItemId === 'iron_ingot' || isHeavyTool(toolItemId)) return 34;
  return 10;
};

export const computeArtifactDamage = (input: {
  attackerVitals: ActorVitals;
  toolItemId?: string;
  hardness: number;
}): number => {
  if (input.attackerVitals.state === 'downed') return 0;
  const hp = clamp01(input.attackerVitals.hp / 100);
  const hunger = clamp01(input.attackerVitals.hunger / 100);
  const raw = strikePower(input.toolItemId) * (0.35 + 0.65 * hp) * (0.4 + 0.6 * hunger);
  return Math.max(1, raw / Math.max(0.5, input.hardness));
};

export const computeRepairAmount = (materialItemId: string, maxDurability: number): number => {
  if (materialItemId === 'timber') return Math.min(maxDurability, 45);
  if (materialItemId === 'stone') return Math.min(maxDurability, 90);
  if (materialItemId === 'iron_ingot') return Math.min(maxDurability, 180);
  return 0;
};

export const computeSalvageDrops = (
  massKg: number,
  hardness: number,
): Array<{ itemId: 'timber' | 'stone'; qty: number }> => {
  const timber = Math.max(1, Math.min(8, Math.round(Math.log10(Math.max(10, massKg)) * (hardness < 2 ? 2.2 : 1.1))));
  const stone = hardness >= 2 ? Math.max(1, Math.min(6, Math.round(massKg / 4000))) : 0;
  const drops: Array<{ itemId: 'timber' | 'stone'; qty: number }> = [{ itemId: 'timber', qty: timber }];
  if (stone > 0) drops.push({ itemId: 'stone', qty: stone });
  return drops;
};

const catalogPhysics = (artifact: Pick<SemanticArtifact, 'catalogId' | 'relic' | 'station' | 'propKind' | 'buildingKind' | 'portable'>): ArtifactPhysics => {
  if (artifact.relic) {
    return { massKg: 0.5, durability: 15, maxDurability: 15, hardness: 0.5, footprintRadiusM: 0.35 };
  }
  const key = artifact.buildingKind ?? artifact.propKind ?? artifact.station?.kind ?? artifact.catalogId ?? '';
  const table: Record<string, ArtifactPhysics> = {
    bench: { massKg: 38, durability: 80, maxDurability: 80, hardness: 1, footprintRadiusM: 0.9 },
    lamp: { massKg: 16, durability: 70, maxDurability: 70, hardness: 2.2, footprintRadiusM: 0.35 },
    street_lamp: { massKg: 16, durability: 70, maxDurability: 70, hardness: 2.2, footprintRadiusM: 0.35 },
    table: { massKg: 42, durability: 80, maxDurability: 80, hardness: 1, footprintRadiusM: 1 },
    party_table: { massKg: 42, durability: 80, maxDurability: 80, hardness: 1, footprintRadiusM: 1 },
    chair: { massKg: 15, durability: 60, maxDurability: 60, hardness: 1, footprintRadiusM: 0.45 },
    stool: { massKg: 12, durability: 55, maxDurability: 55, hardness: 1, footprintRadiusM: 0.35 },
    signpost: { massKg: 18, durability: 70, maxDurability: 70, hardness: 1, footprintRadiusM: 0.4 },
    fence: { massKg: 28, durability: 75, maxDurability: 75, hardness: 1, footprintRadiusM: 0.8 },
    statue: { massKg: 120, durability: 180, maxDurability: 180, hardness: 3.8, footprintRadiusM: 0.8 },
    sculpture: { massKg: 120, durability: 180, maxDurability: 180, hardness: 3.8, footprintRadiusM: 0.8 },
    stall: { massKg: 8_000, durability: 2_400, maxDurability: 2_400, hardness: 3.8, footprintRadiusM: 1.6 },
    turing_stall: { massKg: 8_000, durability: 2_400, maxDurability: 2_400, hardness: 3.8, footprintRadiusM: 1.6 },
    espresso_machine: { massKg: 28, durability: 100, maxDurability: 100, hardness: 1.8, footprintRadiusM: 0.55 },
    cafe_counter: { massKg: 110, durability: 160, maxDurability: 160, hardness: 1.2, footprintRadiusM: 1.15 },
    icebox_cooler: { massKg: 95, durability: 150, maxDurability: 150, hardness: 1.8, footprintRadiusM: 0.6 },
    plaza_microphone: { massKg: 14, durability: 60, maxDurability: 60, hardness: 1.8, footprintRadiusM: 0.35 },
    ballot_box: { massKg: 24, durability: 90, maxDurability: 90, hardness: 1.2, footprintRadiusM: 0.5 },
    public_chalkboard: { massKg: 48, durability: 100, maxDurability: 100, hardness: 1, footprintRadiusM: 1.15 },
    painting_easel: { massKg: 18, durability: 70, maxDurability: 70, hardness: 1, footprintRadiusM: 0.55 },
    market_display: { massKg: 72, durability: 120, maxDurability: 120, hardness: 1, footprintRadiusM: 1.05 },
    campfire_hearth: { massKg: 65, durability: 140, maxDurability: 140, hardness: 2.5, footprintRadiusM: 0.75 },
    garden_bed: { massKg: 85, durability: 90, maxDurability: 90, hardness: 1.2, footprintRadiusM: 0.9 },
    cube_block: { massKg: 60, durability: 120, maxDurability: 120, hardness: 2, footprintRadiusM: 0.55 },
    storage_chest: { massKg: 32, durability: 100, maxDurability: 100, hardness: 1.2, footprintRadiusM: 0.55 },
    crate: { massKg: 32, durability: 100, maxDurability: 100, hardness: 1.2, footprintRadiusM: 0.55 },
    lockbox: { massKg: 48, durability: 180, maxDurability: 180, hardness: 2.6, footprintRadiusM: 0.55 },
    lighthouse: { massKg: 18_000, durability: 5_200, maxDurability: 5_200, hardness: 3.8, footprintRadiusM: 1.6 },
    knowledge_pavilion: { massKg: 14_000, durability: 4_000, maxDurability: 4_000, hardness: 3.8, footprintRadiusM: 1.9 },
    native_cradle: { massKg: 4_500, durability: 2_000, maxDurability: 2_000, hardness: 3.2, footprintRadiusM: 1.1 },
    upright_piano: { massKg: 260, durability: 260, maxDurability: 260, hardness: 2.2, footprintRadiusM: 1.1 },
    piano: { massKg: 260, durability: 260, maxDurability: 260, hardness: 2.2, footprintRadiusM: 1.1 },
    cooking_stove: { massKg: 300, durability: 260, maxDurability: 260, hardness: 2.2, footprintRadiusM: 0.9 },
    smelter: { massKg: 300, durability: 260, maxDurability: 260, hardness: 2.2, footprintRadiusM: 0.9 },
    gramophone: { massKg: 48, durability: 90, maxDurability: 90, hardness: 1, footprintRadiusM: 0.7 },
    lectern: { massKg: 36, durability: 80, maxDurability: 80, hardness: 1, footprintRadiusM: 0.6 },
    bookshelf: { massKg: 140, durability: 160, maxDurability: 160, hardness: 1, footprintRadiusM: 0.9 },
    library_bookshelf: { massKg: 140, durability: 160, maxDurability: 160, hardness: 1, footprintRadiusM: 0.9 },
    craft_workbench: { massKg: 120, durability: 150, maxDurability: 150, hardness: 1, footprintRadiusM: 1 },
    workbench: { massKg: 120, durability: 150, maxDurability: 150, hardness: 1, footprintRadiusM: 1 },
    archive_desk: { massKg: 130, durability: 150, maxDurability: 150, hardness: 1, footprintRadiusM: 1 },
    journal_desk: { massKg: 55, durability: 90, maxDurability: 90, hardness: 1, footprintRadiusM: 0.8 },
    cottage: { massKg: 8_000, durability: 3_000, maxDurability: 3_000, hardness: 3.8, footprintRadiusM: 4.2 },
    house: { massKg: 9_000, durability: 3_000, maxDurability: 3_000, hardness: 3.8, footprintRadiusM: 4.4 },
    cafe: { massKg: 12_000, durability: 3_600, maxDurability: 3_600, hardness: 3.8, footprintRadiusM: 4.6 },
    hall: { massKg: 35_000, durability: 8_000, maxDurability: 8_000, hardness: 3.8, footprintRadiusM: 6 },
    town_hall: { massKg: 35_000, durability: 8_000, maxDurability: 8_000, hardness: 3.8, footprintRadiusM: 6 },
    library: { massKg: 28_000, durability: 7_200, maxDurability: 7_200, hardness: 3.8, footprintRadiusM: 5.6 },
    portal_arch: { massKg: 25_000, durability: 6_400, maxDurability: 6_400, hardness: 3.8, footprintRadiusM: 2.3 },
    portal: { massKg: 25_000, durability: 6_400, maxDurability: 6_400, hardness: 3.8, footprintRadiusM: 2.3 },
    fountain: { massKg: 18_000, durability: 6_000, maxDurability: 6_000, hardness: 3.8, footprintRadiusM: 3.6 },
    board: { massKg: 90, durability: 140, maxDurability: 140, hardness: 1.5, footprintRadiusM: 1.55 },
    bell: { massKg: 4_200, durability: 1_600, maxDurability: 1_600, hardness: 3.2, footprintRadiusM: 1.45 },
    notebox: { massKg: 65, durability: 110, maxDurability: 110, hardness: 1.2, footprintRadiusM: 1.0 },
  };
  if (table[key]) return { ...table[key]! };
  if (artifact.buildingKind) return { ...table.house! };
  if (artifact.portable) return { massKg: 4, durability: 40, maxDurability: 40, hardness: 1, footprintRadiusM: 0.4 };
  return { massKg: 24, durability: 80, maxDurability: 80, hardness: 1, footprintRadiusM: 0.7 };
};

export const resolveArtifactPhysics = (artifact: SemanticArtifact): ArtifactPhysics => {
  const fallback = catalogPhysics(artifact);
  const raw = artifact.physics;
  if (!raw) return fallback;
  const maxDurability = Number.isFinite(raw.maxDurability) && raw.maxDurability > 0 ? raw.maxDurability : fallback.maxDurability;
  return {
    massKg: Number.isFinite(raw.massKg) && raw.massKg > 0 ? raw.massKg : fallback.massKg,
    maxDurability,
    durability: Number.isFinite(raw.durability) ? clamp(raw.durability, 0, maxDurability) : fallback.durability,
    hardness: Number.isFinite(raw.hardness) && raw.hardness >= 0.5 ? raw.hardness : fallback.hardness,
    footprintRadiusM: Number.isFinite(raw.footprintRadiusM) && raw.footprintRadiusM > 0 ? raw.footprintRadiusM : fallback.footprintRadiusM,
  };
};

export const withResolvedPhysics = (artifact: SemanticArtifact): SemanticArtifact => ({
  ...artifact,
  physics: resolveArtifactPhysics(artifact),
});

export const canPocketArtifact = (artifact: SemanticArtifact): boolean =>
  resolveArtifactPhysics(artifact).massKg <= POCKET_MAX_MASS_KG;

export const slottedRelicsOf = (artifact: SemanticArtifact): MediaRelicMeta[] => {
  const station = artifact.station;
  if (!station) return artifact.relic ? [artifact.relic] : [];
  if (station.kind === 'gramophone' && station.gramophone.disc) return [station.gramophone.disc];
  if (station.kind === 'lectern' && station.lectern.relic) return [station.lectern.relic];
  if (station.kind === 'bookshelf') return station.bookshelf.slots.filter((slot): slot is MediaRelicMeta => !!slot);
  return [];
};

export const isCivicLandmark = (artifact: SemanticArtifact): boolean =>
  !!artifact.buildingKind || artifact.catalogId === 'upright_piano' || artifact.propKind === 'stall';

export const applyArtifactDamage = (
  artifact: SemanticArtifact,
  damage: number,
  now: number,
  opts: { eventId?: string; actorId?: PeerId } = {},
): { artifact: SemanticArtifact; destroyed: boolean; ejected: MediaRelicMeta[] } => {
  const physics = resolveArtifactPhysics(artifact);
  const actorId = opts.actorId ?? artifact.holderPeerId ?? artifact.creatorPeerId;
  const amount = Number.isFinite(damage) ? Math.max(0, damage) : 0;
  const hadLedger = Boolean(artifact.damageDeltas?.length || artifact.repairDeltas?.length);
  let damageDeltas = [...(artifact.damageDeltas ?? [])];
  const repairDeltas = [...(artifact.repairDeltas ?? [])];
  if (!hadLedger) damageDeltas = [...legacyDamageAnchor(artifact, physics, actorId), ...damageDeltas];
  if (amount > 0) {
    const event: ArtifactDamageEvent = {
      eventId: opts.eventId ?? nextLedgerEventId('dmg', artifact.artifactId, actorId, now, damageDeltas),
      damageDelta: amount,
      actorId,
      ts: now,
    };
    damageDeltas = compactOwnEvents(artifact.artifactId, actorId, 'dmg', [...damageDeltas, event], 'damageDelta');
  }
  const durability = composeArtifactDurability(physics.maxDurability, damageDeltas, repairDeltas);
  const destroyed = durability <= 0;
  return {
    destroyed,
    ejected: destroyed ? slottedRelicsOf(artifact) : [],
    artifact: {
      ...artifact,
      physics: { ...physics, durability },
      ...(damageDeltas.length ? { damageDeltas } : {}),
      ...(repairDeltas.length ? { repairDeltas } : {}),
      lastMutatedAt: now,
      lastWitnessedAt: now,
      ...(destroyed ? { dismantled: true } : {}),
    },
  };
};

export const applyArtifactRepair = (
  artifact: SemanticArtifact,
  materialItemId: string,
  now: number,
  opts: { eventId?: string; actorId?: PeerId } = {},
): { ok: true; artifact: SemanticArtifact; restored: number } | { ok: false; error: string } => {
  const physics = resolveArtifactPhysics(artifact);
  if (artifact.dismantled || physics.durability <= 0) return { ok: false, error: 'artifact_destroyed' };
  const amount = computeRepairAmount(materialItemId, physics.maxDurability);
  if (amount <= 0) return { ok: false, error: 'invalid_repair_material' };
  if (physics.durability >= physics.maxDurability) return { ok: false, error: 'already_repaired' };
  const actorId = opts.actorId ?? artifact.holderPeerId ?? artifact.creatorPeerId;
  const hadLedger = Boolean(artifact.damageDeltas?.length || artifact.repairDeltas?.length);
  let damageDeltas = [...(artifact.damageDeltas ?? [])];
  if (!hadLedger) damageDeltas = [...legacyDamageAnchor(artifact, physics, actorId), ...damageDeltas];
  const current = composeArtifactDurability(physics.maxDurability, damageDeltas, artifact.repairDeltas);
  if (current >= physics.maxDurability) return { ok: false, error: 'already_repaired' };
  const restored = Math.min(amount, physics.maxDurability - current);
  const event: ArtifactRepairEvent = {
    eventId: opts.eventId ?? nextLedgerEventId('rep', artifact.artifactId, actorId, now, artifact.repairDeltas ?? []),
    repairDelta: restored,
    actorId,
    ts: now,
  };
  const repairDeltas = compactOwnEvents(artifact.artifactId, actorId, 'rep', [...(artifact.repairDeltas ?? []), event], 'repairDelta');
  const durability = composeArtifactDurability(physics.maxDurability, damageDeltas, repairDeltas);
  return {
    ok: true,
    restored,
    artifact: {
      ...artifact,
      physics: { ...physics, durability },
      ...(damageDeltas.length ? { damageDeltas } : {}),
      ...(repairDeltas.length ? { repairDeltas } : {}),
      lastMutatedAt: now,
      lastWitnessedAt: now,
    },
  };
};
