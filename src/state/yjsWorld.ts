import { IndexeddbPersistence } from 'y-indexeddb';
import * as Y from 'yjs';
import type { EnvelopeSigner } from '../crypto/signing';
import type { AuthedLink } from '../net/transport';
import { isDisputeRecord } from '../net/claimShape';
import { isActivationRecord, isBulletinNote, isGroundItemRecord, isIncidentEvidence, isPhysicalContainer, isPlacedProp, isPortalAnchor, isPoseRecord, isSemanticArtifact, isVoxelEditRecord, isVoxelTagRecord, isWitnessRecord, isWorldLogEntry } from '../net/validator';
import type { ActivationRecord, BulletinNote, ChunkDigest, ChunkKey, DisputeRecord, GroundItemRecord, IncidentEvidence, LinkPayload, PeerId, PhysicalContainer, PlacedProp, PortalAnchor, PoseRecord, PrefabId, SemanticArtifact, SignedClaim, SignedEnvelope, VoxelEditRecord, VoxelTagRecord, WitnessRecord, WorldLogEntry } from '../types/protocol';
import { chunkAt, chunkDistance, PREFABS } from '../types/world';
import { fromBase64, toBase64 } from './base64';
import { chunkDbName, chunkDbPrefix, DB_PREFIX, digestDoc, historyKeys, isAheadOf, readCold, ROOM_DB_PREFIX, writeCold } from './coldStore';
import { migrateLegacyProp, naturalWonderLandmarks } from '../world/worldSeeds';
import { resolveArtifactPhysics, withResolvedPhysics } from '../../packages/core/src/protocol/physics';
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
import { SOFT_CAPS as CORE_SOFT_CAPS } from '../../packages/core/src/protocol/constants';
import { createChunkFirewall, writeCollectionEntry, type ChunkFirewall } from '../../packages/core/src/protocol/crdtFirewall';
import { createSyncFrameReassembler, encodeCrdtUpdatePayloads } from '../../packages/core/src/net/syncFrame';
import { isMediaRelicMeta, type MediaRelicMeta } from '../../packages/core/src/protocol/mediaRelic';
import { composeArtifacts, isArtifactStateRecord, toClaimReceiptRecord, toStateRecord, type ArtifactRecord } from './artifactSync';
import type { ArtifactOutputClaim } from '../../packages/core/src/protocol/artifactClaims';
import { composeNotes, composePortals, composeProps } from './overlays';
import { createRecordVerifier, enforceBuildLimits, readRecords, readSignedRecords } from './records';
import { supersededEdits } from './voxelSync';
import { t } from '../i18n';

import { createCoalescedScheduler } from './syncCoalesce';
import { cachedSeedArtifacts } from '../world/seedCache';

const REFRESH_DEBOUNCE_MS = 64;
const EMPTY_UPDATE_BYTES = 2;
const RESTORE_SETTLE_MS = 800;
/** 我已在场这么久之后才连上的人，才算“带着记忆回来的旅人” */
const CARRIER_LEAD_MS = 4_000;
const IMPORT_ORIGIN = 'memory-slice';

type Collection = 'props' | 'notes' | 'knowledge' | 'log' | 'portals' | 'witness' | 'activations' | 'poses' | 'voxels' | 'voxelTags' | 'disputes' | 'artifacts' | 'artifactStates' | 'groundItems' | 'containers' | 'incidents' | 'crops' | 'animals' | 'relics' | 'landmarks';
/** 依附于某个摆件的记录，拆除时一并清理 */
const ATTACHED: readonly Collection[] = ['witness', 'activations', 'poses'];
export type NoteCollection = 'notes' | 'knowledge';
const ALL_COLLECTIONS: readonly Collection[] = [
  'props', 'notes', 'knowledge', 'log', 'portals', 'witness', 'activations', 'poses', 'voxels', 'voxelTags',
  'disputes', 'artifacts', 'artifactStates', 'groundItems', 'containers', 'incidents', 'crops', 'animals', 'relics', 'landmarks',
];

