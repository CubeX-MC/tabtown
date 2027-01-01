import { IndexeddbPersistence } from 'y-indexeddb';
import * as Y from 'yjs';
import type { EnvelopeSigner } from '../crypto/signing';
import type { AuthedLink } from '../net/transport';
import { isDisputeRecord } from '../net/claimShape';
import { isActivationRecord, isBulletinNote, isGroundItemRecord, isIncidentEvidence, isPhysicalContainer, isPortalAnchor, isSemanticArtifact, isVoxelEditRecord, isVoxelTagRecord, isWitnessRecord, isWorldLogEntry } from '../net/validator';
import type { ActivationRecord, BulletinNote, ChunkDigest, ChunkKey, DisputeRecord, GroundItemRecord, IncidentEvidence, LinkPayload, PeerId, PhysicalContainer, PlacedProp, PortalAnchor, SemanticArtifact, SignedClaim, SignedEnvelope, VoxelEditRecord, VoxelTagRecord, WitnessRecord, WorldLogEntry } from '../types/protocol';
import { chunkAt, chunkDistance } from '../types/world';
import { fromBase64, toBase64 } from './base64';
import { chunkDbName, chunkDbPrefix, DB_PREFIX, digestDoc, historyKeys, isAheadOf, readCold, ROOM_DB_PREFIX, writeCold } from './coldStore';
import { naturalWonderLandmarks } from '../world/worldSeeds';
import { withResolvedPhysics } from '../../packages/core/src/protocol/physics';
import { composeCropPlots, isCropPlotRecord, type CropPlotRecord } from '../../packages/core/src/protocol/farming';
import {
  LANDMARKS_MAP_NAME,
  artifactToLandmarkBase,
  destroyLandmarkInDoc,
  isLandmarkEligible,
  proposeLandmarkNameInDoc,
  readLandmarksFromDoc,
  seedLandmarksFromArtifacts,
  syncLandmarkToDoc,
  type LandmarkBaseEntry,
  type SemanticLandmark,
} from '../../packages/core/src/protocol/landmarks';
import { composeAnimals, isAnimalRecord, MAX_ANIMALS_PER_CHUNK, type AnimalRecord } from '../../packages/core/src/protocol/ecology';
import { CRDT_COLLECTIONS, createChunkFirewall, validateCrdtEntry, writeCollectionEntry, writeCollectionEntryResult, type ChunkFirewall, type WriteCollectionEntryError } from '../../packages/core/src/protocol/crdtFirewall';
import { enforceReadCaps } from '../../packages/core/src/protocol/readCaps';
import { createSyncFrameReassembler, encodeCrdtUpdatePayloads } from '../../packages/core/src/net/syncFrame';
import { isMediaRelicMeta, type MediaRelicMeta } from '../../packages/core/src/protocol/mediaRelic';
import { composeArtifacts, homeChunkOf, isArtifactStateRecord, toMigrationMarkerRecord, toMigrationSnapshotRecord, toStateRecord, type ArtifactRecord } from './artifactSync';
import { derivePlacedPropsFromArtifacts } from './artifactProps';
import { outputClaimReceiptKeysToPrune, planOutputClaimReceipt } from '../../packages/core/src/protocol/outputClaimFlow';
import { composeNotes, composePortals } from './overlays';
import { createRecordVerifier, readRecords, readSignedRecords } from './records';
import { supersededEdits } from './voxelSync';
import { t } from '../i18n';
import { isEnvelopeShape } from '../crypto/signing';

import { createCoalescedScheduler } from './syncCoalesce';
import { cachedSeedArtifacts } from '../world/seedCache';
import { isLegacyV1DatabaseName } from './legacyCleanup';

const REFRESH_DEBOUNCE_MS = 64;
const EMPTY_UPDATE_BYTES = 2;
const RESTORE_SETTLE_MS = 800;
/** 我已在场这么久之后才连上的人，才算“带着记忆回来的旅人” */
const CARRIER_LEAD_MS = 4_000;
const IMPORT_ORIGIN = 'memory-slice';

type Collection = 'notes' | 'knowledge' | 'log' | 'portals' | 'witness' | 'activations' | 'voxels' | 'voxelTags' | 'disputes' | 'artifacts' | 'artifactStates' | 'groundItems' | 'containers' | 'incidents' | 'crops' | 'animals' | 'relics' | 'landmarks';
export type NoteCollection = 'notes' | 'knowledge';
const ALL_COLLECTIONS: readonly Collection[] = [
  'notes', 'knowledge', 'log', 'portals', 'witness', 'activations', 'voxels', 'voxelTags',
  'disputes', 'artifacts', 'artifactStates', 'groundItems', 'containers', 'incidents', 'crops', 'animals', 'relics', 'landmarks',
];

export interface ChunkView {
  /** Derived 1:1 from live artifacts (prefab-backed props only); never read from a Yjs `props` map. */
  props: PlacedProp[];
  notes: BulletinNote[];
  knowledge: BulletinNote[];
  log: WorldLogEntry[];
  portals: PortalAnchor[];
  /** 已验签的方块编辑与标签，由 mason 合成为地块 */
  voxels: VoxelEditRecord[];
  voxelTags: VoxelTagRecord[];
  /** 承诺函纠纷的举证，只存在镇中心 */
  disputes: DisputeRecord[];
  /** 可变语义物件（v2.1 持久 CRDT 同步） */
  artifacts: SemanticArtifact[];
  /** v2.4: 地面掉落物、物理容器与冲突目击证物 */
  groundItems: GroundItemRecord[];
  containers: PhysicalContainer[];
  incidents: IncidentEvidence[];
  crops: CropPlotRecord[];
  animals: AnimalRecord[];
  relics: MediaRelicMeta[];
  landmarks: SemanticLandmark[];
}

interface ChunkDoc {
  doc: Y.Doc;
  persistence: IndexeddbPersistence;
  firewall: ChunkFirewall;
  view: ChunkView;
  openedAt: number;
  /** 每次文档（远端/本地/落盘载入）或验签结果变化时递增 */
  dirtyRevision: number;
  /** 上次投影时所对应的 dirtyRevision；不一致即为变脏，需重新组合 */
  projectedRevision: number;
}

export interface Restoration {
  link: AuthedLink;
  chunk: ChunkKey;
  count: number;
  /** 对方是带着记忆到来的一方（而不是我刚刚来到） */
  isCarrier: boolean;
}

