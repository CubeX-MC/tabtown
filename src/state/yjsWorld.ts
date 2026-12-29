import { IndexeddbPersistence } from 'y-indexeddb';
import * as Y from 'yjs';
import type { EnvelopeSigner } from '../crypto/signing';
import type { AuthedLink } from '../net/transport';
import { isDisputeRecord } from '../net/claimShape';
import { isActivationRecord, isBulletinNote, isGroundItemRecord, isIncidentEvidence, isPhysicalContainer, isPlacedProp, isPortalAnchor, isPoseRecord, isSemanticArtifact, isVoxelEditRecord, isVoxelTagRecord, isWitnessRecord, isWorldLogEntry } from '../net/validator';
import { evictOverflowGroundItems } from '../../packages/core/src/protocol/items';
import { decodeSubchunkOverrides, MAX_CHUNK_VOXEL_OVERRIDES, parseSubchunkKey, SUBCHUNK_SIZE, voxelIndexKey, type VoxelMatId } from '../../packages/core/src/protocol/voxels';
import { decodeSubchunkPrimitives, subchunkFormatOf, vox3Key, type PrimitiveValue } from '../../packages/core/src/protocol/primitives';
import { upsertPlaceNameEntry, type PlaceNameEntry } from '../../packages/core/src/world/clusters';
import type { ActivationRecord, BulletinNote, ChunkDigest, ChunkKey, DisputeRecord, GroundItemRecord, IncidentEvidence, LinkPayload, PeerId, PhysicalContainer, PlacedProp, PortalAnchor, PoseRecord, SemanticArtifact, SignedClaim, VoxelEditRecord, VoxelTagRecord, WitnessRecord, WorldLogEntry } from '../types/protocol';
import { chunkAt, chunkDistance, MAX_LOG_PER_CHUNK, MAX_NOTES_PER_CHUNK } from '../types/world';
import { fromBase64, toBase64 } from './base64';
import { DB_PREFIX, digestDoc, historyKeys, isAheadOf, readCold, writeCold } from './coldStore';
import { seedBuildingArtifacts } from '../world/townBuildings';
import { composeArtifacts, isArtifactStateRecord, toStateRecord, type ArtifactRecord } from './artifactSync';
import { composeNotes, composePortals, composeProps } from './overlays';
import { createRecordVerifier, enforceBuildLimits, isFromFuture, readRecords } from './records';
import { supersededEdits } from './voxelSync';
import { t } from '../i18n';

const REFRESH_DEBOUNCE_MS = 40;
const EMPTY_UPDATE_BYTES = 2;
const RESTORE_SETTLE_MS = 800;
/** 我已在场这么久之后才连上的人，才算“带着记忆回来的旅人” */
const CARRIER_LEAD_MS = 4_000;
const IMPORT_ORIGIN = 'memory-slice';

type Collection = 'props' | 'notes' | 'knowledge' | 'log' | 'portals' | 'witness' | 'activations' | 'poses' | 'voxels' | 'voxelTags' | 'disputes' | 'artifacts' | 'artifactStates' | 'groundItems' | 'containers' | 'incidents';
/** 依附于某个摆件的记录，拆除时一并清理 */
const ATTACHED: readonly Collection[] = ['witness', 'activations', 'poses'];
export type NoteCollection = 'notes' | 'knowledge';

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
  /** v2.4: 地面掉落物、实体容器与事件举证 */
  groundItems: GroundItemRecord[];
  containers: PhysicalContainer[];
  incidents: IncidentEvidence[];
  /** v2.5: 全区块体素稀疏覆盖与主观地名 */
  voxelOverrides: Map<number, VoxelMatId>;
  /** v3: 纯几何体素稀疏覆盖（Uint32 + RLE, y ∈ [-4, 27]） */
  primitiveOverrides: Map<number, PrimitiveValue>;
  placeNames: Map<string, PlaceNameEntry[]>;
}

interface ChunkDoc {
  doc: Y.Doc;
  persistence: IndexeddbPersistence;
  view: ChunkView;
  openedAt: number;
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
}

