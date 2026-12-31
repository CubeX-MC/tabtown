import * as Y from 'yjs';
import { isEnvelopeShape, verifyEnvelope } from '../crypto/signing.js';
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
 * Runtime paths keep one ChunkFirewall per chunk: inbound deltas are applied to
 * a persistent shadow document, observed by changed keys, and only those
 * entries are schema/signature/quota checked before the live merge. The
 * one-shot verifyIncomingChunkUpdate wrapper builds an ephemeral firewall for
 * callers/tests that do not keep per-chunk state.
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

const INCOMING_ORIGIN = Symbol('chunk-firewall-incoming');
const SHADOW_SYNC_ORIGIN = Symbol('chunk-firewall-sync');

interface CollectionIndex {
  authoredTotal: number;
  perAuthor: Map<PeerId, number>;
  keyAuthor: Map<string, PeerId>;
}

const emptyIndex = (): CollectionIndex => ({
  authoredTotal: 0,
  perAuthor: new Map(),
  keyAuthor: new Map(),
});

/**
 * Stateful per-chunk firewall backed by a long-lived shadow document.
 *
 * The normal inbound path applies only the incoming delta to `shadowDoc`,
 * obtains the touched keys from `Y.Map.observe`, and validates only those
 * entries. Local live-document updates are incrementally mirrored unless the
 * shadow is marked dirty after a rejection; the rebuild from `liveDoc` is
 * deferred until the next verification attempt.
 */
export class ChunkFirewall {
  readonly liveDoc: Y.Doc;
  shadowDoc: Y.Doc;
  private readonly options: Pick<VerifyIncomingChunkUpdateOptions, 'now' | 'maxFutureMs'>;
  private readonly indexes = new Map<CrdtCollectionName, CollectionIndex>();
  private mapObservers: Array<{ map: Y.Map<unknown>; observer: (event: Y.YMapEvent<unknown>) => void }> = [];
  private collected = new Map<CrdtCollectionName, Set<string>>();
  private suppressedLiveOrigins: Array<{ origin: unknown }> = [];
  private dirtyState = true;
  private collecting = false;
  private rebuilding = false;
  private destroyed = false;

  constructor(
    liveDoc: Y.Doc,
    options: Pick<VerifyIncomingChunkUpdateOptions, 'now' | 'maxFutureMs'> = {},
  ) {
    this.liveDoc = liveDoc;
    this.options = options;
    for (const collection of CRDT_COLLECTIONS) this.indexes.set(collection, emptyIndex());
    this.shadowDoc = new Y.Doc();
    this.attachObservers(this.shadowDoc);
    this.liveDoc.on('update', this.onLiveUpdate);
  }

  /** True after a rejected batch, until the next verify() rebuilds the shadow. */
  get isDirty(): boolean {
    return this.dirtyState;
  }

  private readonly onLiveUpdate = (update: Uint8Array, origin: unknown): void => {
    if (this.destroyed || this.dirtyState) return;
    const suppressedIndex = this.suppressedLiveOrigins.findIndex((token) => token.origin === origin);
    if (suppressedIndex >= 0) {
      this.suppressedLiveOrigins.splice(suppressedIndex, 1);
      return; // already applied to shadow and verified by verify()
    }
    try {
      Y.applyUpdate(this.shadowDoc, update, SHADOW_SYNC_ORIGIN);
    } catch {
      this.dirtyState = true;
    }
  };

  private attachObservers(shadow: Y.Doc): void {
    this.mapObservers = [];
    for (const collection of CRDT_COLLECTIONS) {
      const map = shadow.getMap<unknown>(collection);
      const observer = (event: Y.YMapEvent<unknown>) => {
        if (this.rebuilding || event.keysChanged.size === 0) return;
        if (this.collecting && event.transaction.origin === INCOMING_ORIGIN) {
          let changed = this.collected.get(collection);
          if (!changed) {
            changed = new Set<string>();
            this.collected.set(collection, changed);
          }
          for (const key of event.keysChanged) changed.add(key);
        }
        this.updateIndexForKeys(collection, event.keysChanged);
      };
      map.observe(observer);
      this.mapObservers.push({ map, observer });
    }
  }

