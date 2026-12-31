import * as Y from 'yjs';
import { canonicalJson, isEnvelopeShape, verifyEnvelope } from '../crypto/signing.js';
import type { PeerId, SignedEnvelope } from '../adapters/index.js';
import { isGenesisCore } from '../native/harness.js';
import { isAuthentic, isDisputeRecord, isSignedClaim } from './claims.js';
import { COLLECTION_LIMITS } from './constants.js';
import { isIncidentEvidence } from './conflict.js';
import { isAnimalRecord } from './ecology.js';
import { isCropPlotRecord } from './farming.js';
import { isGroundItemRecord, isPhysicalContainer } from './items.js';
import { isLandmarkCrdtEntry } from './landmarks.js';
import { isMediaRelicMeta } from './mediaRelic.js';
import { isArtifactStateRecord } from './artifactSync.js';
import {
  collectionEntryAuthor,
  collectionEntryTimestamp,
  writeCollectionEntry,
  type CrdtCollectionName,
  type WriteCollectionEntryOptions,
} from './crdtQuota.js';
import {
  isActivationRecord,
  isBulletinNote,
  isPlacedProp,
  isPoseRecord,
  isPortalAnchor,
  isSemanticArtifact,
  isVoxelEditRecord,
  isVoxelTagRecord,
  isWitnessRecord,
  isWorldLogEntry,
} from './validator.js';
import { NATIVE_SERVICE_KIND } from './v2_2.js';

/**
 * Inbound CRDT staging firewall.
 *
 * Incoming Yjs updates are merged into an isolated clone first. Every changed
 * map entry must be a schema-valid, author-signed record; quota violations or
 * malformed records reject the entire batch so dirty data never reaches the
 * live document or IndexedDB.
 */
export { collectionEntryAuthor, collectionEntryTimestamp, writeCollectionEntry };
export type { CrdtCollectionName, WriteCollectionEntryOptions };

export type IncomingCrdtRejectReason =
  | 'invalid-update'
  | 'unknown-collection'
  | 'unsigned'
  | 'shape'
  | 'author'
  | 'signature'
  | 'clock'
  | 'quota';

export interface IncomingChunkUpdateResult {
  ok: boolean;
  reason?: IncomingCrdtRejectReason;
  detail?: string;
  changed?: number;
  /** True when a mixed batch was partially accepted after dropping invalid entries. */
  salvaged?: boolean;
  /** Sanitized changed entries available to callers that requested apply:false. */
  accepted?: Array<{ collection: CrdtCollectionName; key: string; value: unknown }>;
}

export interface VerifyIncomingChunkUpdateOptions {
  /** Clock injected by deterministic tests. */
  now?: () => number;
  /** Maximum accepted future timestamp skew (defaults to 10 minutes). */
  maxFutureMs?: number;
  /** Set false when the caller needs to apply the validated update with its own Yjs origin. */
  apply?: boolean;
  /** Yjs transaction origin used when applying the validated update. */
  origin?: unknown;
  /** Optional hook invoked after all entries verify, before the live merge. */
  onAcceptedEntry?: (entry: SignedEnvelope<unknown>, collection: CrdtCollectionName, key: string) => void;
}

type Loose = Record<string, unknown>;

export const CRDT_COLLECTIONS = Object.keys(COLLECTION_LIMITS) as CrdtCollectionName[];
const COLLECTION_SET = new Set<string>(CRDT_COLLECTIONS);
const MAX_FUTURE_MS = 10 * 60_000;
const NATIVE_RECENT_COMMITS = 6;

const NORMAL_VALIDATORS: Partial<Record<CrdtCollectionName, (payload: unknown) => boolean>> = {
  props: isPlacedProp,
  portals: isPortalAnchor,
  notes: isBulletinNote,
  knowledge: isBulletinNote,
  log: isWorldLogEntry,
  witness: isWitnessRecord,
  activations: isActivationRecord,
  poses: isPoseRecord,
  voxels: isVoxelEditRecord,
  voxelTags: isVoxelTagRecord,
  disputes: isDisputeRecord,
  artifacts: (v) => {
    const a = v as Loose | null;
    return !!a && typeof a.id === 'string' && isSemanticArtifact(a);
  },
  artifactStates: isArtifactStateRecord,
  groundItems: isGroundItemRecord,
  containers: isPhysicalContainer,
  incidents: isIncidentEvidence,
  crops: isCropPlotRecord,
  animals: isAnimalRecord,
  relics: isMediaRelicMeta,
  landmarks: isLandmarkCrdtEntry,
};

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const isNativeAgentRecord = (key: string, raw: unknown, now: number): boolean => {
  const record = raw as Loose | null;
  if (!record || typeof record !== 'object') return false;
  const genesisRaw = record.genesis as Partial<SignedEnvelope<unknown>> | null;
  if (!genesisRaw || !isEnvelopeShape(genesisRaw)) return false;
  const genesis = genesisRaw as SignedEnvelope<Loose>;
  if (genesis.payload.type !== 'native_genesis') return false;
  const payload = genesis.payload;
  if (!isGenesisCore(payload.genesisCore) || typeof payload.chunk !== 'string') return false;
  if (!payload.genesisCore.founderPeerIds.includes(genesis.senderPeerId)) return false;
  if (!verifyEnvelope(genesis)) return false;
  if (genesis.timestamp > now + MAX_FUTURE_MS) return false;
  const state = record.state as Loose | null;
  if (!state || typeof state !== 'object' || state.nativeId !== key) return false;
  if (typeof state.stateHash !== 'string' || typeof state.stateVersion !== 'number' || !isFiniteNumber(state.stateVersion)) return false;
  const commits = record.commits;
  if (!Array.isArray(commits) || commits.length > NATIVE_RECENT_COMMITS) return false;
  return commits.every((commit) => {
    const envRaw = commit as Partial<SignedEnvelope<unknown>> | null;
    if (!envRaw || !isEnvelopeShape(envRaw)) return false;
    const env = envRaw as SignedEnvelope<Loose>;
    return env.payload.type === 'native_tick_commit' &&
      env.payload.nativeId === key && env.timestamp <= now + MAX_FUTURE_MS && verifyEnvelope(env);
  });
};

