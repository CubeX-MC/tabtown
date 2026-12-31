/**
 * Zero-DOM shared agent perception helpers:
 * - Salience-ranked artifact selection (prevents dense lamps/fences from crowding out stations & relics)
 * - Deterministic terrain surface & slope helpers shared by browser & daemon haul physics
 * - Rich non-stackable media inventory slot summaries
 * - Unified auditory perception (22m Gramophone playback, piano riffs, [H] SOS distress calls, soundEvents)
 */
import { computeFadeForProfile } from './fading.js';
import type { ActorInventory, ItemId } from './items.js';
import type { MediaRelicMeta, RelicForm, RelicKind } from './mediaRelic.js';
import { resolveArtifactPhysics, type HaulSurface } from './physics.js';
import { evaluateGramophoneState, evaluateSmelterState, summarizeStationForAgents } from './stations.js';
import { ROAD_HALF_WIDTH } from './world.js';
import { escapeUntrustedWorldText, wrapUntrustedArtifactText, type SemanticArtifact } from './v2_1.js';

export const CROUCH_STEALTH_RANGE_M = 3.5;
export const CHAT_PROXIMITY_RADIUS_M = 32;
export const CHAT_HEARING_LIMIT_M = 38;
export const DISTRESS_CALL_RADIUS_M = 45;
export const GRAMOPHONE_HEAR_RANGE_M = 22;
export const DISTRESS_HEAR_RANGE_M = DISTRESS_CALL_RADIUS_M;
export const PIANO_HEAR_RANGE_M = 18;
export const SOUND_RECENCY_MS = 30_000;
export const TOWN_PLAZA_RADIUS_M = 13;
export const SMALL_PLAZA_RADIUS_M = 6.5;

export interface SalienceActiveHaul {
  artifactId: string;
  leaderId: string;
  helperIds?: readonly string[];
  x: number;
  z: number;
  rot?: number;
  strain01: number;
  canMove: boolean;
  speedMultiplier?: number;
  totalForce?: number;
  loadRatio?: number;
  massKg?: number;
  hungerDrainPerMin?: number;
}

export interface RankedArtifact {
  artifact: SemanticArtifact;
  x: number;
  z: number;
  dist: number;
  tier: 1 | 2 | 3 | 4 | 5;
  score: number;
  durabilityRatio: number;
  lit?: boolean;
  fade01?: number;
  availableLocally?: boolean;
  isPlaying?: boolean;
  isBurning?: boolean;
  needsHelp?: boolean;
}

export interface PackSlotBrief {
  slotIndex: number;
  itemId: ItemId;
  qty: number;
  relicId?: string;
  relicTitle?: string;
  cid?: string;
  kind?: RelicKind;
  form?: RelicForm;
  fade01?: number;
  availableLocally?: boolean;
}

export interface RawSoundEvent {
  kind: string;
  actorPeerId: string;
  actorName?: string;
  targetId?: string;
  label?: string;
  pos: { x: number; y?: number; z: number };
  radiusM: number;
  ts: number;
}

export type ClarityLabel = 'crisp' | 'dusty' | 'warped' | 'faded';

export interface HeardSoundBrief {
  kind: string;
  sourceId?: string;
  actorName?: string;
  text: string;
  pos: { x: number; z: number };
  dist: number;
  radiusM: number;
  ts: number;
  fade01?: number;
  clarityLabel?: ClarityLabel;
}

const HIGH_VALUE_STATIONS = new Set([
  'gramophone',
  'lectern',
  'bookshelf',
  'archive_desk',
  'craft_workbench',
  'cooking_stove',
  'upright_piano',
  'piano',
  'plaza_microphone',
  'ballot_box',
  'painting_easel',
  'journal_desk',
  'library_bookshelf',
  'espresso_machine',
  'cafe_counter',
  'market_display',
  'campfire_hearth',
  'garden_bed',
  'party_table',
  'public_chalkboard',
  'icebox_cooler',
]);

const INTERACTIVE_LANDMARKS = new Set([
  'fountain',
  'bell',
  'board',
  'notebox',
  'portal_arch',
  'stall',
  'bench',
  'chair',
  'stool',
  'lamp',
]);

const DECORATIVE_PROPS = new Set(['fence', 'planter', 'statue', 'sculpture', 'signpost']);