  private updateIndexForKeys(collection: CrdtCollectionName, keys: Iterable<string>): void {
    const index = this.indexes.get(collection);
    if (!index) return;
    const map = this.shadowDoc.getMap<unknown>(collection);
    for (const key of keys) {
      const previousAuthor = index.keyAuthor.get(key);
      if (previousAuthor) {
        index.keyAuthor.delete(key);
        index.authoredTotal -= 1;
        const next = (index.perAuthor.get(previousAuthor) ?? 0) - 1;
        if (next <= 0) index.perAuthor.delete(previousAuthor);
        else index.perAuthor.set(previousAuthor, next);
      }
      const raw = map.get(key);
      if (raw === undefined) continue;
      const author = collectionEntryAuthor(collection, raw);
      if (!author) continue;
      index.keyAuthor.set(key, author);
      index.authoredTotal += 1;
      index.perAuthor.set(author, (index.perAuthor.get(author) ?? 0) + 1);
    }
  }

  private rebuildIndexes(): void {
    for (const collection of CRDT_COLLECTIONS) {
      const index = emptyIndex();
      const map = this.shadowDoc.getMap<unknown>(collection);
      for (const [key, raw] of map.entries()) {
        const author = collectionEntryAuthor(collection, raw);
        if (!author) continue;
        index.keyAuthor.set(key, author);
        index.authoredTotal += 1;
        index.perAuthor.set(author, (index.perAuthor.get(author) ?? 0) + 1);
      }
      this.indexes.set(collection, index);
    }
  }

  private rebuildShadow(): void {
    this.rebuilding = true;
    this.mapObservers = [];
    this.shadowDoc.destroy();
    const shadow = new Y.Doc();
    this.attachObservers(shadow);
    try {
      Y.applyUpdate(shadow, Y.encodeStateAsUpdate(this.liveDoc), SHADOW_SYNC_ORIGIN);
      this.shadowDoc = shadow;
      this.rebuildIndexes();
      this.dirtyState = false;
      this.collected.clear();
    } catch (err) {
      shadow.destroy();
      this.dirtyState = true;
      throw err;
    } finally {
      this.rebuilding = false;
    }
  }