const EMPTY_VIEW: ChunkView = { props: [], notes: [], knowledge: [], log: [], portals: [], voxels: [], voxelTags: [], disputes: [], artifacts: [], groundItems: [], containers: [], incidents: [], voxelOverrides: new Map(), primitiveOverrides: new Map(), placeNames: new Map() };
/** 每条举证附带整条签名链，约数 KB，因此上限较低 */
const MAX_DISPUTES = 40;
const SOFT_CAPS: Partial<Record<Collection, number>> = {
  notes: MAX_NOTES_PER_CHUNK,
  knowledge: MAX_NOTES_PER_CHUNK,
  log: MAX_LOG_PER_CHUNK,
  witness: 400,
  activations: 100,
  poses: 200,
  voxels: 4000,
  voxelTags: 200,
  disputes: MAX_DISPUTES,
  artifacts: 80,
  artifactStates: 200,
  groundItems: 96,
  containers: 64,
  incidents: 80,
};
/** 编辑记录超过此数时，顺手清掉已被完全覆盖的旧记录 */
const VOXEL_PRUNE_ABOVE = 600;

const byNewest = <T extends { createdAt: number }>(a: T, b: T) => b.createdAt - a.createdAt;
/** 裁剪顺序用；无效或未来时间按 0 计，最先被清掉 */
const createdAtOf = (env: unknown): number => {
  const at = Number((env as { payload?: { createdAt?: unknown } } | null)?.payload?.createdAt) || 0;
  return isFromFuture(at) ? 0 : at;
};

/**
 * 每个区块一份 Y.Doc，经可靠通道做增量同步：
 *   状态向量 → 对方回传缺失的差异；若发现对方领先，再回以自己的状态向量索取。
 */