export const terrainSurfaceAt = (x: number, z: number, chunkSize = 64): HaulSurface => {
  const cx = Math.floor(x / chunkSize + 0.5);
  const cz = Math.floor(z / chunkSize + 0.5);
  const lx = x - cx * chunkSize;
  const lz = z - cz * chunkSize;
  const plazaRadius = cx === 0 && cz === 0 ? TOWN_PLAZA_RADIUS_M : SMALL_PLAZA_RADIUS_M;
  if (Math.hypot(lx, lz) <= plazaRadius) return 'plaza';
  if (Math.abs(lx) < ROAD_HALF_WIDTH || Math.abs(lz) < ROAD_HALF_WIDTH) return 'road';
  return 'grass';
};

export const terrainSlopeTanAt = (
  x: number,
  z: number,
  nx: number,
  nz: number,
  heightFn: (px: number, pz: number) => number = () => 0,
): number => {
  const dist = Math.hypot(nx - x, nz - z);
  if (dist < 1e-4) return 0;
  return (heightFn(nx, nz) - heightFn(x, z)) / dist;
};

export const clarityLabelForFade = (fade01: number): ClarityLabel => {
  if (fade01 < 0.25) return 'crisp';
  if (fade01 < 0.5) return 'dusty';
  if (fade01 < 0.78) return 'warped';
  return 'faded';
};

const primaryRelicOf = (a: SemanticArtifact): MediaRelicMeta | null => {
  if (a.relic) return a.relic;
  const st = a.station;
  if (!st) return null;
  if (st.kind === 'gramophone') return st.gramophone.disc;
  if (st.kind === 'lectern') return st.lectern.relic;
  if (st.kind === 'bookshelf') {
    return st.bookshelf.slots.find((s): s is MediaRelicMeta => s !== null) ?? null;
  }
  return null;
};

const maxFadeOfArtifact = (a: SemanticArtifact, nowMs: number): number | undefined => {
  const relics: MediaRelicMeta[] = [];
  if (a.relic) relics.push(a.relic);
  if (a.station?.kind === 'gramophone' && a.station.gramophone.disc) relics.push(a.station.gramophone.disc);
  if (a.station?.kind === 'lectern' && a.station.lectern.relic) relics.push(a.station.lectern.relic);
  if (a.station?.kind === 'bookshelf') {
    for (const s of a.station.bookshelf.slots) if (s) relics.push(s);
  }
  if (!relics.length) return undefined;
  let worst = 0;
  for (const r of relics) {
    const f = computeFadeForProfile(r.lastTouchedAt, nowMs, r.kind === 'midi' ? 'midi_tape' : 'text_ink').fade01;
    if (f > worst) worst = f;
  }
  return worst;
};

export interface RankArtifactsOptions {
  maxDist?: number;
  fallbackPos?: (artifact: SemanticArtifact) => { x: number; z: number } | undefined;
  isBlobAvailable?: (cid: string) => boolean;
}

/**
 * Deterministic salience ranking so important stations, active hauls, playing gramophones,
 * damaged/faded objects, and loose relics always beat dense lamps, fences, and buildings.
 */
