import { isLandmarkKindEligible } from '../../packages/core/src/protocol/landmarks';
import { homeChunkOf } from '../../packages/core/src/protocol/artifactSync';
import { COLLECTION_LIMITS, MAX_ARTIFACTS_PER_AUTHOR } from '../../packages/core/src/protocol/constants';
import { resolveArtifactCollider } from '../../packages/core/src/protocol/collision';
import { resolveArtifactPhysics } from '../../packages/core/src/protocol/physics';
import { isArtifactSolid } from '../../packages/core/src/protocol/artifactSolid';
import { resolveArtifactTraits } from '../../packages/core/src/protocol/traits';
import { validatePlacementClearance } from '../../packages/core/src/agent/pathfinding';
import { createRateLimiter } from '../net/validator';
import type { ActorRuntime } from '../state/actors';
import { showToast, useTownStore } from '../state/useTownStore';
import type { YjsWorld } from '../state/yjsWorld';
import type { BulletinNote, ChunkKey, PeerId, PlacedProp, PortalAnchor, PrefabId, SemanticArtifact, Vec3 } from '../types/protocol';
import {
  BUILD_QUOTA, BUILDS_PER_MINUTE, chunkAt, LIGHTHOUSE_BUILD_QUOTA, MAX_NOTE_BODY, MAX_NOTE_TITLE, MAX_PROP_LABEL, MAX_SIGN_TEXT, PREFABS, RITUAL_PREFABS,
} from '../types/world';
import { canNudge, isValidPose } from '../state/overlays';
import { derivePlacedPropsFromArtifacts } from '../state/artifactProps';
import { isBuildable } from '../world/layout';
import { generateAllSeedArtifacts } from '../world/worldSeeds';
import { effectivePortals, freeSlot, newAnchor } from './portals';
import { t } from '../i18n';

const BUILD_REACH_M = 24;
const REMOVE_RADIUS_M = 1.6;
const NOTES_RULE = { limit: 4, windowMs: 60_000 };
const BUILD_RULE = { limit: BUILDS_PER_MINUTE, windowMs: 60_000 };
/** 公告板与图书馆位于中心区块，其内容固定存放在 0_0 的 Y.Doc */
export const TOWN_CHUNK: ChunkKey = '0_0';

export type PlaceVerdict = 'ok' | 'far' | 'blocked' | 'overlap' | 'narrow' | 'full' | 'full_author' | 'full_chunk' | 'write_failed' | 'quota' | 'locked' | 'center';
const VERDICT_TEXT: Record<Exclude<PlaceVerdict, 'ok'>, string> = {
  far: t('太远了，走近一点再放'),
  blocked: t('这里是道路、广场或建筑，换块草地吧'),
  overlap: t('这里已经有东西了'),
  narrow: t('与其他物体间缝隙过窄，至少需留出通行通道'),
  full: t('这个区块已经摆满了'),
  full_author: t('这个区块你已经摆了 {0} 件，先拆一件', MAX_ARTIFACTS_PER_AUTHOR),
  full_chunk: t('这个区块已经摆满了'),
  write_failed: t('写入失败，操作未生效'),
  quota: t('你在这个区块的配额用完了。灯塔节点可摆放 {0} 个', LIGHTHOUSE_BUILD_QUOTA),
  locked: t('这是灯塔节点的专属建筑，多为邻居提供算力或备份即可解锁'),
  center: t('传送门要建在广场以外的区块，它会自动连回广场'),
};

const SIGN_RULE = { limit: 10, windowMs: 60_000 };
const NUDGE_RULE = { limit: 20, windowMs: 60_000 };
const PUSH_M = 0.8;
const PUSH_TURN = 0.45;

const newId = () => crypto.randomUUID();

export interface BuilderPrivileges {
  isLighthouse: () => boolean;
  /** 这里是否已经搭了方块 */
  isBuiltOver?: (x: number, z: number, radius: number) => boolean;
}