export interface WorldDeps {
  signer: EnvelopeSigner;
  links: () => AuthedLink[];
  send: (link: AuthedLink, payload: LinkPayload) => void;
  onChange: () => void;
  /** 历史记录（早于本次相遇）被补全 */
  onRestored?: (restoration: Restoration) => void;
  /** 收到未打开区块的同步数据：交由“见闻背包”处理 */
  /** 我补给了对方缺失的数据 */
  onServed?: (link: AuthedLink) => void;
  onCold?: (payload: Extract<LinkPayload, { type: 'crdt_state_vector' | 'crdt_update' }>, link: AuthedLink) => void;
  /** Optional custom room ID for IndexedDB chunk isolation (default/main/town uses `town-v2-chunk-<chunk>`, custom rooms `town-v2-room-<id>-chunk-<chunk>`). */
  roomId?: string;
  /** Optional lookup of a holder's positive trust list so `trust_gated` artifact states replay consistently. */
  trustedBy?: (holder: PeerId) => ReadonlySet<PeerId> | undefined;
}

const EMPTY_VIEW: ChunkView = { props: [], notes: [], knowledge: [], log: [], portals: [], voxels: [], voxelTags: [], disputes: [], artifacts: [], groundItems: [], containers: [], incidents: [], crops: [], animals: [], relics: [], landmarks: [] };
/** 编辑记录超过此数时，顺手清掉已被完全覆盖的旧记录 */
const VOXEL_PRUNE_ABOVE = 600;

/**
 * 每个区块一份 Y.Doc，经可靠通道做增量同步：
 *   状态向量 → 对方回传缺失的差异；若发现对方领先，再回以自己的状态向量索取。
 */
