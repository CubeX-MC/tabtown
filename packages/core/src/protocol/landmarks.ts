import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import type * as Y from 'yjs';
import type { ChunkKey, PeerId, SignedEnvelope, Vec3 } from '../adapters/index.js';
import { isPeerId } from './agentCard.js';
import { escapeUntrustedWorldText, type SemanticArtifact } from './v2_1.js';
import { MAX_LANDMARKS_PER_CHUNK } from './limits.js';
import { writeCollectionEntry } from './crdtQuota.js';
import { chunkAt } from './world.js';

export { MAX_LANDMARKS_PER_CHUNK };

/**
 * Shared Yjs SemanticLandmark schema, deterministic natural IDs, concurrent name merge,
 * tombstone lifecycle, and salience eligibility rules.
 * Strictly zero DOM, zero Three.js, zero Node-only imports.
 */
export const LANDMARKS_MAP_NAME = 'landmarks';
export const MAX_LANDMARK_NAME = 32;

export type LandmarkStatus = 'active' | 'destroyed';
export type LandmarkSource = 'built' | 'natural' | 'seed';

export interface SemanticLandmark {
  id: string;
  kind: string;
  chunk: ChunkKey;
  pos: Vec3;
  ownerId?: PeerId;
  source: LandmarkSource;
  canonical_name: string | null;
  aliases: Record<string, string>;
  named_by: string | null;
  named_at: number | null;
  status: LandmarkStatus;
  destroyed_at?: number | null;
  ruin_pos?: Vec3;
  updated_at: number;
  /** View-only marker for a landmark synthesized from an artifact without a persisted base record. */
  projected?: boolean;
}

export interface LandmarkBaseEntry {
  entryKind: 'base';
  id: string;
  landmarkId: string;
  kind: string;
  chunk: ChunkKey;
  pos: Vec3;
  ownerId?: PeerId;
  source: LandmarkSource;
  initialName?: string | null;
  namedBy?: string | null;
  namedAt?: number | null;
  createdAt: number;
}

export interface LandmarkNameClaim {
  entryKind: 'name';
  id: string;
  landmarkId: string;
  name: string;
  named_by: string;
  peerId: PeerId;
  named_at: number;
}

export interface LandmarkTombstone {
  entryKind: 'tombstone';
  id: string;
  landmarkId: string;
  destroyed_by: PeerId;
  destroyed_at: number;
  ruin_pos?: Vec3;
}

export type LandmarkCrdtEntry = LandmarkBaseEntry | LandmarkNameClaim | LandmarkTombstone;

/** Deterministic ID for natural landmarks derived from worldSeed + quantized XZ coordinates (+ kind). */
export const naturalLandmarkId = (
  worldSeed: string | number,
  x: number,
  z: number,
  kind = 'natural',
  quantizeM = 0.5,
): string => {
  const step = quantizeM > 0 ? quantizeM : 0.5;
  const qx = Math.round(x / step) * step;
  const qz = Math.round(z / step) * step;
  const safeKind = kind.trim().toLowerCase().slice(0, 24) || 'natural';
  const digest = bytesToHex(sha256(utf8ToBytes(`${worldSeed}|${qx}|${qz}|${safeKind}`)));
  return `nat_${digest.slice(0, 16)}`;
};

/** Generates a collision-resistant unique ID for newly built landmarks (zero Node imports). */
export const createBuiltLandmarkId = (): string => {
  const bytes = new Uint8Array(6);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  return `lm_${Date.now().toString(36)}_${bytesToHex(bytes)}`;
};

export const landmarkBaseKey = (landmarkId: string): string => landmarkId;
export const landmarkNameKey = (landmarkId: string, peerId: PeerId, _namedAt?: number): string =>
  `name:${landmarkId}:${peerId.slice(0, 16)}`;
export const landmarkTombstoneKey = (landmarkId: string, peerId: PeerId): string =>
  `tomb:${landmarkId}:${peerId.slice(0, 16)}`;