export const rankArtifactsBySalience = (
  artifacts: readonly SemanticArtifact[],
  observerPos: { x: number; z: number },
  activeHauls: readonly SalienceActiveHaul[],
  nowMs: number,
  opts: RankArtifactsOptions = {},
): RankedArtifact[] => {
  const haulById = new Map(activeHauls.map((h) => [h.artifactId, h]));
  const maxDist = opts.maxDist ?? Number.POSITIVE_INFINITY;
  const ranked: RankedArtifact[] = [];

  for (const artifact of artifacts) {
    if (artifact.dismantled) continue;
    const isCarried = artifact.parentKind === 'actor_inventory';
    const spot = artifact.pos ?? opts.fallbackPos?.(artifact) ?? (isCarried ? observerPos : undefined);
    if (!spot) continue;
    const haul = haulById.get(artifact.artifactId);
    const x = haul?.x ?? spot.x;
    const z = haul?.z ?? spot.z;
    const dist = isCarried ? 0 : Math.hypot(x - observerPos.x, z - observerPos.z);
    if (!isCarried && dist > maxDist && !haul && !(artifact.station?.kind === 'gramophone' && dist <= GRAMOPHONE_HEAR_RANGE_M)) continue;

    const physics = resolveArtifactPhysics(artifact);
    if (physics.durability <= 0) continue;
    const durabilityRatio = physics.durability / Math.max(1, physics.maxDurability);
    const needsHelp = !!haul && (haul.strain01 > 0.4 || !haul.canMove);
    const isPlaying = artifact.station?.kind === 'gramophone' && dist <= GRAMOPHONE_HEAR_RANGE_M
      ? evaluateGramophoneState(artifact.station.gramophone, nowMs).isPlaying
      : false;
    const isBurning = artifact.station?.kind === 'smelter'
      ? evaluateSmelterState(artifact.station.smelter, nowMs).isBurning
      : false;
    const fade01 = maxFadeOfArtifact(artifact, nowMs);
    const relic = primaryRelicOf(artifact);
    const availableLocally = relic?.cid
      ? (opts.isBlobAvailable ? opts.isBlobAvailable(relic.cid) : undefined)
      : undefined;
    const lit = artifact.propKind === 'lamp'
      ? !(artifact.activityKind === 'off' || artifact.stateText === 'off')
      : undefined;

    const kindKey = artifact.station?.kind ?? artifact.catalogId ?? artifact.propKind ?? '';
    const isHighStation = HIGH_VALUE_STATIONS.has(kindKey) || (artifact.catalogId ? HIGH_VALUE_STATIONS.has(artifact.catalogId) : false);
    const isLooseRelic = !!artifact.relic;
    const isLandmark = artifact.propKind ? INTERACTIVE_LANDMARKS.has(artifact.propKind) : false;
    const isDecorative = !!artifact.buildingKind || (artifact.propKind ? DECORATIVE_PROPS.has(artifact.propKind) : false);

    let tier: 1 | 2 | 3 | 4 | 5 = 5;
    let baseScore = 100;
    if (needsHelp) {
      tier = 1;
      baseScore = 1000;
    } else if (isPlaying || isBurning) {
      tier = 2;
      baseScore = isPlaying ? 840 : 800;
    } else if (durabilityRatio < 0.75 || (fade01 !== undefined && fade01 >= 0.5)) {
      tier = 3;
      baseScore = (fade01 !== undefined && fade01 >= 0.5 ? 640 : 600) + (isHighStation || isLooseRelic ? 40 : 0);
    } else if (isCarried) {
      tier = 4;
      baseScore = 495;
    } else if ((isHighStation || isLooseRelic || isLandmark) && dist <= 14) {
      tier = 4;
      if (isLooseRelic) baseScore = 490;
      else if (isHighStation) baseScore = 470;
      else if (artifact.propKind === 'lamp') baseScore = 360;
      else if (artifact.propKind === 'bench' || artifact.propKind === 'chair' || artifact.propKind === 'stool') baseScore = 400;
      else baseScore = 425;
    } else if (isHighStation || isLooseRelic) {
      tier = 4;
      baseScore = 300;
    } else if (isDecorative) {
      tier = 5;
      baseScore = artifact.buildingKind ? 120 : 80;
    } else if (dist <= 14) {
      tier = 4;
      baseScore = 340;
    }

    const proxBonus = Math.max(0, 40 - dist * 1.5);
    const score = Math.round((baseScore + proxBonus) * 100) / 100;
    ranked.push({
      artifact,
      x,
      z,
      dist,
      tier,
      score,
      durabilityRatio,
      ...(lit !== undefined ? { lit } : {}),
      ...(fade01 !== undefined ? { fade01 } : {}),
      ...(availableLocally !== undefined ? { availableLocally } : {}),
      ...(isPlaying ? { isPlaying } : {}),
      ...(isBurning ? { isBurning } : {}),
      ...(needsHelp ? { needsHelp } : {}),
    });
  }

  return ranked.sort((a, b) =>
    b.score - a.score ||
    a.dist - b.dist ||
    (a.artifact.artifactId < b.artifact.artifactId ? -1 : a.artifact.artifactId > b.artifact.artifactId ? 1 : 0),
  );
};

export const summarizePackSlots = (
  inventory: ActorInventory,
  nowMs: number,
  isBlobAvailable?: (cid: string) => boolean,
): PackSlotBrief[] => {
  const out: PackSlotBrief[] = [];
  inventory.slots.forEach((slot, slotIndex) => {
    if (!slot || slot.kind !== 'item') return;
    const relic = slot.relic;
    const fade01 = relic
      ? computeFadeForProfile(relic.lastTouchedAt, nowMs, relic.kind === 'midi' ? 'midi_tape' : 'text_ink').fade01
      : undefined;
    out.push({
      slotIndex,
      itemId: slot.itemId,
      qty: slot.qty,
      ...(relic ? {
        relicId: relic.id,
        relicTitle: escapeUntrustedWorldText(relic.title, 48),
        ...(relic.cid ? { cid: relic.cid } : {}),
        kind: relic.kind,
        form: relic.form,
        fade01,
        ...(relic.cid && isBlobAvailable ? { availableLocally: isBlobAvailable(relic.cid) } : {}),
      } : {}),
    });
  });
  return out;
};