export const createYjsWorld = ({ signer, links, send, onChange, onRestored, onServed, onCold, roomId, trustedBy }: WorldDeps) => {
  const chunks = new Map<ChunkKey, ChunkDoc>();
  /** Chunks currently in the AOI window; aggregates only expose these unless explicitly pinned. */
  const activeWindow = new Set<ChunkKey>();
  let hasActiveWindow = false;
  /** Extra chunks kept open locally so a carried artifact can still be migrated out of its home chunk. */
  const pinnedChunks = new Set<ChunkKey>();
  const scopedEntries = (): Array<[ChunkKey, ChunkDoc]> =>
    [...chunks.entries()].filter(([key]) => !hasActiveWindow || activeWindow.has(key));
  // Per-world metadata only. The shared seed cache and Y.Doc must stay untouched.
  const hydratedSeeds = new Map<ChunkKey, readonly SemanticArtifact[]>();
  const seedsOf = (chunk: ChunkKey) => hydratedSeeds.get(chunk) ?? cachedSeedArtifacts(chunk);
  /** Serializes open/close lifecycle work per chunk key. */
  const chunkLocks = new Map<ChunkKey, Promise<void>>();
  const syncFrames = createSyncFrameReassembler();
  const restoring = new Map<string, { link: AuthedLink; chunk: ChunkKey; ids: Set<string>; isCarrier: boolean }>();
  const asked = new Set<string>(); // 主动向“见闻”持有者索取过的 区块|节点
  let lastArtifactWriteError: WriteCollectionEntryError | null = null;

  /** 非地标切片（artifacts/notes/…）；landmarks 由 readLandmarkSlice 单独计算 */
  const readChunkSlices = (doc: Y.Doc, chunk: ChunkKey): ChunkView => {
    const entries = (name: Collection) => doc.getMap<unknown>(name).entries();
    const notesOf = (name: NoteCollection) =>
      enforceReadCaps(
        readRecords(entries(name), isBulletinNote, (n) => n.authorPeerId, verifier),
        { collection: name, authorOf: (n) => n.authorPeerId, timestampOf: (n) => n.createdAt, idOf: (n) => n.id },
      );
    const witness = enforceReadCaps(
      readRecords(entries('witness'), isWitnessRecord, (w) => w.witnessPeerId, verifier),
      { collection: 'witness', authorOf: (w) => w.witnessPeerId, timestampOf: (w) => w.createdAt, idOf: (w) => w.id },
    );
    const activations = enforceReadCaps(
      readRecords(entries('activations'), isActivationRecord, (a) => a.activatorPeerId, verifier),
      { collection: 'activations', authorOf: (a) => a.activatorPeerId, timestampOf: (a) => a.createdAt, idOf: (a) => a.id },
    );
    // P5 clean break: no legacy `props` Y.Map is read, projected or migrated. Artifacts are the
    // single source; `props` below is only a derived PlacedProp view for gameplay/decay visuals.
    const seedArts = seedsOf(chunk);
    const artifactStateRecords = enforceReadCaps(
      readRecords(entries('artifactStates'), isArtifactStateRecord, (r) => r.actorPeerId, verifier),
      {
        collection: 'artifactStates',
        authorOf: (r) => r.actorPeerId,
        timestampOf: (r) => r.createdAt,
        idOf: (r) => r.id,
        protectedOf: (r) => r.dismantled === true || r.migratedTo !== undefined || r.migratedArtifact !== undefined,
      },
    );
    const tombstonedArtifactIds = new Set(
      artifactStateRecords.filter((r) => r.dismantled === true || r.migratedTo !== undefined).map((r) => r.artifactId),
    );
    const originalArtifactRecords = enforceReadCaps(readRecords(
      entries('artifacts'),
      (v): v is ArtifactRecord => isSemanticArtifact(v) && typeof (v as { id?: unknown }).id === 'string',
      (r) => r.creatorPeerId,
      verifier,
    ).map((r) => (r.homeChunk ? r : { ...r, homeChunk: chunk })), {
      collection: 'artifacts',
      authorOf: (r) => r.creatorPeerId,
      timestampOf: (r) => r.createdAt,
      idOf: (r) => r.artifactId,
      protectedOf: (r) => r.dismantled === true || tombstonedArtifactIds.has(r.artifactId),
    });
    const composedBase = composeArtifacts(originalArtifactRecords, artifactStateRecords, seedArts, trustedBy)
      .map((artifact) => {
        const withHome = artifact.homeChunk ? artifact : { ...artifact, homeChunk: chunk };
        return withHome.physics ? withHome : withResolvedPhysics(withHome);
      });
    // P5: the live artifact view exposed by every chunk is complete — untouched virtual seeds
    // (zero-byte in Yjs) are part of the same single source renderers/colliders read.
    const composedIds = new Set(composedBase.map((artifact) => artifact.artifactId));
    const composedArtifacts = [
      ...composedBase,
      ...seedArts.filter((seed) => !composedIds.has(seed.artifactId)).map((seed) => {
        const withHome = seed.homeChunk ? seed : { ...seed, homeChunk: chunk };
        return withHome.physics ? withHome : withResolvedPhysics(withHome);
      }),
    ];
    const props = derivePlacedPropsFromArtifacts(composedArtifacts, { witness, activations });
    return {
      props,
      notes: composeNotes(notesOf('notes'), witness),
      knowledge: notesOf('knowledge'),
      log: enforceReadCaps(
        readRecords(entries('log'), isWorldLogEntry, (e) => e.authorPeerId, verifier),
        { collection: 'log', authorOf: (e) => e.authorPeerId, timestampOf: (e) => e.createdAt, idOf: (e) => e.id },
      ),
      portals: composePortals(enforceReadCaps(
        readRecords(entries('portals'), isPortalAnchor, (a) => a.creatorPeerId, verifier),
        { collection: 'portals', authorOf: (a) => a.creatorPeerId, timestampOf: (a) => a.createdAt, idOf: (a) => a.id },
      ), activations),
      voxels: enforceReadCaps(
        readRecords(entries('voxels'), isVoxelEditRecord, (r) => r.authorPeerId, verifier),
        { collection: 'voxels', authorOf: (r) => r.authorPeerId, timestampOf: (r) => r.createdAt, idOf: (r) => r.id },
      ),
      voxelTags: enforceReadCaps(
        readRecords(entries('voxelTags'), isVoxelTagRecord, (r) => r.authorPeerId, verifier),
        { collection: 'voxelTags', authorOf: (r) => r.authorPeerId, timestampOf: (r) => r.createdAt, idOf: (r) => r.id },
      ),
      disputes: enforceReadCaps(
        readRecords(entries('disputes'), isDisputeRecord, (d) => d.complainantPeerId, verifier),
        { collection: 'disputes', authorOf: (d) => d.complainantPeerId, timestampOf: (d) => d.createdAt, idOf: (d) => d.id },
      ),
      artifacts: composedArtifacts,
      groundItems: enforceReadCaps(
        readRecords(entries('groundItems'), isGroundItemRecord, (g) => g.droppedByPeerId, verifier),
        { collection: 'groundItems', authorOf: (g) => g.droppedByPeerId, timestampOf: (g) => g.createdAt, idOf: (g) => g.id },
      ),
      containers: enforceReadCaps(
        readSignedRecords(entries('containers'), isPhysicalContainer, (c) => Math.max(c.createdAt, c.lastMutatedAt), verifier),
        {
          collection: 'containers',
          authorOf: (c) => c.creatorPeerId,
          timestampOf: (c) => Math.max(c.createdAt, c.lastMutatedAt),
          idOf: (c) => c.id,
        },
      ),
      incidents: enforceReadCaps(readSignedRecords(
        entries('incidents'),
        (v): v is IncidentEvidence => isIncidentEvidence(v),
        (i) => i.ts,
        verifier,
      ), {
        collection: 'incidents',
        authorOf: (i) => i.perpetratorPeerId,
        timestampOf: (i) => i.ts,
        idOf: (i) => i.id,
      }),
      crops: composeCropPlots(enforceReadCaps(
        readRecords(entries('crops'), isCropPlotRecord, (c) => c.authorPeerId, verifier),
        { collection: 'crops', authorOf: (c) => c.authorPeerId, timestampOf: (c) => c.createdAt, idOf: (c) => c.id },
      ), chunk),
      animals: composeAnimals(enforceReadCaps(
        readRecords(entries('animals'), isAnimalRecord, (a) => a.authorPeerId, verifier),
        { collection: 'animals', authorOf: (a) => a.authorPeerId, timestampOf: (a) => a.createdAt, idOf: (a) => a.id },
      ), chunk),
      relics: enforceReadCaps(
        readRecords(entries('relics'), isMediaRelicMeta, (r) => r.authorId, verifier),
        { collection: 'relics', authorOf: (r) => r.authorId, timestampOf: (r) => r.createdAt, idOf: (r) => r.id },
      ),
      landmarks: [],
    };
  };

  /**
   * 地标切片：持久化地标 base（命名优先）+ 自动投影。
   * 坐标/状态以所有打开区块的 live artifact 为单一来源；跨 64m 的覆盖在 allLandmarks 读取时叠加。
   */
  const readLandmarkSlice = (
    doc: Y.Doc,
    chunk: ChunkKey,
    composedArtifacts: readonly SemanticArtifact[],
    allOpenArtifacts: readonly SemanticArtifact[],
  ): SemanticLandmark[] => {
    const seedArts = seedsOf(chunk);
    const stored = readLandmarksFromDoc(doc, {
      seeds: [...seedLandmarksFromArtifacts(seedArts, chunk), ...naturalWonderLandmarks(chunk)],
      // Every open chunk contributes its latest composed artifacts so a landmark whose
      // linked artifact moved across a 64m boundary (or was dismantled elsewhere) still
      // resolves its single live position/status.
      artifacts: allOpenArtifacts,
      verifyEnv: (env) => verifier.check(env) === true,
    });
    // Older peers may not have persisted a base landmark with an artifact. Project any
    // eligible durable artifact on demand so remote artifact_create still enters the landmark index.
    const known = new Set(stored.map((l) => l.id));
    const projected: SemanticLandmark[] = [];
    for (const artifact of composedArtifacts) {
      if (!artifact.pos || known.has(artifact.artifactId) || !isLandmarkEligible(artifact)) continue;
      const base = artifactToLandmarkBase(artifact, chunk, { source: 'built' });
      if (!base) continue;
      projected.push({
        id: base.id,
        kind: base.kind,
        chunk: base.chunk,
        pos: { ...artifact.pos },
        ...(base.ownerId ? { ownerId: base.ownerId } : {}),
        source: base.source,
        canonical_name: base.initialName ?? null,
        aliases: {},
        named_by: base.initialName ? (base.namedBy ?? null) : null,
        named_at: base.initialName ? (base.namedAt ?? null) : null,
        status: artifact.dismantled ? 'destroyed' : 'active',
        ...(artifact.dismantled ? { destroyed_at: artifact.lastMutatedAt, ruin_pos: { ...artifact.pos } } : {}),
        updated_at: artifact.lastMutatedAt || artifact.createdAt,
        projected: true,
      });
    }
    return [...stored, ...projected];
  };

  /**
   * 仅重建 dirtyRevision 与投影版本不一致的区块（64ms 合并窗口内）。
   * 未变脏的区块保留上次缓存的 view 对象与其中的数组引用，不再重新组合。
   */
  const rebuildViews = () => {
    const targets = [...chunks.entries()].filter(([, entry]) => entry.projectedRevision !== entry.dirtyRevision);
    if (!targets.length) return;
    // 1) 变脏区块逐个组合非地标切片；版本号在组合前记录，组合期间新增的变更仍会保持脏状态
    const revisions = new Map<ChunkKey, number>();
    const slices = new Map<ChunkKey, ChunkView>();
    for (const [key, entry] of targets) {
      revisions.set(key, entry.dirtyRevision);
      slices.set(key, readChunkSlices(entry.doc, key));
    }
    // 2) 合并所有打开区块的 artifacts（未变脏区块取缓存引用），供地标单一坐标源使用
    const mergedArtifacts = new Map<string, SemanticArtifact>();
    for (const [key, entry] of chunks) {
      for (const artifact of (slices.get(key) ?? entry.view).artifacts) {
        const prev = mergedArtifacts.get(artifact.artifactId);
        if (!prev || artifact.lastMutatedAt >= prev.lastMutatedAt) mergedArtifacts.set(artifact.artifactId, artifact);
      }
    }
    const allOpenArtifacts = [...mergedArtifacts.values()];
    // 3) 地标与过滤：摆件必须存放在其坐标所属的区块，防止借道别的区块绕过上限
    for (const [key, entry] of targets) {
      const base = slices.get(key)!;
      const landmarks = readLandmarkSlice(entry.doc, key, base.artifacts, allOpenArtifacts);
      entry.view = {
        ...base,
        landmarks,
        props: base.props.filter((p) => chunkAt(p.pos) === key),
        portals: base.portals.filter((a) => a.sourceChunk === key || a.targetChunk === key),
      };
      entry.projectedRevision = revisions.get(key)!;
    }
  };

  const refreshScheduler = createCoalescedScheduler(REFRESH_DEBOUNCE_MS, () => {
    rebuildViews();
    onChange();
  });
  /** 本机刚写入后立刻重读视图，避免防抖把刚放下的物件从界面上抹掉 */
  const flushView = () => {
    refreshScheduler.cancel();
    rebuildViews();
  };
  const scheduleRefresh = () => {
    refreshScheduler.schedule();
  };
  // 验签完成是异步的：此前重建过的区块要重新标脏，否则新通过验证的记录不会出现在视图里
  /** Invalid persisted entries discovered asynchronously are purged instead of lingering forever. */
  const purgeInvalidEntry = (env: SignedEnvelope<unknown>) => {
    for (const entry of chunks.values()) {
      for (const name of ALL_COLLECTIONS) {
        const map = entry.doc.getMap<unknown>(name);
        for (const [id, raw] of map.entries()) {
          if (raw !== env) continue;
          entry.doc.transact(() => map.delete(id));
          entry.dirtyRevision += 1;
        }
      }
    }
    scheduleRefresh();
  };
  const verifier = createRecordVerifier((verified) => {
    if (!verified.length) return;
    const pending = new Set<unknown>(verified);
    let touched = false;
    // Only the chunk(s) owning the completed envelopes need a recompose; marking
    // every open chunk caused unrelated chunks to flash/reproject on each key.
    for (const entry of chunks.values()) {
      let owns = false;
      for (const name of ALL_COLLECTIONS) {
        for (const raw of entry.doc.getMap<unknown>(name).values()) {
          if (pending.has(raw)) { owns = true; break; }
        }
        if (owns) break;
      }
      if (owns) {
        entry.dirtyRevision += 1;
        touched = true;
      }
    }
    if (touched) scheduleRefresh();
  }, purgeInvalidEntry);

  const vectorPayload = (chunk: ChunkKey, doc: Y.Doc): LinkPayload => ({
    type: 'crdt_state_vector',
    chunk,
    vector: toBase64(Y.encodeStateVector(doc)),
  });
  const shareVector = (chunk: ChunkKey, targets: AuthedLink[]) => {
    const entry = chunks.get(chunk);
    if (!entry) return;
    const interested = targets.filter((l) => l.interest.includes(chunk));
    interested.forEach((link) => send(link, vectorPayload(chunk, entry.doc)));
  };

  const runChunkExclusive = (chunk: ChunkKey, operation: () => void | Promise<void>): Promise<void> => {
    const previous = chunkLocks.get(chunk) ?? Promise.resolve();
    const next = previous.then(operation, operation);
    const tracked = next.finally(() => {
      if (chunkLocks.get(chunk) === tracked) chunkLocks.delete(chunk);
    });
    chunkLocks.set(chunk, tracked);
    return tracked;
  };

  const openNow = (chunk: ChunkKey) => {
    if (chunks.has(chunk)) return;
    const doc = new Y.Doc();
    const persistence = new IndexeddbPersistence(chunkDbName(chunk, roomId), doc);
    const firewall = createChunkFirewall(doc);
    const entry: ChunkDoc = {
      doc, persistence, firewall, view: EMPTY_VIEW, openedAt: Date.now(), dirtyRevision: 0, projectedRevision: -1,
    };
    chunks.set(chunk, entry);
    doc.on('update', (update: Uint8Array, origin: unknown) => {
      entry.dirtyRevision += 1;
      scheduleRefresh();
      if (origin === persistence) return; // 落盘数据载入后由 synced 统一对账
      const from = links().find((l) => l === origin);
      const payloads = encodeCrdtUpdatePayloads(chunk, update);
      const targets = links()
        .filter((l) => l !== origin && l.interest.includes(chunk))
        // 转发只补上“与来源互不相连”的节点，已直连来源的节点会自己收到
        .filter((l) => !from || chunkDistance(from.chunk, l.chunk) > 1);
      for (const payload of payloads) targets.forEach((l) => send(l, payload));
    });
    persistence.once('synced', () => {
      if (chunks.get(chunk)?.persistence !== persistence) return;
      entry.dirtyRevision += 1;
      scheduleRefresh();
      shareVector(chunk, links());
    });
  };

  const open = (chunk: ChunkKey): Promise<void> => {
    if (chunks.has(chunk)) return Promise.resolve();
    if (!chunkLocks.has(chunk)) {
      openNow(chunk);
      return Promise.resolve();
    }
    // Reopening waits for the previous close's persistence.destroy() to finish.
    return runChunkExclusive(chunk, () => {
      if (!chunks.has(chunk)) openNow(chunk);
    });
  };

  const destroyEntry = async (entry: ChunkDoc) => {
    entry.firewall.destroy();
    try {
      await entry.persistence.destroy();
    } catch (err) {
      console.warn('[yjs] 关闭持久化失败', err);
    } finally {
      entry.doc.destroy();
    }
  };

  const close = (chunk: ChunkKey): Promise<void> => {
    if (chunkLocks.has(chunk)) {
      return runChunkExclusive(chunk, async () => {
        const entry = chunks.get(chunk);
        if (!entry) return;
        chunks.delete(chunk);
        entry.firewall.destroy();
        await destroyEntry(entry);
      });
    }
    const entry = chunks.get(chunk);
    if (!entry) return Promise.resolve();
    chunks.delete(chunk);
    entry.firewall.destroy();
    return runChunkExclusive(chunk, () => destroyEntry(entry));
  };

  /** 等验签完成后再清点真正可见的条目，伪造记录不会触发光波 */
  const settleRestoration = (key: string) => {
    const pending = restoring.get(key);
    restoring.delete(key);
    const view = pending && chunks.get(pending.chunk)?.view;
    if (!pending || !view) return;
    const visible = [...view.props, ...view.notes, ...view.knowledge, ...view.portals].filter((r) => pending.ids.has(r.id)).length;
    if (visible) onRestored?.({ link: pending.link, chunk: pending.chunk, count: visible, isCarrier: pending.isCarrier });
  };

  const trackAddedHistory = (chunk: ChunkKey, entry: ChunkDoc, added: string[], link: AuthedLink) => {
    if (!added.length) return;
    const key = `${chunk}|${link.peerId}`;
    const pending = restoring.get(key);
    if (pending) return added.forEach((id) => pending.ids.add(id));
    const isCarrier = asked.has(key) || link.connectedAt - entry.openedAt > CARRIER_LEAD_MS;
    restoring.set(key, { link, chunk, ids: new Set(added), isCarrier });
    setTimeout(() => settleRestoration(key), RESTORE_SETTLE_MS);
  };
  const acceptIncomingUpdate = (chunk: ChunkKey, entry: ChunkDoc, update: Uint8Array, link: AuthedLink) => {
    try {
      const metAt = Math.max(link.connectedAt, entry.openedAt);
      const before = historyKeys(entry.doc, metAt);
      const verdict = entry.firewall.verify(update, { origin: link });
      const added = [...historyKeys(entry.doc, metAt)].filter((id) => !before.has(id));
      trackAddedHistory(chunk, entry, added, link);
      if (!verdict.ok) {
        console.warn('[yjs] 拒绝入站 CRDT 更新', verdict.reason, verdict.detail);
        return;
      }
      // Trust the actual liveDoc envelope objects (not the shadowDoc copies) so the
      // first recompose after a remote strike keeps the new state instead of flashing back.
      for (const { collection, key } of verdict.accepted ?? []) {
        const raw = entry.doc.getMap<unknown>(collection).get(key);
        if (isEnvelopeShape(raw)) verifier.trust(raw as SignedEnvelope<unknown>);
      }
    } catch (err) {
      console.warn('[yjs] 丢弃无法解析的同步数据', err);
    }
  };

  /** Memory slices must not smuggle malformed/unknown records into liveDoc; if any entry is
   * invalid, rebuild a clean update containing only schema/signature-valid known entries. */
  const sanitizeAbsorbUpdate = (update: Uint8Array): Uint8Array => {
    const temp = new Y.Doc();
    try {
      Y.applyUpdate(temp, update);
      const known = new Set<string>(CRDT_COLLECTIONS);
      let mixed = false;
      for (const name of temp.share.keys()) {
        if (!known.has(name)) { mixed = true; break; }
      }
      if (!mixed) {
        for (const name of CRDT_COLLECTIONS) {
          const map = temp.getMap<unknown>(name);
          for (const [key, raw] of map.entries()) {
            if (!validateCrdtEntry(name, key, raw, Math.max(Date.now(), (raw as { timestamp?: number })?.timestamp ?? 0)).ok) {
              mixed = true;
              break;
            }
          }
          if (mixed) break;
        }
      }
      if (!mixed) return update;
      const clean = new Y.Doc();
      // Re-validate everything while copying only known, valid signed entries.
      for (const name of CRDT_COLLECTIONS) {
        const map = temp.getMap<unknown>(name);
        for (const [key, raw] of map.entries()) {
          if (validateCrdtEntry(name, key, raw, Math.max(Date.now(), (raw as { timestamp?: number })?.timestamp ?? 0)).ok) {
            clean.getMap(name).set(key, raw);
          }
        }
      }
      const sanitized = Y.encodeStateAsUpdate(clean);
      clean.destroy();
      return sanitized;
    } catch {
      return update;
    } finally {
      temp.destroy();
    }
  };

  const write = <T extends { id: string }>(chunk: ChunkKey, name: Collection, record: T, as: EnvelopeSigner = signer): boolean => {
    const entry = chunks.get(chunk);
    if (!entry) return false;
    const env = as.sign(record);
    const verdict = validateCrdtEntry(name, record.id, env, Math.max(Date.now(), env.timestamp));
    if (!verdict.ok) {
      if (name === 'artifacts' || name === 'artifactStates') lastArtifactWriteError = null;
      console.warn('[yjs] 拒绝本机 CRDT 写入', name, verdict.reason, verdict.detail);
      return false;
    }
    verifier.trust(env);
    const isArtifactCollection = name === 'artifacts' || name === 'artifactStates';
    if (!isArtifactCollection) return writeCollectionEntry(entry.doc, name, record.id, env, { author: as.peerId });
    const result = writeCollectionEntryResult(entry.doc, name, record.id, env, { author: as.peerId, pruneOwn: false });
    lastArtifactWriteError = result.ok ? null : result.reason;
    return result.ok;
  };

  /** 改动多个区块：已打开的实时同步，未打开的直接落盘，下次到访时随常规对账传播 */
  const putInto = async (keys: readonly ChunkKey[], change: (doc: Y.Doc) => void): Promise<void> => {
    await Promise.all([...new Set(keys)].map(async (key) => {
      const entry = chunks.get(key);
      if (entry) change(entry.doc);
      else await writeCold(key, change, roomId);
    }));
  };

  const collectAllArtifacts = (): SemanticArtifact[] => {
    const merged = new Map<string, SemanticArtifact>();
    for (const [, c] of scopedEntries()) {
      for (const a of c.view.artifacts) {
        const prev = merged.get(a.artifactId);
        if (!prev || a.lastMutatedAt >= prev.lastMutatedAt) merged.set(a.artifactId, a);
      }
    }
    return [...merged.values()];
  };

  return {
    /** Open newly entered chunks before callers finalize hauls/migrations out of the old window. */
    preloadWindow: (window: readonly ChunkKey[]) => {
      window.forEach(open);
    },
    /** Keep carried artifacts' home chunks open without exposing their unrelated contents to the active window. */
    setPinnedChunks: (keys: readonly ChunkKey[]) => {
      const next = new Set(keys);
      for (const key of next) void open(key);
      for (const key of [...pinnedChunks]) {
        if (!next.has(key) && !activeWindow.has(key)) void close(key);
      }
      pinnedChunks.clear();
      next.forEach((key) => pinnedChunks.add(key));
    },
    setWindow: (window: readonly ChunkKey[]) => {
      hasActiveWindow = true;
      activeWindow.clear();
      window.forEach((key) => activeWindow.add(key));
      [...chunks.keys()].filter((k) => !window.includes(k) && !pinnedChunks.has(k)).forEach(close);
      window.forEach(open);
      window.forEach((k) => shareVector(k, links()));
      scheduleRefresh();
    },
    /** 新连接建立或对方移动窗口后，对共同关注的区块对账 */
    syncWith: (link: AuthedLink) => [...chunks.keys()].forEach((k) => shareVector(k, [link])),
    receive: (payload: LinkPayload, link: AuthedLink) => {
      if (payload.type === 'sync_frame') {
        const assembled = syncFrames.feed(payload, link.peerId);
        if (assembled.status === 'pending') return;
        if (assembled.status === 'rejected') {
          console.warn('[yjs] 拒绝 sync_frame 分片', assembled.reason, assembled.transferId);
          return;
        }
        const entry = chunks.get(assembled.chunkKey);
        if (!entry) return onCold?.(assembled.payload, link);
        return acceptIncomingUpdate(assembled.chunkKey, entry, assembled.bytes, link);
      }
      if (payload.type !== 'crdt_state_vector' && payload.type !== 'crdt_update') return;
      const entry = chunks.get(payload.chunk);
      if (!entry) return onCold?.(payload, link);
      try {
        if (payload.type === 'crdt_update') {
          const update = fromBase64(payload.update);
          return acceptIncomingUpdate(payload.chunk, entry, update, link);
        }
        const remote = fromBase64(payload.vector);
        const diff = Y.encodeStateAsUpdate(entry.doc, remote);
        if (diff.length > EMPTY_UPDATE_BYTES) {
          for (const outgoing of encodeCrdtUpdatePayloads(payload.chunk, diff)) send(link, outgoing);
          onServed?.(link);
        }
        const local = Y.decodeStateVector(Y.encodeStateVector(entry.doc));
        if (isAheadOf(Y.decodeStateVector(remote), local)) send(link, vectorPayload(payload.chunk, entry.doc));
      } catch (err) {
        console.warn('[yjs] 丢弃无法解析的同步数据', err);
      }
    },
    flushView,
    /** Apply async defaults before signed records, so ejection or dismantling always wins. */
    setSeedStations: (chunk: ChunkKey, stations: Readonly<Record<string, NonNullable<SemanticArtifact['station']>>>) => {
      hydratedSeeds.set(chunk, cachedSeedArtifacts(chunk).map(seed => {
        const station = stations[seed.artifactId];
        return station && station.kind === seed.station?.kind ? { ...seed, station } : seed;
      }));
      const entry = chunks.get(chunk);
      if (entry) {
        entry.dirtyRevision += 1;
        flushView();
      }
    },
    view: (chunk: ChunkKey): ChunkView => chunks.get(chunk)?.view ?? EMPTY_VIEW,
    /** 已打开区块的共享文档，世界原住民的工作区存在其中 */
    docOf: (chunk: ChunkKey): Y.Doc | undefined => chunks.get(chunk)?.doc,
    /** Raw winning envelope for one CRDT map key (used by shared-resource settlement guards). */
    rawEntry: (chunk: ChunkKey, collection: Collection, id: string): unknown =>
      chunks.get(chunk)?.doc.getMap(collection).get(id),
    allProps: (): PlacedProp[] => scopedEntries().flatMap(([, c]) => c.view.props),
    allArtifacts: collectAllArtifacts,
    allGroundItems: (): GroundItemRecord[] => scopedEntries().flatMap(([, c]) => c.view.groundItems),
    allContainers: (): PhysicalContainer[] => {
      const merged = new Map<string, PhysicalContainer>();
      for (const [, c] of scopedEntries()) {
        for (const box of c.view.containers) {
          const prev = merged.get(box.id);
          if (!prev || box.lastMutatedAt >= prev.lastMutatedAt) merged.set(box.id, box);
        }
      }
      return [...merged.values()];
    },
    allIncidents: (): IncidentEvidence[] => scopedEntries().flatMap(([, c]) => c.view.incidents),
    allCrops: (): CropPlotRecord[] => scopedEntries().flatMap(([, c]) => c.view.crops),
    allAnimals: (): AnimalRecord[] => scopedEntries().flatMap(([, c]) => c.view.animals),
    allRelics: (): MediaRelicMeta[] => {
      const merged = new Map<string, MediaRelicMeta>();
      for (const [, c] of scopedEntries()) {
        for (const r of c.view.relics) {
          const prev = merged.get(r.id);
          if (!prev || r.lastTouchedAt >= prev.lastTouchedAt) merged.set(r.id, r);
        }
      }
      return [...merged.values()];
    },
    allLandmarks: (): SemanticLandmark[] => {
      const merged = new Map<string, SemanticLandmark>();
      for (const [, c] of scopedEntries()) {
        for (const lm of c.view.landmarks) {
          const prev = merged.get(lm.id);
          if (!prev) { merged.set(lm.id, lm); continue; }
          if (lm.status === 'destroyed' && prev.status !== 'destroyed') { merged.set(lm.id, lm); continue; }
          if (prev.status === 'destroyed' && lm.status !== 'destroyed') continue;
          // A persisted base/canonical-name view always outranks a synthesized projection.
          if (prev.projected && !lm.projected) { merged.set(lm.id, lm); continue; }
          if (lm.projected && !prev.projected) continue;
          if (lm.updated_at >= prev.updated_at) merged.set(lm.id, lm);
        }
      }
      const liveById = new Map(collectAllArtifacts().map((a) => [a.artifactId, a]));
      return [...merged.values()].map((lm) => {
        const live = liveById.get(lm.id);
        if (!live) return lm;
        const livePos = live.pos ? { x: live.pos.x, y: live.pos.y ?? 0, z: live.pos.z } : lm.pos;
        const destroyed = lm.status === 'destroyed' || live.dismantled === true;
        const destroyedAt = destroyed
          ? Math.min(
            lm.destroyed_at ?? Number.POSITIVE_INFINITY,
            live.dismantled ? (live.lastMutatedAt || live.createdAt || 0) : Number.POSITIVE_INFINITY,
          )
          : undefined;
        return {
          ...lm,
          chunk: live.pos ? chunkAt(live.pos) : lm.chunk,
          pos: livePos,
          ...(destroyed ? {
            status: 'destroyed' as const,
            destroyed_at: Number.isFinite(destroyedAt) ? destroyedAt : lm.updated_at,
            ruin_pos: lm.ruin_pos ?? livePos,
          } : {}),
          updated_at: Math.max(lm.updated_at, live.lastMutatedAt || live.createdAt || 0),
        };
      });
    },
    putLandmark: (chunk: ChunkKey, entry: LandmarkBaseEntry, as: EnvelopeSigner = signer): boolean => {
      const target = chunks.get(chunk);
      if (!target) return false;
      if (target.doc.getMap(LANDMARKS_MAP_NAME).has(entry.id)) return true;
      return syncLandmarkToDoc(target.doc, entry, (payload) => {
        const env = as.sign(payload);
        verifier.trust(env);
        return env;
      });
    },
    proposeLandmarkName: (
      chunk: ChunkKey,
      input: { landmarkId: string; name: string; namedBy: string; namedAt: number },
      as: EnvelopeSigner = signer,
    ) => {
      const target = chunks.get(chunk);
      if (!target) return null;
      return proposeLandmarkNameInDoc(target.doc, { ...input, peerId: as.peerId }, (payload) => {
        const env = as.sign(payload);
        verifier.trust(env);
        return env;
      });
    },
    destroyLandmark: (
      chunk: ChunkKey,
      input: { landmarkId: string; destroyedAt: number; ruinPos?: { x: number; y: number; z: number } },
      as: EnvelopeSigner = signer,
    ) => {
      const target = chunks.get(chunk);
      if (!target) return null;
      return destroyLandmarkInDoc(target.doc, { ...input, destroyedBy: as.peerId }, (payload) => {
        const env = as.sign(payload);
        verifier.trust(env);
        return env;
      });
    },
    putRelic: (chunk: ChunkKey, record: MediaRelicMeta, as: EnvelopeSigner = signer): boolean => {
      if (!isMediaRelicMeta(record)) return false;
      return write(chunk, 'relics', record, as);
    },
    putCrop: (chunk: ChunkKey, record: CropPlotRecord, as: EnvelopeSigner = signer): boolean =>
      write(chunk, 'crops', record, as),
    putAnimal: (chunk: ChunkKey, record: AnimalRecord, as: EnvelopeSigner = signer): boolean => {
      const entry = chunks.get(chunk);
      if (!entry) return false;
      const living = entry.view.animals.filter((a) => a.alive && a.id !== record.id).length + (record.alive ? 1 : 0);
      if (living > MAX_ANIMALS_PER_CHUNK) return false;
      return write(chunk, 'animals', record, as);
    },
    putGroundItem: (chunk: ChunkKey, record: GroundItemRecord, as: EnvelopeSigner = signer): boolean => {
      if (!chunks.has(chunk)) return false;
      return write(chunk, 'groundItems', record, as);
    },
    removeGroundItem: (chunk: ChunkKey, id: string) => chunks.get(chunk)?.doc.getMap('groundItems').delete(id),
    putContainer: (chunk: ChunkKey, record: PhysicalContainer, as: EnvelopeSigner = signer): boolean =>
      write(chunk, 'containers', record, as),
    removeContainer: (chunk: ChunkKey, id: string) => chunks.get(chunk)?.doc.getMap('containers').delete(id),
    addIncident: (chunk: ChunkKey, record: IncidentEvidence, as: EnvelopeSigner = signer): boolean =>
      write(chunk, 'incidents', { ...record, createdAt: record.ts }, as),
    /** 创建者首次落盘写原件；其后以及他人的改动写自己签名的状态记录，绝不重签别人的原件 */
    putArtifact: (chunk: ChunkKey, artifact: SemanticArtifact, as: EnvelopeSigner = signer, attachedClaim?: SignedClaim): boolean => {
      lastArtifactWriteError = null;
      // `homeChunk` is authoritative: even if a legacy caller passes the player's current chunk,
      // state updates still land in the chunk that owns the original/migration record.
      const home = artifact.homeChunk ?? chunk;
      const target = chunks.get(home);
      if (!target) return false;
      const normalized: SemanticArtifact = artifact.homeChunk === home ? artifact : { ...artifact, homeChunk: home };
      const isOriginal = as.peerId === normalized.creatorPeerId && !target.doc.getMap('artifacts').has(normalized.artifactId);
      if (!isOriginal) return write(home, 'artifactStates', toStateRecord(normalized, as.peerId, attachedClaim), as);
      const bounded: SemanticArtifact = {
        ...normalized,
        recentWitnesses: normalized.recentWitnesses.slice(-16),
        historyTail: normalized.historyTail.slice(-5),
      };
      return write(home, 'artifacts', { ...bounded, id: bounded.artifactId, createdAt: bounded.createdAt }, as);
    },
    artifactWriteError: (): WriteCollectionEntryError | null => lastArtifactWriteError,
    /**
     * P0-5 cross-chunk placement: write a complete signed snapshot into the target chunk,
     * then mark the origin copy dismantled/migrated. Any failure rolls the target write back.
     */
    migrateArtifact: (targetChunk: ChunkKey, artifact: SemanticArtifact, as: EnvelopeSigner = signer): boolean => {
      const from = homeChunkOf(artifact);
      if (from === targetChunk || !artifact.pos) return false;
      const source = chunks.get(from);
      const target = chunks.get(targetChunk);
      if (!source || !target) return false;
      const now = Math.max(Date.now(), artifact.lastMutatedAt || 0, 1);
      const snapshot: SemanticArtifact = {
        ...artifact,
        parentKind: 'chunk_ground',
        parentId: targetChunk,
        homeChunk: targetChunk,
      };
      const snapshotRecord = toMigrationSnapshotRecord(snapshot, targetChunk, as.peerId, now);
      const snapshotEnv = as.sign(snapshotRecord);
      verifier.trust(snapshotEnv);
      const snapshotWrite = writeCollectionEntryResult(target.doc, 'artifactStates', snapshotRecord.id, snapshotEnv, { author: as.peerId, pruneOwn: false });
      if (!snapshotWrite.ok) {
        lastArtifactWriteError = snapshotWrite.reason;
        return false;
      }
      const markerRecord = toMigrationMarkerRecord(artifact, targetChunk, as.peerId, now);
      const markerEnv = as.sign(markerRecord);
      verifier.trust(markerEnv);
      const markerWrite = writeCollectionEntryResult(source.doc, 'artifactStates', markerRecord.id, markerEnv, { author: as.peerId, pruneOwn: false });
      if (!markerWrite.ok) {
        lastArtifactWriteError = markerWrite.reason;
        target.doc.transact(() => {
          target.doc.getMap('artifactStates').delete(snapshotRecord.id);
        });
        return false;
      }
      lastArtifactWriteError = null;
      flushView();
      return true;
    },
    /**
     * Claim-by-Receipt (P1.2): persist a claim-only `claim_output` state record.
     * Never touches the actor's state snapshot or the artifact's production fields.
     */
    putArtifactClaim: (
      _chunk: ChunkKey,
      artifact: SemanticArtifact,
      batchId: string,
      as: EnvelopeSigner = signer,
      now = Date.now(),
    ): boolean => {
      const home = homeChunkOf(artifact);
      const doc = chunks.get(home)?.doc;
      if (!doc) return false;
      const states = doc.getMap<unknown>('artifactStates');
      const plan = planOutputClaimReceipt({
        artifact,
        actorId: as.peerId,
        batchId,
        now,
        existing: states.entries(),
      });
      // One live claim receipt per (actor, artifact, batch): replace this actor's earlier receipt.
      doc.transact(() => {
        for (const key of plan.staleKeys) states.delete(key);
      });
      return write(home, 'artifactStates', plan.record, as);
    },
    /** Drop redeemed claim receipts for an artifact so the bounded artifactStates map stays clean. */
    pruneArtifactClaims: (chunk: ChunkKey, artifactId: string) => {
      const doc = chunks.get(chunk)?.doc;
      if (!doc) return;
      doc.transact(() => {
        const states = doc.getMap<unknown>('artifactStates');
        for (const key of outputClaimReceiptKeysToPrune(states.entries(), artifactId)) states.delete(key);
      });
    },
    removeArtifact: (chunk: ChunkKey, artifactId: string) => {
      const doc = chunks.get(chunk)?.doc;
      doc?.transact(() => {
        doc.getMap('artifacts').delete(artifactId);
        const states = doc.getMap('artifactStates');
        const prefix = `${artifactId}:`;
        [...states.keys()].filter((key) => key.startsWith(prefix)).forEach((key) => states.delete(key));
      });
    },
    witness: (chunk: ChunkKey, record: WitnessRecord) => write(chunk, 'witness', record),
    /** 竣工状态写入摆件所在区块；传送门还要写入另一端，两边的人才都能看到它已点亮 */
    activate: async (record: ActivationRecord, keys: readonly ChunkKey[]) => {
      const env = signer.sign(record);
      verifier.trust(env);
      await putInto(keys, (doc) => void writeCollectionEntry(doc, 'activations', record.id, env));
    },
    addNote: (chunk: ChunkKey, collection: NoteCollection, note: BulletinNote) => write(chunk, collection, note),
    removeNote: (chunk: ChunkKey, collection: NoteCollection, id: string) =>
      chunks.get(chunk)?.doc.getMap(collection).delete(id),
    portals: (): PortalAnchor[] => {
      const all = [...chunks.values()].flatMap((c) => c.view.portals);
      // 两端各有一份；任一端已收到竣工记录即视为点亮
      const lit = new Set(all.filter((a) => a.activationState === 'active').map((a) => a.id));
      return [...new Map(all.map((a) => [a.id, lit.has(a.id) ? { ...a, activationState: 'active' as const } : a])).values()];
    },
    /** 锚点写入两端；另一端未载入时直接落盘，下次到访时随常规对账传播 */
    addPortal: async (anchor: PortalAnchor) => {
      const env = signer.sign(anchor);
      verifier.trust(env);
      await putInto([anchor.sourceChunk, anchor.targetChunk], (doc) => void writeCollectionEntry(doc, 'portals', anchor.id, env));
    },
    removePortal: (anchor: PortalAnchor) => putInto([anchor.sourceChunk, anchor.targetChunk], (doc) => doc.getMap('portals').delete(anchor.id)),
    portalsIn: async (chunk: ChunkKey): Promise<PortalAnchor[]> => {
      const open = chunks.get(chunk);
      if (open) return open.view.portals;
      const envs = await readCold(chunk, (doc) => [...doc.getMap<{ payload?: unknown }>('portals').values()], roomId);
      return envs.map((e) => e?.payload).filter(isPortalAnchor);
    },
    /** 向见闻持有者索取一个已打开的区块，不受对方兴趣区限制 */
    ask: (chunk: ChunkKey, link: AuthedLink) => {
      const entry = chunks.get(chunk);
      if (!entry) return;
      asked.add(`${chunk}|${link.peerId}`);
      send(link, vectorPayload(chunk, entry.doc));
    },
    digestOf: (chunk: ChunkKey): ChunkDigest | null => {
      const entry = chunks.get(chunk);
      return entry ? digestDoc(chunk, entry.doc) : null;
    },
    hasWorkOf: (chunk: ChunkKey, author: PeerId) => !!chunks.get(chunk)?.view.artifacts.some((a) => a.creatorPeerId === author),
    /** 载入记忆切片：已打开的区块实时合并并同步给邻居，其余直接落盘 */
    absorb: async (chunk: ChunkKey, update: Uint8Array) => {
      const entry = chunks.get(chunk);
      const safeUpdate = sanitizeAbsorbUpdate(update);
      if (entry) Y.applyUpdate(entry.doc, safeUpdate, IMPORT_ORIGIN);
      else await writeCold(chunk, (doc) => Y.applyUpdate(doc, safeUpdate), roomId);
    },
    /** 人在远处时直接落盘，下次到镇中心时随常规对账传播 */
    addDispute: async (chunk: ChunkKey, record: DisputeRecord) => {
      if (write(chunk, 'disputes', record)) return;
      const env = signer.sign(record);
      verifier.trust(env);
      await putInto([chunk], (doc) => void writeCollectionEntry(doc, 'disputes', record.id, env));
    },
    addLog: (chunk: ChunkKey, entry: WorldLogEntry) => write(chunk, 'log', entry),
    writeVoxelEdit: (chunk: ChunkKey, record: VoxelEditRecord): boolean => {
      const entry = chunks.get(chunk);
      if (entry && entry.view.voxels.length > VOXEL_PRUNE_ABOVE) {
        const map = entry.doc.getMap('voxels');
        entry.doc.transact(() => supersededEdits(entry.view.voxels).forEach((id) => map.delete(id)));
      }
      const isWritten = write(chunk, 'voxels', record);
      // 整体刷新有防抖，自己的改动先补进快照，搭下去就能看见
      if (isWritten) entry!.view = { ...entry!.view, voxels: [...entry!.view.voxels, record] };
      return isWritten;
    },
    writeVoxelTag: (chunk: ChunkKey, record: VoxelTagRecord) => write(chunk, 'voxelTags', record),
    openChunks: (): ChunkKey[] => [...chunks.keys()],
    close: () => {
      refreshScheduler.cancel();
      syncFrames.clear();
      const keys = new Set<ChunkKey>([...chunks.keys(), ...chunkLocks.keys()]);
      return Promise.all([...keys].map((chunk) => close(chunk))).then(() => undefined);
    },
  };
};

export type YjsWorld = ReturnType<typeof createYjsWorld>;

/** 清空本机保存的世界副本；传 roomId 仅清除该房间，不传清除全部本地区块 */
export const wipeLocalWorld = async (roomId?: string): Promise<void> => {
  const databases = await indexedDB.databases();
  const legacyPrefix = roomId !== undefined ? chunkDbPrefix(roomId).replace(/^town-v2/, 'town-v1') : null;
  const names = databases
    .map((d) => d.name ?? '')
    .filter((n) => {
      if (roomId !== undefined) {
        return n.startsWith(chunkDbPrefix(roomId)) || Boolean(legacyPrefix && n.startsWith(legacyPrefix));
      }
      return n.startsWith(DB_PREFIX) || n.startsWith(ROOM_DB_PREFIX) || isLegacyV1DatabaseName(n);
    });
  await Promise.all(
    names.map((name) => new Promise<void>((resolve, reject) => {
      const req = indexedDB.deleteDatabase(name);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error ?? new Error(t('删除失败')));
      req.onblocked = () => reject(new Error(t('另一个标签页正在使用小镇，请先关闭它')));
    })),
  );
};