const LANDMARK_ELIGIBLE_KINDS = new Set<string>([
  // Buildings
  'library', 'town_hall', 'hall', 'cafe', 'market', 'workshop', 'canteen', 'clinic', 'house', 'cottage',
  // Civic & interactive landmarks
  'fountain', 'board', 'bell', 'notebox', 'portal_arch', 'portal', 'portal_gate',
  'stall', 'turing_stall', 'lighthouse', 'knowledge_pavilion', 'sculpture', 'statue', 'native_cradle', 'signpost',
  // Blueprints
  'hut', 'tower', 'pavilion', 'plaza_arch',
  // High-value interactive stations
  'gramophone', 'lectern', 'bookshelf', 'archive_desk', 'craft_workbench', 'cooking_stove',
  'upright_piano', 'piano', 'plaza_microphone', 'ballot_box', 'painting_easel', 'journal_desk',
  'library_bookshelf', 'espresso_machine', 'cafe_counter', 'market_display', 'campfire_hearth',
  'party_table', 'public_chalkboard', 'icebox_cooler',
  // Natural wonders (keep layout WonderSite kinds and canonical aliases eligible)
  'wonder', 'pond', 'spire', 'elder', 'elder_tree', 'monolith', 'ruins', 'ruin', 'arch', 'ribs', 'windmill', 'oasis',
]);

const LANDMARK_EXCLUDED_KINDS = new Set<string>([
  'fence', 'cube_block', 'wall', 'foundation', 'floor',
  'lamp', 'street_lamp', 'lantern', 'chair', 'stool', 'bench',
  'bush', 'flowers', 'flower', 'rock', 'grass', 'tree', 'pine', 'media_relic', 'garden_bed',
]);

/** Salience gate: only interactive station, building, or landmark-grade entities enter the landmark table. */
export const isLandmarkKindEligible = (kind: string | undefined): boolean => {
  if (!kind) return false;
  const k = kind.trim().toLowerCase();
  if (!k || LANDMARK_EXCLUDED_KINDS.has(k)) return false;
  return LANDMARK_ELIGIBLE_KINDS.has(k);
};

export const isLandmarkEligible = (artifact: Pick<SemanticArtifact, 'buildingKind' | 'propKind' | 'catalogId' | 'station' | 'relic' | 'portable' | 'physics' | 'parentKind'>): boolean => {
  if (artifact.parentKind !== 'chunk_ground') return false;
  if (artifact.relic) return false;
  if (artifact.portable && (artifact.physics?.massKg ?? 0) <= 5) return false;
  const kind = artifact.buildingKind ?? artifact.propKind ?? artifact.catalogId ?? artifact.station?.kind;
  if (kind && LANDMARK_EXCLUDED_KINDS.has(kind.toLowerCase())) return false;
  if (artifact.buildingKind || artifact.station) return true;
  return isLandmarkKindEligible(kind);
};

const cleanLandmarkName = (raw: string | null | undefined): string | null => {
  if (typeof raw !== 'string') return null;
  const cleaned = escapeUntrustedWorldText(raw, MAX_LANDMARK_NAME).trim();
  return cleaned.length > 0 ? cleaned : null;
};

const isVec3Like = (v: unknown): v is Vec3 => {
  const p = v as Partial<Vec3> | null;
  return !!p && typeof p.x === 'number' && Number.isFinite(p.x) && typeof p.z === 'number' && Number.isFinite(p.z);
};

export const isLandmarkCrdtEntry = (v: unknown): v is LandmarkCrdtEntry => {
  const e = v as Partial<LandmarkCrdtEntry> | null;
  if (!e || typeof e !== 'object' || typeof e.id !== 'string' || !e.id.length || e.id.length > 128) return false;
  if (typeof e.landmarkId !== 'string' || !e.landmarkId.length || e.landmarkId.length > 64) return false;
  if (e.entryKind === 'base') {
    const b = e as Partial<LandmarkBaseEntry>;
    return (
      b.id === b.landmarkId &&
      typeof b.kind === 'string' && b.kind.length >= 1 && b.kind.length <= 32 &&
      typeof b.chunk === 'string' && b.chunk.length >= 3 && b.chunk.length <= 16 &&
      isVec3Like(b.pos) &&
      (b.ownerId === undefined || isPeerId(b.ownerId)) &&
      (b.source === 'built' || b.source === 'natural' || b.source === 'seed') &&
      typeof b.createdAt === 'number' && Number.isFinite(b.createdAt)
    );
  }
  if (e.entryKind === 'name') {
    const n = e as Partial<LandmarkNameClaim>;
    return (
      isPeerId(n.peerId) &&
      typeof n.name === 'string' && n.name.trim().length >= 1 && n.name.length <= MAX_LANDMARK_NAME &&
      typeof n.named_by === 'string' && n.named_by.length >= 1 && n.named_by.length <= 64 &&
      typeof n.named_at === 'number' && Number.isFinite(n.named_at)
    );
  }
  if (e.entryKind === 'tombstone') {
    const t = e as Partial<LandmarkTombstone>;
    return (
      isPeerId(t.destroyed_by) &&
      typeof t.destroyed_at === 'number' && Number.isFinite(t.destroyed_at) &&
      (t.ruin_pos === undefined || isVec3Like(t.ruin_pos))
    );
  }
  return false;
};