export const createYjsWorld = ({ signer, links, send, onChange, onRestored, onServed, onCold }: WorldDeps) => {
  const chunks = new Map<ChunkKey, ChunkDoc>();
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  const restoring = new Map<string, { link: AuthedLink; chunk: ChunkKey; ids: Set<string>; isCarrier: boolean }>();
  const asked = new Set<string>(); // 主动向“见闻”持有者索取过的 区块|节点

  const readView = (doc: Y.Doc, chunk: ChunkKey): ChunkView => {
    const entries = (name: Collection) => doc.getMap<unknown>(name).entries();
    const notesOf = (name: NoteCollection) =>
      readRecords(entries(name), isBulletinNote, (n) => n.authorPeerId, verifier).sort(byNewest).slice(0, MAX_NOTES_PER_CHUNK);
    const witness = readRecords(entries('witness'), isWitnessRecord, (w) => w.witnessPeerId, verifier);
    const activations = readRecords(entries('activations'), isActivationRecord, (a) => a.activatorPeerId, verifier);
    const poses = readRecords(entries('poses'), isPoseRecord, (p) => p.moverPeerId, verifier);
    return {
      props: composeProps(enforceBuildLimits(readRecords(entries('props'), isPlacedProp, (p) => p.creatorPeerId, verifier)), { witness, activations, poses }),
      notes: composeNotes(notesOf('notes'), witness),
      knowledge: notesOf('knowledge'),
      log: readRecords(entries('log'), isWorldLogEntry, (e) => e.authorPeerId, verifier).sort(byNewest).slice(0, MAX_LOG_PER_CHUNK),
      portals: composePortals(readRecords(entries('portals'), isPortalAnchor, (a) => a.creatorPeerId, verifier), activations),
      voxels: readRecords(entries('voxels'), isVoxelEditRecord, (r) => r.authorPeerId, verifier),
      voxelTags: readRecords(entries('voxelTags'), isVoxelTagRecord, (r) => r.authorPeerId, verifier),
      disputes: readRecords(entries('disputes'), isDisputeRecord, (d) => d.complainantPeerId, verifier).sort(byNewest).slice(0, MAX_DISPUTES),
      artifacts: composeArtifacts(
        readRecords(
          entries('artifacts'),
          (v): v is ArtifactRecord => isSemanticArtifact(v) && typeof (v as { id?: unknown }).id === 'string',
          (r) => r.creatorPeerId,
          verifier,
        ),
        readRecords(entries('artifactStates'), isArtifactStateRecord, (r) => r.actorPeerId, verifier),
        seedBuildingArtifacts(chunk, new Set()),
      ),
      groundItems: readRecords(entries('groundItems'), isGroundItemRecord, (g) => g.droppedByPeerId, verifier),
      containers: readRecords(entries('containers'), isPhysicalContainer, (c) => c.creatorPeerId, verifier),
      incidents: readRecords(
        entries('incidents'),
        (v): v is IncidentEvidence & { createdAt: number } => isIncidentEvidence(v),
        (i) => i.perpetratorPeerId,
        verifier,
      ),
      voxelOverrides: (() => {
        const out = new Map<number, VoxelMatId>();
        for (const [sk, raw] of doc.getMap<unknown>('yVoxelSubchunks').entries()) {
          const parsed = parseSubchunkKey(sk);
          if (!parsed) continue;
          const bytes = raw instanceof Uint8Array ? raw : typeof raw === 'string' ? fromBase64(raw) : null;
          if (!bytes) continue;
          const bx = parsed.sx * SUBCHUNK_SIZE;
          const bz = parsed.sz * SUBCHUNK_SIZE;
          for (const e of decodeSubchunkOverrides(bytes)) {
            if (out.size >= MAX_CHUNK_VOXEL_OVERRIDES) break;
            out.set(voxelIndexKey(bx + e.lx, e.y, bz + e.lz), e.mat);
          }
        }
        return out;
      })(),
      primitiveOverrides: (() => {
        const out = new Map<number, PrimitiveValue>();
        for (const [sk, raw] of doc.getMap<unknown>('yPrimSubchunks').entries()) {
          const parsed = parseSubchunkKey(sk);
          if (!parsed) continue;
          const bytes = raw instanceof Uint8Array ? raw : typeof raw === 'string' ? fromBase64(raw) : null;
          if (!bytes || subchunkFormatOf(bytes) !== 'v3-primitive') continue;
          const bx = parsed.sx * SUBCHUNK_SIZE;
          const bz = parsed.sz * SUBCHUNK_SIZE;
          for (const e of decodeSubchunkPrimitives(bytes)) {
            if (out.size >= MAX_CHUNK_VOXEL_OVERRIDES) break;
            out.set(vox3Key(bx + e.x, e.y, bz + e.z), { shape: e.shape, rot: e.rot, color: e.color, finish: e.finish, flags: e.flags });
          }
        }
        return out;
      })(),
      placeNames: (() => {
        const out = new Map<string, PlaceNameEntry[]>();
        for (const [key, raw] of doc.getMap<unknown>('yPlaceNames').entries()) {
          const env = raw as { payload?: { id?: string; clusterId?: string; peerId?: PeerId; label?: string; ts?: number }; senderPeerId?: PeerId };
          const pn = env?.payload;
          if (!pn || pn.id !== key || typeof pn.peerId !== 'string' || pn.peerId !== env.senderPeerId || typeof pn.clusterId !== 'string' || typeof pn.label !== 'string') continue;
          out.set(pn.clusterId, upsertPlaceNameEntry(out.get(pn.clusterId) ?? [], { peerId: pn.peerId, label: pn.label, ts: Number(pn.ts) || 0 }));
        }
        return out;
      })(),
    };
  };

  const refresh = () => {
    refreshTimer = undefined;
    for (const [key, entry] of chunks) {
      const view = readView(entry.doc, key);
      // 摆件必须存放在其坐标所属的区块，防止借道别的区块绕过上限
      entry.view = { ...view, props: view.props.filter((p) => chunkAt(p.pos) === key), portals: view.portals.filter((a) => a.sourceChunk === key || a.targetChunk === key) };
    }
    onChange();
  };
  const scheduleRefresh = () => {
    refreshTimer ??= setTimeout(refresh, REFRESH_DEBOUNCE_MS);
  };
  const verifier = createRecordVerifier(scheduleRefresh);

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

  const open = (chunk: ChunkKey) => {
    if (chunks.has(chunk)) return;
    const doc = new Y.Doc();
    const persistence = new IndexeddbPersistence(`${DB_PREFIX}${chunk}`, doc);
    chunks.set(chunk, { doc, persistence, view: EMPTY_VIEW, openedAt: Date.now() });
    doc.on('update', (update: Uint8Array, origin: unknown) => {
      scheduleRefresh();
      if (origin === persistence) return; // 落盘数据载入后由 synced 统一对账
      const from = links().find((l) => l === origin);
      const payload: LinkPayload = { type: 'crdt_update', chunk, update: toBase64(update) };
      links()
        .filter((l) => l !== origin && l.interest.includes(chunk))
        // 转发只补上“与来源互不相连”的节点，已直连来源的节点会自己收到
        .filter((l) => !from || chunkDistance(from.chunk, l.chunk) > 1)
        .forEach((l) => send(l, payload));
    });
    persistence.once('synced', () => {
      scheduleRefresh();
      shareVector(chunk, links());
    });
  };

  const close = (chunk: ChunkKey) => {
    const entry = chunks.get(chunk);
    if (!entry) return;
    chunks.delete(chunk);
    entry.persistence.destroy().catch((err: unknown) => console.warn('[yjs] 关闭持久化失败', err));
    entry.doc.destroy();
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

  const applyFrom = (chunk: ChunkKey, entry: ChunkDoc, update: Uint8Array, link: AuthedLink) => {
    const metAt = Math.max(link.connectedAt, entry.openedAt);
    const before = historyKeys(entry.doc, metAt);
    Y.applyUpdate(entry.doc, update, link);
    const added = [...historyKeys(entry.doc, metAt)].filter((id) => !before.has(id));
    if (!added.length) return;
    const key = `${chunk}|${link.peerId}`;
    const pending = restoring.get(key);
    if (pending) return added.forEach((id) => pending.ids.add(id));
    const isCarrier = asked.has(key) || link.connectedAt - entry.openedAt > CARRIER_LEAD_MS;
    restoring.set(key, { link, chunk, ids: new Set(added), isCarrier });
    setTimeout(() => settleRestoration(key), RESTORE_SETTLE_MS);
  };

  const write = <T extends { id: string }>(chunk: ChunkKey, name: Collection, record: T, as: EnvelopeSigner = signer): boolean => {
    const entry = chunks.get(chunk);
    if (!entry) return false;
    const map = entry.doc.getMap<unknown>(name);
    const env = as.sign(record);
    verifier.trust(env);
    entry.doc.transact(() => {
      map.set(record.id, env);
      const cap = SOFT_CAPS[name];
      if (!cap || map.size <= cap) return;
      [...map.entries()]
        .sort(([, a], [, b]) => createdAtOf(a) - createdAtOf(b))
        .slice(0, map.size - cap)
        .forEach(([id]) => map.delete(id));
    });
    return true;
  };

  /** 改动多个区块：已打开的实时同步，未打开的直接落盘，下次到访时随常规对账传播 */
  const putInto = async (keys: readonly ChunkKey[], change: (doc: Y.Doc) => void): Promise<void> => {
    await Promise.all([...new Set(keys)].map(async (key) => {
      const entry = chunks.get(key);
      if (entry) change(entry.doc);
      else await writeCold(key, change);
    }));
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
      if (payload.type !== 'crdt_state_vector' && payload.type !== 'crdt_update') return;
      const entry = chunks.get(payload.chunk);
      if (!entry) return onCold?.(payload, link);
      try {
        if (payload.type === 'crdt_update') {
          return applyFrom(payload.chunk, entry, fromBase64(payload.update), link);
        }
        const remote = fromBase64(payload.vector);
        const diff = Y.encodeStateAsUpdate(entry.doc, remote);
        if (diff.length > EMPTY_UPDATE_BYTES) {
          send(link, { type: 'crdt_update', chunk: payload.chunk, update: toBase64(diff) });
          onServed?.(link);
        }
        const local = Y.decodeStateVector(Y.encodeStateVector(entry.doc));
        if (isAheadOf(Y.decodeStateVector(remote), local)) send(link, vectorPayload(payload.chunk, entry.doc));
      } catch (err) {
        console.warn('[yjs] 丢弃无法解析的同步数据', err);
      }
    },
    view: (chunk: ChunkKey): ChunkView => chunks.get(chunk)?.view ?? EMPTY_VIEW,
    /** 已打开区块的共享文档，世界原住民的工作区存在其中 */
    docOf: (chunk: ChunkKey): Y.Doc | undefined => chunks.get(chunk)?.doc,
    allProps: (): PlacedProp[] => [...chunks.values()].flatMap((c) => c.view.props),
    allArtifacts: (): SemanticArtifact[] => {
      const merged = new Map<string, SemanticArtifact>();
      for (const c of chunks.values()) {
        for (const a of c.view.artifacts) {
          const prev = merged.get(a.artifactId);
          if (!prev || a.lastMutatedAt >= prev.lastMutatedAt) merged.set(a.artifactId, a);
        }
      }
      return [...merged.values()];
    },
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
    putGroundItem: (chunk: ChunkKey, record: GroundItemRecord, as: EnvelopeSigner = signer): boolean => {
      const entry = chunks.get(chunk);
      if (!entry) return false;
      const ok = write(chunk, 'groundItems', record, as);
      if (ok) {
        const overflow = evictOverflowGroundItems([...entry.view.groundItems, record]);
        if (overflow.length) {
          const map = entry.doc.getMap('groundItems');
          entry.doc.transact(() => overflow.forEach((id) => map.delete(id)));
        }
      }
      return ok;
    },
    removeGroundItem: (chunk: ChunkKey, id: string) => chunks.get(chunk)?.doc.getMap('groundItems').delete(id),
    putContainer: (chunk: ChunkKey, record: PhysicalContainer, as: EnvelopeSigner = signer): boolean =>
      write(chunk, 'containers', record, as),
    removeContainer: (chunk: ChunkKey, id: string) => chunks.get(chunk)?.doc.getMap('containers').delete(id),
    addIncident: (chunk: ChunkKey, record: IncidentEvidence, as: EnvelopeSigner = signer): boolean =>
      write(chunk, 'incidents', { ...record, createdAt: record.ts }, as),
    putVoxelSubchunk: (chunk: ChunkKey, subchunkKey: string, bytes: Uint8Array | null): boolean => {
      const entry = chunks.get(chunk);
      if (!entry) return false;
      const map = entry.doc.getMap<Uint8Array>('yVoxelSubchunks');
      if (bytes && bytes.length > 0) map.set(subchunkKey, bytes);
      else map.delete(subchunkKey);
      return true;
    },
    putPrimSubchunk: (chunk: ChunkKey, subchunkKey: string, bytes: Uint8Array | null): boolean => {
      const entry = chunks.get(chunk);
      if (!entry) return false;
      const map = entry.doc.getMap<Uint8Array>('yPrimSubchunks');
      if (bytes && bytes.length > 0) map.set(subchunkKey, bytes);
      else map.delete(subchunkKey);
      return true;
    },
    putPlaceName: (chunk: ChunkKey, clusterId: string, label: string, as: EnvelopeSigner = signer): boolean => {
      const entry = chunks.get(chunk);
      if (!entry) return false;
      const payload = { id: `${clusterId}:${as.peerId.slice(0, 12)}`, clusterId, peerId: as.peerId, label: label.slice(0, 28), ts: Date.now() };
      const env = as.sign(payload);
      verifier.trust(env);
      entry.doc.getMap('yPlaceNames').set(payload.id, env);
      return true;
    },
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
    removeArtifact: (chunk: ChunkKey, artifactId: string) =>
      chunks.get(chunk)?.doc.getMap('artifacts').delete(artifactId),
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
      await putInto(keys, (doc) => void doc.getMap('activations').set(record.id, env));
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
      await putInto([anchor.sourceChunk, anchor.targetChunk], (doc) => void doc.getMap('portals').set(anchor.id, env));
    },
    removePortal: (anchor: PortalAnchor) => putInto([anchor.sourceChunk, anchor.targetChunk], (doc) => doc.getMap('portals').delete(anchor.id)),
    portalsIn: async (chunk: ChunkKey): Promise<PortalAnchor[]> => {
      const open = chunks.get(chunk);
      if (open) return open.view.portals;
      const envs = await readCold(chunk, (doc) => [...doc.getMap<{ payload?: unknown }>('portals').values()]);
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
      else await writeCold(chunk, (doc) => Y.applyUpdate(doc, update));
    },
    /** 人在远处时直接落盘，下次到镇中心时随常规对账传播 */
    addDispute: async (chunk: ChunkKey, record: DisputeRecord) => {
      if (write(chunk, 'disputes', record)) return;
      const env = signer.sign(record);
      verifier.trust(env);
      await putInto([chunk], (doc) => void doc.getMap('disputes').set(record.id, env));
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
      clearTimeout(refreshTimer);
      [...chunks.keys()].forEach(close);
    },
  };
};

export type YjsWorld = ReturnType<typeof createYjsWorld>;

/** 清空本机保存的世界副本；在线邻居仍持有的数据会在下次连接时重新同步回来 */
export const wipeLocalWorld = async (): Promise<void> => {
  const databases = await indexedDB.databases();
  const names = databases.map((d) => d.name ?? '').filter((n) => n.startsWith(DB_PREFIX));
  await Promise.all(
    names.map((name) => new Promise<void>((resolve, reject) => {
      const req = indexedDB.deleteDatabase(name);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error ?? new Error(t('删除失败')));
      req.onblocked = () => reject(new Error(t('另一个标签页正在使用小镇，请先关闭它')));
    })),
  );
};