export interface ChunkView {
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
  /** Optional custom room ID for IndexedDB chunk isolation (default/main/town preserves `town-v1-chunk-<chunk>`). */
  roomId?: string;
  /** Optional lookup of a holder's positive trust list so `trust_gated` artifact states replay consistently. */
  trustedBy?: (holder: PeerId) => ReadonlySet<PeerId> | undefined;
}

const EMPTY_VIEW: ChunkView = { props: [], notes: [], knowledge: [], log: [], portals: [], voxels: [], voxelTags: [], disputes: [], artifacts: [], groundItems: [], containers: [], incidents: [], crops: [], animals: [], relics: [], landmarks: [] };
const MAX_DISPUTES = CORE_SOFT_CAPS.disputes;
/** 编辑记录超过此数时，顺手清掉已被完全覆盖的旧记录 */
const VOXEL_PRUNE_ABOVE = 600;

const byNewest = <T extends { createdAt: number }>(a: T, b: T) => b.createdAt - a.createdAt;
/**
 * 每个区块一份 Y.Doc，经可靠通道做增量同步：
 *   状态向量 → 对方回传缺失的差异；若发现对方领先，再回以自己的状态向量索取。
 */
export const createYjsWorld = ({ signer, links, send, onChange, onRestored, onServed, onCold, roomId, trustedBy }: WorldDeps) => {
  const chunks = new Map<ChunkKey, ChunkDoc>();
  /** Serializes open/close lifecycle work per chunk key. */
  const chunkLocks = new Map<ChunkKey, Promise<void>>();
  const syncFrames = createSyncFrameReassembler();
  const restoring = new Map<string, { link: AuthedLink; chunk: ChunkKey; ids: Set<string>; isCarrier: boolean }>();
  const asked = new Set<string>(); // 主动向“见闻”持有者索取过的 区块|节点

  /** 非地标切片（props/notes/artifacts/…）；landmarks 由 readLandmarkSlice 单独计算 */
  const readChunkSlices = (doc: Y.Doc, chunk: ChunkKey): ChunkView => {
    const entries = (name: Collection) => doc.getMap<unknown>(name).entries();
    const notesOf = (name: NoteCollection) =>
      readRecords(entries(name), isBulletinNote, (n) => n.authorPeerId, verifier).sort(byNewest).slice(0, CORE_SOFT_CAPS.notes);
    const witness = readRecords(entries('witness'), isWitnessRecord, (w) => w.witnessPeerId, verifier);
    const activations = readRecords(entries('activations'), isActivationRecord, (a) => a.activatorPeerId, verifier);
    const poses = readRecords(entries('poses'), isPoseRecord, (p) => p.moverPeerId, verifier);
    // P1.5: the Yjs `props` map is a read-only legacy migration source. Compose SemanticArtifacts
    // first, then project artifact-backed prefabs into the SAME PlacedProp view while shadowing
    // legacy rows that have already been superseded by an artifact (never render both tracks).
    const rawLegacyProps = readRecords(entries('props'), isPlacedProp, (p) => p.creatorPeerId, verifier);
    const composedLegacyProps = composeProps(enforceBuildLimits(rawLegacyProps), { witness, activations, poses });
    const legacySeeds = composedLegacyProps.map((prop) => migrateLegacyProp(prop, chunk));
    const seedArts = [...cachedSeedArtifacts(chunk)];
    const knownSeedIds = new Set(seedArts.map((seed) => seed.artifactId));
    for (const seed of legacySeeds) {
      if (knownSeedIds.has(seed.artifactId)) continue;
      seedArts.push(seed);
      knownSeedIds.add(seed.artifactId);
    }
    const originalArtifactRecords = readRecords(
      entries('artifacts'),
      (v): v is ArtifactRecord => isSemanticArtifact(v) && typeof (v as { id?: unknown }).id === 'string',
      (r) => r.creatorPeerId,
      verifier,
    );
    const artifactStateRecords = readRecords(entries('artifactStates'), isArtifactStateRecord, (r) => r.actorPeerId, verifier);
    const composedArtifacts = (() => {
      const composed = composeArtifacts(originalArtifactRecords, artifactStateRecords, seedArts, trustedBy)
        .map((artifact) => (artifact.physics ? artifact : withResolvedPhysics(artifact)));
      const ids = new Set(composed.map((a) => a.artifactId));
      const migrated = legacySeeds.filter((artifact) => !ids.has(artifact.artifactId));
      return [...composed, ...migrated.map((artifact) => withResolvedPhysics(artifact))];
    })();
    // Only durable artifacts (or legacy props being migrated) become PlacedProp rows; virtual
    // town seeds keep their artifact-only representation so the legacy prop view stays stable.
    const durableArtifactIds = new Set<string>(legacySeeds.map((a) => a.artifactId));
    for (const original of originalArtifactRecords) durableArtifactIds.add(original.artifactId);
    for (const state of artifactStateRecords) if (!state.claimOutput) durableArtifactIds.add(state.artifactId);
    const artifactProps: PlacedProp[] = [];
    for (const artifact of composedArtifacts) {
      if (!durableArtifactIds.has(artifact.artifactId)) continue;
      if (!artifact.propKind || artifact.parentKind !== 'chunk_ground' || !artifact.pos) continue;
      if (artifact.dismantled || resolveArtifactPhysics(artifact).durability <= 0) continue;
      const prefabId = artifact.propKind as PrefabId;
      if (!Object.prototype.hasOwnProperty.call(PREFABS, prefabId)) continue;
      artifactProps.push({
        id: artifact.artifactId.startsWith('prop_') ? artifact.artifactId.slice(5) : artifact.artifactId,
        prefabId,
        pos: artifact.pos,
        rotY: artifact.rot ?? 0,
        colorHex: PREFABS[prefabId].defaultColor,
        ...(artifact.name ? { label: artifact.name } : {}),
        ...(prefabId === 'signpost' ? { text: artifact.stateText.slice(0, 80) } : {}),
        creatorPeerId: artifact.creatorPeerId,
        createdAt: artifact.createdAt,
        ...(artifact.accessRule !== 'public' ? { isLocked: true } : {}),
      });
    }
    const artifactPropIds = new Set(artifactProps.map((p) => p.id));
    const props = composeProps(
      enforceBuildLimits([...rawLegacyProps.filter((p) => !artifactPropIds.has(p.id)), ...artifactProps]),
      { witness, activations, poses },
    );
    return {
      props,
      notes: composeNotes(notesOf('notes'), witness),
      knowledge: notesOf('knowledge'),
      log: readRecords(entries('log'), isWorldLogEntry, (e) => e.authorPeerId, verifier).sort(byNewest).slice(0, CORE_SOFT_CAPS.log),
      portals: composePortals(readRecords(entries('portals'), isPortalAnchor, (a) => a.creatorPeerId, verifier), activations),
      voxels: readRecords(entries('voxels'), isVoxelEditRecord, (r) => r.authorPeerId, verifier),
      voxelTags: readRecords(entries('voxelTags'), isVoxelTagRecord, (r) => r.authorPeerId, verifier),
      disputes: readRecords(entries('disputes'), isDisputeRecord, (d) => d.complainantPeerId, verifier).sort(byNewest).slice(0, MAX_DISPUTES),
      artifacts: composedArtifacts,
      groundItems: readRecords(entries('groundItems'), isGroundItemRecord, (g) => g.droppedByPeerId, verifier),
      containers: readSignedRecords(entries('containers'), isPhysicalContainer, (c) => Math.max(c.createdAt, c.lastMutatedAt), verifier),
      incidents: readSignedRecords(
        entries('incidents'),
        (v): v is IncidentEvidence => isIncidentEvidence(v),
        (i) => i.ts,
        verifier,
      ).sort((a, b) => b.ts - a.ts).slice(0, CORE_SOFT_CAPS.incidents),
      crops: composeCropPlots(readRecords(entries('crops'), isCropPlotRecord, (c) => c.authorPeerId, verifier), chunk),
      animals: composeAnimals(readRecords(entries('animals'), isAnimalRecord, (a) => a.authorPeerId, verifier), chunk),
      relics: readRecords(entries('relics'), isMediaRelicMeta, (r) => r.authorId, verifier),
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
    const seedArts = cachedSeedArtifacts(chunk);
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
  const verifier = createRecordVerifier(() => {
    for (const entry of chunks.values()) entry.dirtyRevision += 1;
    scheduleRefresh();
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
      const verdict = entry.firewall.verify(update, {
        origin: link,
        onAcceptedEntry: (env) => verifier.trust(env),
      });
      const added = [...historyKeys(entry.doc, metAt)].filter((id) => !before.has(id));
      trackAddedHistory(chunk, entry, added, link);
      if (!verdict.ok) {
        console.warn('[yjs] 拒绝入站 CRDT 更新', verdict.reason, verdict.detail);
        return;
      }
    } catch (err) {
      console.warn('[yjs] 丢弃无法解析的同步数据', err);
    }
  };

  const write = <T extends { id: string }>(chunk: ChunkKey, name: Collection, record: T, as: EnvelopeSigner = signer): boolean => {
    const entry = chunks.get(chunk);
    if (!entry) return false;
    const env = as.sign(record);
    verifier.trust(env);
    return writeCollectionEntry(entry.doc, name, record.id, env, { author: as.peerId });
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
    for (const c of chunks.values()) {
      for (const a of c.view.artifacts) {
        const prev = merged.get(a.artifactId);
        if (!prev || a.lastMutatedAt >= prev.lastMutatedAt) merged.set(a.artifactId, a);
      }
    }
    return [...merged.values()];
  };

  return {
    setWindow: (window: readonly ChunkKey[]) => {
      [...chunks.keys()].filter((k) => !window.includes(k)).forEach(close);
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
    view: (chunk: ChunkKey): ChunkView => chunks.get(chunk)?.view ?? EMPTY_VIEW,
    /** 已打开区块的共享文档，世界原住民的工作区存在其中 */
    docOf: (chunk: ChunkKey): Y.Doc | undefined => chunks.get(chunk)?.doc,
    allProps: (): PlacedProp[] => [...chunks.values()].flatMap((c) => c.view.props),
    allArtifacts: collectAllArtifacts,
    allGroundItems: (): GroundItemRecord[] => [...chunks.values()].flatMap((c) => c.view.groundItems),
    allContainers: (): PhysicalContainer[] => {
      const merged = new Map<string, PhysicalContainer>();
      for (const c of chunks.values()) {
        for (const box of c.view.containers) {
          const prev = merged.get(box.id);
          if (!prev || box.lastMutatedAt >= prev.lastMutatedAt) merged.set(box.id, box);
        }
      }
      return [...merged.values()];
    },
    allIncidents: (): IncidentEvidence[] => [...chunks.values()].flatMap((c) => c.view.incidents),
    allCrops: (): CropPlotRecord[] => [...chunks.values()].flatMap((c) => c.view.crops),
    allAnimals: (): AnimalRecord[] => [...chunks.values()].flatMap((c) => c.view.animals),
    allRelics: (): MediaRelicMeta[] => {
      const merged = new Map<string, MediaRelicMeta>();
      for (const c of chunks.values()) {
        for (const r of c.view.relics) {
          const prev = merged.get(r.id);
          if (!prev || r.lastTouchedAt >= prev.lastTouchedAt) merged.set(r.id, r);
        }
      }
      return [...merged.values()];
    },
    allLandmarks: (): SemanticLandmark[] => {
      const merged = new Map<string, SemanticLandmark>();
      for (const c of chunks.values()) {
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
      const isOriginal = as.peerId === artifact.creatorPeerId && !chunks.get(chunk)?.doc.getMap('artifacts').has(artifact.artifactId);
      if (!isOriginal) return write(chunk, 'artifactStates', toStateRecord(artifact, as.peerId, attachedClaim), as);
      const bounded: SemanticArtifact = {
        ...artifact,
        recentWitnesses: artifact.recentWitnesses.slice(-16),
        historyTail: artifact.historyTail.slice(-5),
      };
      return write(chunk, 'artifacts', { ...bounded, id: bounded.artifactId, createdAt: bounded.createdAt }, as);
    },
    /**
     * Claim-by-Receipt (P1.2): persist a claim-only `claim_output` state record.
     * Never touches the actor's state snapshot or the artifact's production fields.
     */
    putArtifactClaim: (
      chunk: ChunkKey,
      artifact: SemanticArtifact,
      claim: ArtifactOutputClaim,
      as: EnvelopeSigner = signer,
    ): boolean => {
      if (!claim.batchId || !claim.claimId) return false;
      const doc = chunks.get(chunk)?.doc;
      // One live claim receipt per (actor, artifact, batch): replace this actor's earlier receipt.
      doc?.transact(() => {
        const states = doc.getMap<unknown>('artifactStates');
        for (const [key, raw] of states.entries()) {
          const payload = (raw as { payload?: { artifactId?: string; actorPeerId?: string; claimOutput?: ArtifactOutputClaim } })?.payload;
          if (payload?.claimOutput && payload.artifactId === artifact.artifactId &&
            payload.actorPeerId === as.peerId && payload.claimOutput.batchId === claim.batchId) {
            states.delete(key);
          }
        }
      });
      return write(chunk, 'artifactStates', toClaimReceiptRecord(artifact, claim), as);
    },
    /** Drop redeemed claim receipts for an artifact so the bounded artifactStates map stays clean. */
    pruneArtifactClaims: (chunk: ChunkKey, artifactId: string) => {
      const doc = chunks.get(chunk)?.doc;
      if (!doc) return;
      doc.transact(() => {
        const states = doc.getMap<unknown>('artifactStates');
        for (const [key, raw] of states.entries()) {
          const payload = (raw as { payload?: { artifactId?: string; claimOutput?: unknown } })?.payload;
          if (payload?.artifactId === artifactId && payload.claimOutput) states.delete(key);
        }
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
    placeProp: (prop: PlacedProp) => write(chunkAt(prop.pos), 'props', prop),
    removeProp: (prop: PlacedProp) => {
      const doc = chunks.get(chunkAt(prop.pos))?.doc;
      doc?.transact(() => {
        doc.getMap('props').delete(prop.id);
        for (const name of ATTACHED) {
          const map = doc.getMap(name);
          [...map.keys()].filter((key) => key.startsWith(prop.id)).forEach((key) => map.delete(key));
        }
      });
    },
    witness: (chunk: ChunkKey, record: WitnessRecord) => write(chunk, 'witness', record),
    movePropTo: (chunk: ChunkKey, record: PoseRecord) => write(chunk, 'poses', record),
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
    hasWorkOf: (chunk: ChunkKey, author: PeerId) => !!chunks.get(chunk)?.view.props.some((p) => p.creatorPeerId === author),
    /** 载入记忆切片：已打开的区块实时合并并同步给邻居，其余直接落盘 */
    absorb: async (chunk: ChunkKey, update: Uint8Array) => {
      const entry = chunks.get(chunk);
      if (entry) Y.applyUpdate(entry.doc, update, IMPORT_ORIGIN);
      else await writeCold(chunk, (doc) => Y.applyUpdate(doc, update), roomId);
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
  const names = databases
    .map((d) => d.name ?? '')
    .filter((n) => (roomId !== undefined ? n.startsWith(chunkDbPrefix(roomId)) : n.startsWith(DB_PREFIX) || n.startsWith(ROOM_DB_PREFIX)));
  await Promise.all(
    names.map((name) => new Promise<void>((resolve, reject) => {
      const req = indexedDB.deleteDatabase(name);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error ?? new Error(t('删除失败')));
      req.onblocked = () => reject(new Error(t('另一个标签页正在使用小镇，请先关闭它')));
    })),
  );
};