/** Derives a landmark base entry from an eligible grounded SemanticArtifact. */
export const artifactToLandmarkBase = (
  artifact: SemanticArtifact,
  chunk: ChunkKey,
  opts: { initialName?: string | null; source?: LandmarkSource } = {},
): LandmarkBaseEntry | null => {
  if (!isLandmarkEligible(artifact) || !artifact.pos) return null;
  const kind = (artifact.buildingKind ?? artifact.propKind ?? artifact.catalogId ?? artifact.station?.kind ?? 'landmark').slice(0, 32);
  const initialName = opts.initialName !== undefined ? cleanLandmarkName(opts.initialName) : cleanLandmarkName(artifact.name);
  const isSeed = artifact.creatorPeerId === '0'.repeat(64);
  const source: LandmarkSource = opts.source ?? (isSeed ? 'seed' : 'built');
  if (source === 'built' && !isPeerId(artifact.creatorPeerId)) return null;
  return {
    entryKind: 'base',
    id: artifact.artifactId,
    landmarkId: artifact.artifactId,
    kind,
    chunk,
    pos: { x: artifact.pos.x, y: artifact.pos.y ?? 0, z: artifact.pos.z },
    ...(!isSeed ? { ownerId: artifact.creatorPeerId } : {}),
    source,
    initialName,
    namedBy: initialName ? artifact.creatorPeerId : null,
    namedAt: initialName ? artifact.createdAt : null,
    createdAt: artifact.createdAt,
  };
};

/**
 * Deterministic CRDT composer for SemanticLandmarks:
 * - A linked live Artifact position is the single source of truth for the landmark coordinates.
 * - Owner/creator names resolve by LWW `(named_at DESC, peerId ASC, id ASC)`; non-owner
 *   names never overwrite `canonical_name` and are preserved in `aliases[named_by]`.
 * - Ownerless natural landmarks apply the same deterministic LWW ordering to all claims.
 * - Destruction tombstones are monotonic: once destroyed, stale active base writes never resurrect it.
 */