  verify(rawUpdateBytes: Uint8Array, verifyOptions: VerifyIncomingChunkUpdateOptions = {}): IncomingChunkUpdateResult {
    if (this.destroyed) return { ok: false, reason: 'invalid-update', detail: 'firewall_destroyed' };
    if (!(rawUpdateBytes instanceof Uint8Array) || rawUpdateBytes.length === 0) {
      return { ok: false, reason: 'invalid-update', detail: 'empty_or_non_binary' };
    }
    const now = (verifyOptions.now ?? this.options.now ?? Date.now)();
    const maxFutureMs = verifyOptions.maxFutureMs ?? this.options.maxFutureMs ?? MAX_FUTURE_MS;
    if (this.dirtyState) {
      try {
        this.rebuildShadow();
      } catch {
        return { ok: false, reason: 'invalid-update', detail: 'shadow_rebuild_failed' };
      }
    }

    this.collected = new Map();
    this.collecting = true;
    try {
      Y.applyUpdate(this.shadowDoc, rawUpdateBytes, INCOMING_ORIGIN);
    } catch {
      this.collecting = false;
      this.collected.clear();
      this.dirtyState = true;
      return { ok: false, reason: 'invalid-update', detail: 'yjs_apply_failed' };
    }
    this.collecting = false;
    const changedByCollection = this.collected;
    this.collected = new Map();

    const liveShare = (this.liveDoc as unknown as { share?: Map<string, unknown> }).share;
    const shadowShare = (this.shadowDoc as unknown as { share?: Map<string, unknown> }).share;
    if (shadowShare) {
      for (const name of shadowShare.keys()) {
        if (!COLLECTION_SET.has(name) && !liveShare?.has(name)) {
          this.dirtyState = true;
          return { ok: false, reason: 'unknown-collection', detail: `unknown_collection:${name}` };
        }
      }
    }

    const accepted: Array<{
      collection: CrdtCollectionName;
      key: string;
      value: unknown;
      author: PeerId;
      envelope?: SignedEnvelope<unknown>;
    }> = [];
    let firstInvalid: { reason: IncomingCrdtRejectReason; detail: string } | null = null;
    for (const collection of CRDT_COLLECTIONS) {
      const changedKeys = changedByCollection.get(collection);
      if (!changedKeys?.size) continue;
      const shadowMap = this.shadowDoc.getMap<unknown>(collection);
      for (const key of changedKeys) {
        const value = shadowMap.get(key);
        if (value === undefined) continue; // deletion is allowed and already indexed
        const verdict = validateEntry(collection, key, value, now, maxFutureMs);
        if (!verdict.ok) {
          firstInvalid ??= { reason: verdict.reason, detail: verdict.detail };
          continue;
        }
        accepted.push({ collection, key, value, author: verdict.author, envelope: verdict.envelope });
      }
    }

    // Quota checks are O(changed entries + touched authors) via incremental indexes,
    // never a full collection scan on the normal path.
    for (const entry of accepted) {
      const limit = COLLECTION_LIMITS[entry.collection];
      const index = this.indexes.get(entry.collection)!;
      if (index.authoredTotal > limit.maxTotal) {
        this.dirtyState = true;
        return { ok: false, reason: 'quota', detail: `${entry.collection}:total:${index.authoredTotal}>${limit.maxTotal}` };
      }
      const authored = index.perAuthor.get(entry.author) ?? 0;
      if (authored > limit.maxPerAuthor) {
        this.dirtyState = true;
        return { ok: false, reason: 'quota', detail: `${entry.collection}:author:${entry.author.slice(0, 12)}:${authored}>${limit.maxPerAuthor}` };
      }
    }

    for (const entry of accepted) {
      if (entry.envelope) verifyOptions.onAcceptedEntry?.(entry.envelope, entry.collection, entry.key);
    }

    if (firstInvalid) {
      this.dirtyState = true;
      const sanitized = accepted.map(({ collection, key, value }) => ({ collection, key, value }));
      if (verifyOptions.apply !== false && sanitized.length > 0) {
        this.liveDoc.transact(() => {
          for (const entry of sanitized) this.liveDoc.getMap(entry.collection).set(entry.key, entry.value);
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

    if (verifyOptions.apply !== false) {
      const suppression = { origin: verifyOptions.origin };
      this.suppressedLiveOrigins.push(suppression);
      try {
        Y.applyUpdate(this.liveDoc, rawUpdateBytes, verifyOptions.origin);
      } catch {
        this.dirtyState = true;
        return { ok: false, reason: 'invalid-update', detail: 'live_apply_failed' };
      } finally {
        const index = this.suppressedLiveOrigins.indexOf(suppression);
        if (index >= 0) this.suppressedLiveOrigins.splice(index, 1);
      }
    }
    return { ok: true, changed: accepted.length };
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.liveDoc.off('update', this.onLiveUpdate);
    this.mapObservers = [];
    this.indexes.clear();
    this.collected.clear();
    this.suppressedLiveOrigins = [];
    this.shadowDoc.destroy();
  }
}

export const createChunkFirewall = (
  liveDoc: Y.Doc,
  options: Pick<VerifyIncomingChunkUpdateOptions, 'now' | 'maxFutureMs'> = {},
): ChunkFirewall => new ChunkFirewall(liveDoc, options);

/**
 * One-shot compatibility wrapper. Runtime world/daemon paths use one
 * long-lived ChunkFirewall per chunk instead of rebuilding a shadow per update.
 */
export const verifyIncomingChunkUpdate = (
  liveDoc: Y.Doc,
  rawUpdateBytes: Uint8Array,
  verifyOptions: VerifyIncomingChunkUpdateOptions = {},
): IncomingChunkUpdateResult => {
  const firewall = new ChunkFirewall(liveDoc, {
    ...(verifyOptions.now ? { now: verifyOptions.now } : {}),
    ...(verifyOptions.maxFutureMs !== undefined ? { maxFutureMs: verifyOptions.maxFutureMs } : {}),
  });
  try {
    return firewall.verify(rawUpdateBytes, verifyOptions);
  } finally {
    firewall.destroy();
  }
};