const isNativeSponsorClaim = (key: string, raw: unknown, now: number): boolean => {
  if (!isSignedClaim(raw)) return false;
  const claim = raw;
  if (claim.signature !== key || !isAuthentic(claim)) return false;
  const terms = claim.terms;
  return terms.serviceKind === NATIVE_SERVICE_KIND && terms.beneficiaryPeerId.startsWith('native:') &&
    claim.endorsements.length === 0 && terms.issuedAt <= now + MAX_FUTURE_MS &&
    (terms.expiresAt === undefined || now < terms.expiresAt);
};

const expectEnvelopeAuthor = (collection: CrdtCollectionName, payload: Loose, sender: PeerId): boolean => {
  switch (collection) {
    case 'props': return payload.creatorPeerId === sender;
    case 'portals': return payload.creatorPeerId === sender;
    case 'notes':
    case 'knowledge': return payload.authorPeerId === sender;
    case 'log': return payload.authorPeerId === sender;
    case 'witness': return payload.witnessPeerId === sender;
    case 'activations': return payload.activatorPeerId === sender;
    case 'poses': return payload.moverPeerId === sender;
    case 'voxels':
    case 'voxelTags': return payload.authorPeerId === sender;
    case 'disputes': return payload.complainantPeerId === sender;
    case 'artifacts': return payload.creatorPeerId === sender;
    case 'artifactStates': return payload.actorPeerId === sender;
    case 'groundItems': return payload.droppedByPeerId === sender;
    case 'crops': return payload.authorPeerId === sender;
    case 'animals': return payload.authorPeerId === sender;
    case 'relics': return payload.authorId === sender;
    case 'landmarks': {
      if (payload.entryKind === 'base') {
        return payload.ownerId === undefined || payload.ownerId === sender;
      }
      if (payload.entryKind === 'name') return payload.peerId === sender;
      if (payload.entryKind === 'tombstone') return payload.destroyed_by === sender;
      return false;
    }
    case 'containers':
    case 'incidents':
      return true;
    default:
      return false;
  }
};

const validateEntry = (
  collection: CrdtCollectionName,
  key: string,
  raw: unknown,
  now: number,
  maxFutureMs: number,
): { ok: true; author: PeerId; envelope?: SignedEnvelope<unknown> } | { ok: false; reason: IncomingCrdtRejectReason; detail: string } => {
  if (collection === 'nativeAgents') {
    if (!isNativeAgentRecord(key, raw, now)) return { ok: false, reason: 'signature', detail: 'invalid_native_record' };
    const author = collectionEntryAuthor(collection, raw);
    return author ? { ok: true, author } : { ok: false, reason: 'shape', detail: 'missing_native_author' };
  }
  if (collection === 'nativeSponsors') {
    if (!isNativeSponsorClaim(key, raw, now)) return { ok: false, reason: 'signature', detail: 'invalid_sponsor_claim' };
    return { ok: true, author: (raw as { terms: { issuerPeerId: PeerId } }).terms.issuerPeerId };
  }
  if (!isEnvelopeShape(raw)) return { ok: false, reason: 'unsigned', detail: `${collection}:${key}:unsigned` };
  const payload = raw.payload as Loose | null;
  if (!payload || typeof payload !== 'object' || payload.id !== key) {
    return { ok: false, reason: 'shape', detail: `${collection}:${key}:key_mismatch` };
  }
  const validator = NORMAL_VALIDATORS[collection];
  if (!validator || !validator(payload)) {
    return { ok: false, reason: 'shape', detail: `${collection}:${key}:schema` };
  }
  if (!expectEnvelopeAuthor(collection, payload, raw.senderPeerId)) {
    return { ok: false, reason: 'author', detail: `${collection}:${key}:sender_mismatch` };
  }
  if (!Number.isFinite(raw.timestamp) || raw.timestamp > now + maxFutureMs) {
    return { ok: false, reason: 'clock', detail: `${collection}:${key}:future` };
  }
  if (!verifyEnvelope(raw)) return { ok: false, reason: 'signature', detail: `${collection}:${key}:signature` };
  return { ok: true, author: raw.senderPeerId, envelope: raw };
};