export const composeLandmarks = (
  entries: readonly LandmarkCrdtEntry[],
  seeds: readonly SemanticLandmark[] = [],
  artifacts: readonly SemanticArtifact[] = [],
): SemanticLandmark[] => {
  const byId = new Map<string, {
    base?: LandmarkBaseEntry;
    seed?: SemanticLandmark;
    claims: LandmarkNameClaim[];
    tombstones: LandmarkTombstone[];
  }>();

  const slot = (id: string) => {
    let s = byId.get(id);
    if (!s) {
      s = { claims: [], tombstones: [] };
      byId.set(id, s);
    }
    return s;
  };

  for (const seed of seeds) slot(seed.id).seed = seed;
  const liveArtifact = new Map<string, SemanticArtifact>();
  for (const artifact of artifacts) {
    liveArtifact.set(artifact.artifactId, artifact);
  }

  for (const entry of entries) {
    const s = slot(entry.landmarkId);
    if (entry.entryKind === 'base') {
      if (entry.ownerId !== undefined && !isPeerId(entry.ownerId)) continue;
      // Deterministic earliest base wins for immutable fields (id, pos, kind, source).
      if (
        !s.base ||
        entry.createdAt < s.base.createdAt ||
        (entry.createdAt === s.base.createdAt && (entry.ownerId ?? '') < (s.base.ownerId ?? ''))
      ) {
        s.base = entry;
      }
      if (entry.initialName) {
        s.claims.push({
          entryKind: 'name',
          id: `base:${entry.landmarkId}:${entry.ownerId ?? '0'}`,
          landmarkId: entry.landmarkId,
          name: cleanLandmarkName(entry.initialName) ?? entry.initialName,
          named_by: entry.namedBy ?? entry.ownerId ?? 'system',
          peerId: entry.ownerId ?? ('0'.repeat(64) as PeerId),
          named_at: entry.namedAt ?? entry.createdAt,
        });
      }
    } else if (entry.entryKind === 'name') {
      const cleaned = cleanLandmarkName(entry.name);
      if (cleaned) s.claims.push({ ...entry, name: cleaned });
    } else if (entry.entryKind === 'tombstone') {
      s.tombstones.push(entry);
    }
  }

  const out: SemanticLandmark[] = [];
  for (const [id, s] of byId) {
    const base = s.base;
    const seed = s.seed;
    if (!base && !seed) continue;

    const claims = [...s.claims];
    if (seed?.canonical_name && (!claims.length || (seed.ownerId && !claims.some((c) => c.peerId === seed.ownerId)))) {
      claims.push({
        entryKind: 'name',
        id: `seed:${id}`,
        landmarkId: id,
        name: seed.canonical_name,
        named_by: seed.named_by ?? 'system',
        peerId: seed.ownerId ?? ('0'.repeat(64) as PeerId),
        named_at: seed.named_at ?? seed.updated_at,
      });
    }
    const linked = liveArtifact.get(id);
    const linkedPos = linked?.pos ? { x: linked.pos.x, y: linked.pos.y ?? 0, z: linked.pos.z } : undefined;
    const linkedDestroyed = linked?.dismantled === true;
    const linkedDestroyedAt = linkedDestroyed
      ? Math.max(0, Number.isFinite(linked?.lastMutatedAt) ? linked!.lastMutatedAt : (linked?.createdAt ?? 0))
      : undefined;
    const earliestTombstone = s.tombstones.length
      ? [...s.tombstones].sort((a, b) => a.destroyed_at - b.destroyed_at || (a.destroyed_by < b.destroyed_by ? -1 : 1))[0]!
      : undefined;
    const destroyed = Boolean(earliestTombstone) || seed?.status === 'destroyed' || linkedDestroyed;
    const destroyedTimes = [
      earliestTombstone?.destroyed_at,
      seed?.status === 'destroyed' ? (seed.destroyed_at ?? seed.updated_at) : undefined,
      linkedDestroyedAt,
    ].filter((t): t is number => typeof t === 'number' && Number.isFinite(t));
    const destroyedAt = destroyedTimes.length ? Math.min(...destroyedTimes) : null;
    // Once destroyed a landmark cannot accept later renames. Earlier names remain visible.
    const acceptedClaims = destroyed && destroyedAt !== null
      ? claims.filter((c) => c.named_at <= destroyedAt)
      : claims;
    const orderClaims = (list: LandmarkNameClaim[]) => [...list].sort((a, b) =>
      b.named_at - a.named_at ||
      (a.peerId < b.peerId ? -1 : a.peerId > b.peerId ? 1 : 0) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
    const ordered = orderClaims(acceptedClaims);
    const ownerId = base?.ownerId ?? seed?.ownerId;
    // Only the owner/creator can change the canonical name. Ownerless natural
    // landmarks allow all naming claims to compete under the same LWW order.
    const canonicalOrder = orderClaims(ownerId ? acceptedClaims.filter((c) => c.peerId === ownerId) : acceptedClaims);
    const winner = canonicalOrder[0];
    const aliases: Record<string, string> = { ...(seed?.aliases ?? {}) };
    for (const c of ordered) {
      if (c === winner) continue;
      if (c.name === winner?.name && c.named_by === winner?.named_by) continue;
      if (!(c.named_by in aliases)) aliases[c.named_by] = c.name;
    }

    const pos = linkedPos ?? base?.pos ?? seed!.pos;
    const updatedAt = Math.max(
      base?.createdAt ?? 0,
      seed?.updated_at ?? 0,
      ...acceptedClaims.map((c) => c.named_at),
      earliestTombstone?.destroyed_at ?? 0,
      linked?.lastMutatedAt ?? linked?.createdAt ?? 0,
    );

    out.push({
      id,
      kind: base?.kind ?? seed!.kind,
      chunk: linkedPos ? chunkAt(linkedPos) : (base?.chunk ?? seed!.chunk),
      pos: { x: pos.x, y: pos.y ?? 0, z: pos.z },
      ...(base?.ownerId ?? seed?.ownerId ? { ownerId: (base?.ownerId ?? seed?.ownerId)! } : {}),
      source: base?.source ?? seed!.source,
      canonical_name: winner ? winner.name : null,
      aliases,
      named_by: winner ? winner.named_by : null,
      named_at: winner ? winner.named_at : null,
      status: destroyed ? 'destroyed' : 'active',
      ...(destroyed ? {
        destroyed_at: destroyedAt ?? updatedAt,
        ruin_pos: earliestTombstone?.ruin_pos ?? seed?.ruin_pos ?? { x: pos.x, y: pos.y ?? 0, z: pos.z },
      } : {}),
      updated_at: updatedAt,
    });
  }

  return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
};

/** Helper to convert eligible starter seed artifacts into initial virtual landmarks. */
export const seedLandmarksFromArtifacts = (
  artifacts: readonly SemanticArtifact[],
  chunk: ChunkKey,
): SemanticLandmark[] => {
  const out: SemanticLandmark[] = [];
  for (const a of artifacts) {
    if (!isLandmarkEligible(a) || !a.pos) continue;
    const base = artifactToLandmarkBase(a, chunk, { source: 'seed' });
    if (!base) continue;
    out.push({
      id: base.id,
      kind: base.kind,
      chunk: base.chunk,
      pos: base.pos,
      ...(base.ownerId ? { ownerId: base.ownerId } : {}),
      source: base.source,
      canonical_name: base.initialName ?? null,
      aliases: {},
      named_by: base.namedBy ?? null,
      named_at: base.namedAt ?? null,
      status: a.dismantled ? 'destroyed' : 'active',
      ...(a.dismantled ? { destroyed_at: a.lastMutatedAt, ruin_pos: { ...base.pos } } : {}),
      updated_at: a.lastMutatedAt || a.createdAt,
    });
  }
  return out;
};

/** Writes a base landmark entry into a shared Y.Map (`landmarks`). Supports optional envelope signing. */
export const syncLandmarkToDoc = (
  doc: Y.Doc,
  entry: LandmarkBaseEntry,
  sign?: (payload: LandmarkCrdtEntry) => SignedEnvelope<LandmarkCrdtEntry>,
): boolean => {
  const map = doc.getMap<unknown>(LANDMARKS_MAP_NAME);
  if (map.has(entry.id)) return true;
  if (!isLandmarkCrdtEntry(entry) || entry.entryKind !== 'base') return false;
  if (entry.source === 'built' && (!entry.ownerId || !isPeerId(entry.ownerId))) return false;
  const value = sign ? sign(entry) : entry;
  if (sign && entry.ownerId) {
    const env = value as Partial<SignedEnvelope<unknown>> | null;
    if (!env || env.senderPeerId !== entry.ownerId) return false;
  }
  return writeCollectionEntry(doc, 'landmarks', entry.id, value);
};

/** Appends a naming proposal into the shared Y.Map (`landmarks`) without clobbering concurrent proposals. */
export const proposeLandmarkNameInDoc = (
  doc: Y.Doc,
  input: { landmarkId: string; name: string; namedBy: string; peerId: PeerId; namedAt: number },
  sign?: (payload: LandmarkCrdtEntry) => SignedEnvelope<LandmarkCrdtEntry>,
): LandmarkNameClaim | null => {
  const cleaned = cleanLandmarkName(input.name);
  if (!cleaned) return null;
  const id = landmarkNameKey(input.landmarkId, input.peerId);
  const existingRaw = doc.getMap<unknown>(LANDMARKS_MAP_NAME).get(id);
  if (existingRaw && typeof existingRaw === 'object') {
    const existing = ('payload' in existingRaw
      ? (existingRaw as { payload?: unknown }).payload
      : existingRaw) as Partial<LandmarkNameClaim> | null;
    if (existing?.entryKind === 'name' && existing.peerId === input.peerId && (existing.named_at ?? -Infinity) >= input.namedAt) {
      return null;
    }
  }
  // Tombstones are monotonic: a destroyed landmark never accepts another rename.
  for (const raw of doc.getMap<unknown>(LANDMARKS_MAP_NAME).values()) {
    const value = raw && typeof raw === 'object' && 'payload' in raw
      ? (raw as { payload?: unknown }).payload
      : raw;
    if (value && typeof value === 'object'
      && (value as Partial<LandmarkTombstone>).entryKind === 'tombstone'
      && (value as Partial<LandmarkTombstone>).landmarkId === input.landmarkId) return null;
  }
  const claim: LandmarkNameClaim = {
    entryKind: 'name',
    id,
    landmarkId: input.landmarkId,
    name: cleaned,
    named_by: input.namedBy.slice(0, 64),
    peerId: input.peerId,
    named_at: input.namedAt,
  };
  const value = sign ? sign(claim) : claim;
  if (sign) {
    const env = value as Partial<SignedEnvelope<unknown>> | null;
    if (!env || env.senderPeerId !== input.peerId) return null;
  }
  const written = writeCollectionEntry(doc, 'landmarks', id, value);
  if (!written) return null;
  return claim;
};

/** Writes a monotonic destruction tombstone into the shared Y.Map (`landmarks`). */
export const destroyLandmarkInDoc = (
  doc: Y.Doc,
  input: { landmarkId: string; destroyedBy: PeerId; destroyedAt: number; ruinPos?: Vec3 },
  sign?: (payload: LandmarkCrdtEntry) => SignedEnvelope<LandmarkCrdtEntry>,
): LandmarkTombstone => {
  const id = landmarkTombstoneKey(input.landmarkId, input.destroyedBy);
  const tomb: LandmarkTombstone = {
    entryKind: 'tombstone',
    id,
    landmarkId: input.landmarkId,
    destroyed_by: input.destroyedBy,
    destroyed_at: input.destroyedAt,
    ...(input.ruinPos ? { ruin_pos: { x: input.ruinPos.x, y: input.ruinPos.y ?? 0, z: input.ruinPos.z } } : {}),
  };
  writeCollectionEntry(doc, 'landmarks', id, sign ? sign(tomb) : tomb);
  return tomb;
};

/**
 * Reads and merges all SemanticLandmark records from a Y.Doc.
 * Accepts both raw entries (headless tests) and SignedEnvelopes verified via `verifyEnv`.
 */
export const readLandmarksFromDoc = (
  doc: Y.Doc,
  opts: {
    seeds?: readonly SemanticLandmark[];
    artifacts?: readonly SemanticArtifact[];
    verifyEnv?: (env: SignedEnvelope<unknown>) => boolean;
  } = {},
): SemanticLandmark[] => {
  const map = doc.getMap<unknown>(LANDMARKS_MAP_NAME);
  const entries: LandmarkCrdtEntry[] = [];
  for (const [key, raw] of map.entries()) {
    if (!raw || typeof raw !== 'object') continue;
    const maybeEnv = raw as Partial<SignedEnvelope<unknown>>;
    if ('payload' in maybeEnv && 'signature' in maybeEnv && 'senderPeerId' in maybeEnv) {
      if (opts.verifyEnv && !opts.verifyEnv(raw as SignedEnvelope<unknown>)) continue;
      const payload = maybeEnv.payload;
      if (!isLandmarkCrdtEntry(payload) || payload.id !== key) continue;
      if (payload.entryKind === 'base') {
        if (payload.source === 'built' && !payload.ownerId) continue;
        if (payload.ownerId && payload.ownerId !== maybeEnv.senderPeerId) continue;
      }
      if (payload.entryKind === 'name' && payload.peerId !== maybeEnv.senderPeerId) continue;
      if (payload.entryKind === 'tombstone' && payload.destroyed_by !== maybeEnv.senderPeerId) continue;
      entries.push(payload);
    } else if (isLandmarkCrdtEntry(raw) && raw.id === key) {
      entries.push(raw);
    }
  }
  return composeLandmarks(entries, opts.seeds, opts.artifacts);
};