/** 对共享世界的所有写操作：建造、拆除、公告与日志 */
export const createBuilder = (world: YjsWorld, peerId: PeerId, privileges: BuilderPrivileges) => {
  const limiter = createRateLimiter();

  // Artifacts are the single durable build track; quota counts artifacts only.
  const usedQuota = (chunk: ChunkKey) =>
    world.view(chunk).artifacts.filter((a) => a.creatorPeerId === peerId && a.propKind && !a.dismantled).length;
  const quota = () => (privileges.isLighthouse() ? LIGHTHOUSE_BUILD_QUOTA : BUILD_QUOTA);
  const isUnlocked = (prefab: PrefabId) => !PREFABS[prefab].isExclusive || privileges.isLighthouse();

  const check = (actor: ActorRuntime, prefab: PrefabId, x: number, z: number): PlaceVerdict => {
    const { radius } = PREFABS[prefab];
    if (!isUnlocked(prefab)) return 'locked';
    if (prefab === 'portal_gate' && chunkAt({ x, z }) === TOWN_CHUNK) return 'center';
    if (Math.hypot(x - actor.pos.x, z - actor.pos.z) > BUILD_REACH_M) return 'far';
    if (!isBuildable(x, z, radius)) return 'blocked';
    const props = derivePlacedPropsFromArtifacts(world.view(chunkAt({ x, z })).artifacts);
    if (usedQuota(chunkAt({ x, z })) >= quota()) return 'quota';
    const isOnGate = effectivePortals(world.portals()).some((a) => Math.hypot(a.targetPos.x - x, a.targetPos.z - z) < PREFABS.portal_gate.radius + radius);
    const isOverlapping = isOnGate || privileges.isBuiltOver?.(x, z, radius) || props.some((p) => Math.hypot(p.pos.x - x, p.pos.z - z) < (PREFABS[p.prefabId].radius + radius) * 0.8);
    if (isOverlapping) return 'overlap';
    const chunkKey = chunkAt({ x, z });
    const viewArts = world.view(chunkKey).artifacts ?? [];
    const liveInChunk = viewArts.filter((a) => !a.dismantled && resolveArtifactPhysics(a).durability > 0);
    if (liveInChunk.length >= COLLECTION_LIMITS.artifacts.maxTotal) return 'full_chunk';
    if (liveInChunk.filter((a) => a.creatorPeerId === peerId).length >= MAX_ARTIFACTS_PER_AUTHOR) return 'full_author';
    const chunkArts = [...new Map([
      ...generateAllSeedArtifacts(chunkKey, new Set(viewArts.map((a) => a.artifactId))),
      ...viewArts,
    ].map((a) => [a.artifactId, a] as const)).values()];
    if (chunkArts.length) {
      const existing = chunkArts
        .filter((a) => isArtifactSolid(a, Date.now()))
        .map((a) => ({ id: a.artifactId, x: a.pos!.x, z: a.pos!.z, collider: resolveArtifactCollider(a), destructible: true }))
        .filter((o) => o.collider.solid);
      const allowFlush = prefab === 'cube_block';
      const clearance = validatePlacementClearance(
        { id: '__pending__', x, z, collider: { solid: true, shape: 'circle', radius, height: 1.5 }, destructible: true },
        existing,
        { allowFlush },
      );
      if (!clearance.ok) return 'narrow';
    }
    return 'ok';
  };

  const log = (chunk: ChunkKey, text: string) =>
    world.addLog(chunk, { id: newId(), text: text.slice(0, 120), authorPeerId: peerId, createdAt: Date.now() });

  const place = (actor: ActorRuntime, spec: Pick<PlacedProp, 'prefabId' | 'colorHex' | 'label' | 'rotY' | 'isLocked'>, x: number, z: number, id = newId()) => {
    const verdict = check(actor, spec.prefabId, x, z);
    if (verdict !== 'ok') return VERDICT_TEXT[verdict];
    if (!limiter.allow('build', BUILD_RULE)) return t('每分钟最多摆放 {0} 个，稍等一下', BUILDS_PER_MINUTE);
    const label = spec.label?.trim().slice(0, MAX_PROP_LABEL);
    // Every prefab (including RITUAL_PREFABS and portal_gate) is written as a SemanticArtifact.
    const isBlueprint = RITUAL_PREFABS.includes(spec.prefabId);
    const chunk = chunkAt({ x, z });
    const now = Date.now();
    const prefabName = (label || PREFABS[spec.prefabId].name).slice(0, 32);
    const colorHex = /^#[0-9a-f]{6}$/i.test(spec.colorHex) ? spec.colorHex : PREFABS[spec.prefabId].defaultColor;
    const artifact: SemanticArtifact = {
      artifactId: `prop_${id}`.slice(0, 64),
      name: prefabName,
      parentKind: 'chunk_ground',
      parentId: chunk,
      pos: { x, y: 0, z },
      originPos: { x, y: 0, z },
      movedBy: actor.id,
      creatorPeerId: peerId,
      holderPeerId: peerId,
      stateText: (label || PREFABS[spec.prefabId].name).slice(0, 120),
      accessRule: spec.isLocked ? 'holder_only' : 'public',
      portable: false,
      createdAt: now,
      lastMutatedAt: now,
      lastWitnessedAt: now,
      recentWitnesses: [],
      historyTail: [],
      propKind: spec.prefabId,
      colorHex,
      traits: resolveArtifactTraits({ propKind: spec.prefabId }),
      rot: spec.rotY,
    };
    const isPlaced = world.putArtifact(homeChunkOf(artifact), artifact);
    if (!isPlaced) {
      const reason = world.artifactWriteError();
      if (reason === 'full_author') return 'full_author';
      if (reason === 'full_chunk') return 'full_chunk';
      return t('区块尚未载入，请稍后再试');
    }
    if (isLandmarkKindEligible(spec.prefabId)) {
      const lmId = `prop_${id}`.slice(0, 64);
      const nowAt = Date.now();
      world.putLandmark?.(chunkAt({ x, z }), {
        entryKind: 'base',
        id: lmId,
        landmarkId: lmId,
        kind: spec.prefabId,
        chunk: chunkAt({ x, z }),
        pos: { x, y: 0, z },
        ownerId: peerId,
        source: 'built',
        initialName: (label || PREFABS[spec.prefabId].name).slice(0, 32),
        namedBy: actor.id,
        namedAt: nowAt,
        createdAt: nowAt,
      });
    }
    log(chunkAt({ x, z }), `${actor.name} ${isBlueprint ? t('画下了蓝图：') : t('摆放了')}${PREFABS[spec.prefabId].name}`);
    return null;
  };

  /** 传送门需要先在广场找到空门位，成功后才摆放本端 */
  const anchorPortal = async (actor: ActorRuntime, spec: Parameters<typeof place>[1], x: number, z: number): Promise<string | null> => {
    const verdict = check(actor, 'portal_gate', x, z);
    if (verdict !== 'ok') return VERDICT_TEXT[verdict];
    const anchors = await world.portalsIn(TOWN_CHUNK);
    const { radius } = PREFABS.portal_gate;
    const isFree = (p: Vec3) => derivePlacedPropsFromArtifacts(world.view(TOWN_CHUNK).artifacts)
      .every((q) => Math.hypot(q.pos.x - p.x, q.pos.z - p.z) > radius + PREFABS[q.prefabId].radius);
    const slot = freeSlot(anchors, isFree);
    if (!slot) return t('广场上的传送门位已满');
    const propId = newId();
    const draft = newAnchor(peerId, newId(), spec.label?.trim().slice(0, MAX_PROP_LABEL) ?? '', { x, y: 0, z }, slot, propId);
    if (!effectivePortals([...anchors, draft]).some((a) => a.id === draft.id)) return t('每人最多建两座传送门');
    const problem = place(actor, { ...spec, prefabId: 'portal_gate' }, x, z, propId);
    if (problem) return problem;
    await world.addPortal(draft);
    return null;
  };

  const portalAt = (prop: PlacedProp): PortalAnchor | undefined =>
    world.portals().find((a) => a.creatorPeerId === peerId && Math.hypot(a.sourcePos.x - prop.pos.x, a.sourcePos.z - prop.pos.z) < 0.1);

  /** 挪动小摆件：任何人都可以，但离不开原位附近 */
  const nudge = (actor: ActorRuntime, id: string, pos: { x: number; z: number }, rotY: number): boolean => {
    const prop = world.allProps().find((p) => p.id === id);
    const pose = { id, pos: { x: pos.x, y: 0, z: pos.z }, rotY, actorId: actor.id, moverPeerId: peerId, createdAt: Date.now() };
    if (!prop || !isValidPose(prop, pose) || !limiter.allow(`nudge:${actor.id}`, NUDGE_RULE)) return false;
    // New writes always land on the SemanticArtifact.
    const artifact = world.allArtifacts().find((a) => a.artifactId === `prop_${id}` || a.artifactId === id);
    if (artifact) {
      if (artifact.creatorPeerId !== peerId && artifact.holderPeerId !== peerId && artifact.accessRule !== 'public') return false;
      return world.putArtifact(homeChunkOf(artifact), {
        ...artifact,
        pos: { x: pos.x, y: 0, z: pos.z },
        originPos: artifact.originPos ?? (artifact.pos ? { ...artifact.pos, y: 0 } : { x: pos.x, y: 0, z: pos.z }),
        movedBy: actor.id,
        rot: rotY,
        lastMutatedAt: Date.now(),
      });
    }
    return false;
  };
  const pushNear = (actor: ActorRuntime, x: number, z: number): string | null => {
    const nearest = world.view(chunkAt({ x, z })).props
      .map((prop) => ({ prop, dist: Math.hypot(prop.pos.x - x, prop.pos.z - z) }))
      .filter(({ prop, dist }) => dist < REMOVE_RADIUS_M && canNudge(prop))
      .sort((a, b) => a.dist - b.dist)[0]?.prop;
    if (!nearest) return t('这里没有推得动的长椅或路灯');
    const [dx, dz] = [nearest.pos.x - actor.pos.x, nearest.pos.z - actor.pos.z];
    const reach = Math.hypot(dx, dz);
    if (reach > BUILD_REACH_M) return VERDICT_TEXT.far;
    const scale = PUSH_M / Math.max(0.01, reach);
    const isMoved = nudge(actor, nearest.id, { x: nearest.pos.x + dx * scale, z: nearest.pos.z + dz * scale }, nearest.rotY + PUSH_TURN);
    return isMoved ? null : t('推不动了，换个方向试试');
  };

  /** 改写自己立的告示牌；沿用同一条记录，不新增数据 */
  const writeSign = (id: string, rawText: string): string | null => {
    const artifact = world.allArtifacts().find((a) => (a.artifactId === `prop_${id}` || a.artifactId === id) && a.propKind === 'signpost' && !a.dismantled);
    if (!artifact || (artifact.creatorPeerId !== peerId && artifact.holderPeerId !== peerId)) return t('只能改写自己立的告示牌');
    if (!limiter.allow('sign', SIGN_RULE)) return t('改得太快了，歇一会儿再写');
    const text = rawText.trim().slice(0, MAX_SIGN_TEXT);
    return world.putArtifact(homeChunkOf(artifact), {
      ...artifact,
      ...(text ? { stateText: text } : {}),
      lastMutatedAt: Date.now(),
    }) ? null : t('区块尚未载入，请稍后再试');
  };

  const removeNear = (x: number, z: number): string | null => {
    const nearest = world.view(chunkAt({ x, z })).props
      .map((prop) => ({ prop, dist: Math.hypot(prop.pos.x - x, prop.pos.z - z) }))
      .filter(({ dist }) => dist < REMOVE_RADIUS_M)
      .sort((a, b) => a.dist - b.dist)[0];
    if (!nearest) return t('这里没有可以拆除的摆件');
    if (nearest.prop.creatorPeerId !== peerId) return t('只能拆除自己摆放的东西');
    const anchor = nearest.prop.prefabId === 'portal_gate' ? portalAt(nearest.prop) : undefined;
    const artifact = world.allArtifacts().find((a) => a.artifactId === `prop_${nearest.prop.id}` && a.propKind === nearest.prop.prefabId);
    if (artifact) {
      const removed = world.putArtifact(homeChunkOf(artifact), {
        ...artifact,
        dismantled: true,
        lastMutatedAt: Date.now(),
        physics: { ...resolveArtifactPhysics(artifact), durability: 0 },
      });
      if (!removed) return t('区块尚未载入，请稍后再试');
    } else {
      return t('这里没有可以拆除的摆件');
    }
    if (anchor) world.removePortal(anchor).catch((err: unknown) => console.warn('[portal] 移除锚点失败', err));
    return null;
  };

  return {
    check,
    usedQuota,
    quota,
    isUnlocked,
    place,
    nudge,
    writeSign,
    /** 处理一次建造模式下的点击 */
    click: (actor: ActorRuntime, x: number, z: number, rotY: number) => {
      const { buildPrefab, buildColor, buildLabel, buildLocked } = useTownStore.getState();
      const notify = (problem: string | null) => void (problem && showToast(problem));
      if (buildPrefab === 'voxel') return undefined; // 方块由 mason 处理
      if (buildPrefab === 'remove') return notify(removeNear(x, z));
      if (buildPrefab === 'nudge') return notify(pushNear(actor, x, z));
      const spec = { prefabId: buildPrefab, colorHex: buildColor, label: buildLabel, rotY, ...(buildLocked && { isLocked: true }) };
      if (buildPrefab !== 'portal_gate') return notify(place(actor, spec, x, z));
      anchorPortal(actor, spec, x, z).then(notify, (err: unknown) => {
        console.warn('[portal] 建造失败', err);
        showToast(t('传送门没有建成，请再试一次'));
      });
    },
    post: (
      actor: ActorRuntime,
      collection: 'notes' | 'knowledge',
      draft: Pick<BulletinNote, 'title' | 'body' | 'tags' | 'isPoeticReplyTo'>,
    ): string | null => {
      const title = draft.title.trim().slice(0, MAX_NOTE_TITLE);
      if (!title) return t('请写一个标题');
      if (!limiter.allow(`note:${actor.id}`, NOTES_RULE)) return t('贴得太快了，过一会儿再来');
      const isWritten = world.addNote(TOWN_CHUNK, collection, {
        id: newId(), title, body: draft.body.trim().slice(0, MAX_NOTE_BODY), authorPeerId: peerId, authorName: actor.name,
        authorKind: actor.kind, createdAt: Date.now(), tags: draft.tags, ...(draft.isPoeticReplyTo && { isPoeticReplyTo: draft.isPoeticReplyTo }),
      });
      if (!isWritten) return t('你离中心广场太远，公告板尚未载入');
      if (collection === 'notes') log(TOWN_CHUNK, t('{0} 贴出《{1}》', actor.name, title));
      return null;
    },
    removeNote: (collection: 'notes' | 'knowledge', note: BulletinNote) => {
      if (note.authorPeerId === peerId) world.removeNote(TOWN_CHUNK, collection, note.id);
    },
  };
};

export type Builder = ReturnType<typeof createBuilder>;