const valueLooksEqual = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  try {
    return canonicalJson(a) === canonicalJson(b);
  } catch {
    return false;
  }
};

/**
 * Validates an inbound chunk CRDT update against an isolated staging document.
 * Nothing is written to `liveDoc` unless the entire batch passes validation.
 */
export const verifyIncomingChunkUpdate = (
  liveDoc: Y.Doc,
  rawUpdateBytes: Uint8Array,
  verifyOptions: VerifyIncomingChunkUpdateOptions = {},
): IncomingChunkUpdateResult => {
  if (!(rawUpdateBytes instanceof Uint8Array) || rawUpdateBytes.length === 0) {
    return { ok: false, reason: 'invalid-update', detail: 'empty_or_non_binary' };
  }
  const now = (verifyOptions.now ?? Date.now)();
  const maxFutureMs = verifyOptions.maxFutureMs ?? MAX_FUTURE_MS;
  const staging = new Y.Doc();
  const accepted: Array<{ collection: CrdtCollectionName; key: string; value: unknown; envelope?: SignedEnvelope<unknown> }> = [];
  let firstInvalid: { reason: IncomingCrdtRejectReason; detail: string } | null = null;
  try {
    Y.applyUpdate(staging, Y.encodeStateAsUpdate(liveDoc));
    Y.applyUpdate(staging, rawUpdateBytes);
  } catch {
    staging.destroy();
    return { ok: false, reason: 'invalid-update', detail: 'yjs_apply_failed' };
  }

  try {
    const liveShare = (liveDoc as unknown as { share?: Map<string, unknown> }).share;
    const stagingShare = (staging as unknown as { share?: Map<string, unknown> }).share;
    if (stagingShare) {
      for (const name of stagingShare.keys()) {
        // Reject newly introduced unknown root maps, while tolerating legacy
        // unknown maps that already existed in the local document.
        if (!COLLECTION_SET.has(name) && !liveShare?.has(name)) {
          return { ok: false, reason: 'unknown-collection', detail: `unknown_collection:${name}` };
        }
      }
    }

    for (const collection of CRDT_COLLECTIONS) {
      const liveMap = liveDoc.getMap<unknown>(collection);
      const stagedMap = staging.getMap<unknown>(collection);
      for (const [key, value] of stagedMap.entries()) {
        if (liveMap.has(key) && valueLooksEqual(liveMap.get(key), value)) continue;
        const verdict = validateEntry(collection, key, value, now, maxFutureMs);
        if (!verdict.ok) {
          firstInvalid ??= { reason: verdict.reason, detail: verdict.detail };
          continue;
        }
        accepted.push({ collection, key, value, envelope: verdict.envelope });
      }

      const limit = COLLECTION_LIMITS[collection];
      let authoredTotal = 0;
      const perAuthor = new Map<PeerId, number>();
      for (const raw of stagedMap.values()) {
        const author = collectionEntryAuthor(collection, raw);
        if (!author) continue;
        authoredTotal += 1;
        const count = (perAuthor.get(author) ?? 0) + 1;
        if (count > limit.maxPerAuthor) {
          return { ok: false, reason: 'quota', detail: `${collection}:author:${author.slice(0, 12)}:${count}>${limit.maxPerAuthor}` };
        }
        perAuthor.set(author, count);
      }
      if (authoredTotal > limit.maxTotal) {
        return { ok: false, reason: 'quota', detail: `${collection}:total:${authoredTotal}>${limit.maxTotal}` };
      }
    }

    for (const entry of accepted) {
      if (entry.envelope) verifyOptions.onAcceptedEntry?.(entry.envelope, entry.collection, entry.key);
    }
    if (firstInvalid) {
      const sanitized = accepted.map(({ collection, key, value }) => ({ collection, key, value }));
      if (verifyOptions.apply !== false && sanitized.length > 0) {
        liveDoc.transact(() => {
          for (const entry of sanitized) liveDoc.getMap(entry.collection).set(entry.key, entry.value);
        }, verifyOptions.origin);
      }
      return {
        ok: false,
        reason: firstInvalid.reason,
        detail: firstInvalid.detail,
        changed: sanitized.length,
        salvaged: sanitized.length > 0,
        ...(sanitized.length > 0 ? { accepted: sanitized } : {}),
      };
    }
  } finally {
    staging.destroy();
  }

  if (verifyOptions.apply !== false) Y.applyUpdate(liveDoc, rawUpdateBytes, verifyOptions.origin);
  return { ok: true, changed: accepted.length };
};