const fmtSec = (sec: number): string => {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export const collectHeardSounds = (params: {
  observerPos: { x: number; z: number };
  artifacts: readonly SemanticArtifact[];
  soundEvents: readonly RawSoundEvent[];
  nowMs: number;
  selfPeerId?: string;
  limit?: number;
}): HeardSoundBrief[] => {
  const { observerPos, artifacts, soundEvents, nowMs, selfPeerId, limit = 8 } = params;
  const out: HeardSoundBrief[] = [];

  for (const a of artifacts) {
    if (a.dismantled || a.station?.kind !== 'gramophone' || !a.pos) continue;
    const g = a.station.gramophone;
    const view = evaluateGramophoneState(g, nowMs);
    if (!view.isPlaying || !g.disc) continue;
    const dist = Math.hypot(a.pos.x - observerPos.x, a.pos.z - observerPos.z);
    if (dist > GRAMOPHONE_HEAR_RANGE_M) continue;
    const fade01 = computeFadeForProfile(g.disc.lastTouchedAt, nowMs, 'midi_tape').fade01;
    const clarityLabel = clarityLabelForFade(fade01);
    const title = escapeUntrustedWorldText(g.disc.title, 48);
    out.push({
      kind: 'gramophone',
      sourceId: a.artifactId,
      text: `Music playing "${title}" (${fmtSec(view.offsetSec)}/${fmtSec(g.durationSec)}, ${clarityLabel})`,
      pos: { x: a.pos.x, z: a.pos.z },
      dist,
      radiusM: GRAMOPHONE_HEAR_RANGE_M,
      ts: nowMs,
      fade01,
      clarityLabel,
    });
  }

  for (const evt of soundEvents) {
    if (selfPeerId && evt.actorPeerId === selfPeerId && evt.kind !== 'distress' && evt.kind !== 'piano') continue;
    if (nowMs - evt.ts > SOUND_RECENCY_MS) continue;
    const dist = Math.hypot(evt.pos.x - observerPos.x, evt.pos.z - observerPos.z);
    const range = evt.kind === 'distress' ? Math.max(evt.radiusM, DISTRESS_HEAR_RANGE_M) : evt.radiusM;
    if (dist > range) continue;
    const who = evt.actorName ? escapeUntrustedWorldText(evt.actorName, 24) : evt.actorPeerId.slice(0, 8);
    const label = evt.label ? escapeUntrustedWorldText(evt.label, 48) : '';
    const text = evt.kind === 'distress'
      ? `SOS distress call from ${who} (${dist.toFixed(1)}m away)`
      : evt.kind === 'piano'
        ? `Piano melody from ${who}${label ? `: ${label}` : ''} (${dist.toFixed(1)}m)`
        : `${escapeUntrustedWorldText(evt.kind, 24)} from ${who} (${dist.toFixed(1)}m)`;
    out.push({
      kind: evt.kind,
      ...(evt.targetId ? { sourceId: evt.targetId } : {}),
      actorName: who,
      text,
      pos: { x: evt.pos.x, z: evt.pos.z },
      dist,
      radiusM: range,
      ts: evt.ts,
    });
  }

  const urgency = (k: string) => (k === 'distress' ? 0 : k === 'gramophone' ? 1 : k === 'piano' ? 2 : 3);
  return out.sort((a, b) => urgency(a.kind) - urgency(b.kind) || a.dist - b.dist).slice(0, limit);
};

export const formatCompactArtifactLine = (ranked: RankedArtifact, nowMs: number): string => {
  const { artifact, dist, durabilityRatio, lit, fade01, isPlaying, isBurning, needsHelp, availableLocally } = ranked;
  const flags: string[] = [];
  if (needsHelp) flags.push('HAUL_HELP');
  if (isPlaying) flags.push('PLAYING');
  if (isBurning) flags.push('BURNING');
  if (lit !== undefined) flags.push(lit ? 'LIT' : 'OFF');
  if (durabilityRatio < 0.75) flags.push(`HP:${Math.round(durabilityRatio * 100)}%`);
  if (fade01 !== undefined && fade01 >= 0.25) flags.push(`FADE:${Math.round(fade01 * 100)}%`);
  if (availableLocally === false) flags.push('0_SEEDERS');
  const station = summarizeStationForAgents(artifact, nowMs);
  const fenced = wrapUntrustedArtifactText(artifact).boundary;
  const tagStr = flags.length ? ` [${flags.join(',')}]` : '';
  const kind = artifact.catalogId ?? artifact.propKind ?? artifact.buildingKind ?? 'artifact';
  return `${dist.toFixed(1)}m ${kind}${tagStr}${station ? ` ${station}` : ''} ${fenced}`;
};
