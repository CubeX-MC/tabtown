import { createRateLimiter } from '../net/validator';
import type { ActorRuntime } from '../state/actors';
import { showToast, useTownStore } from '../state/useTownStore';
import type { YjsWorld } from '../state/yjsWorld';
import type { BulletinNote, ChunkKey, PeerId, PlacedProp, PortalAnchor, PrefabId, Vec3 } from '../types/protocol';
import {
  BUILD_QUOTA, BUILDS_PER_MINUTE, chunkAt, LIGHTHOUSE_BUILD_QUOTA, MAX_NOTE_BODY, MAX_NOTE_TITLE, MAX_PROP_LABEL, MAX_PROPS_PER_CHUNK, PREFABS, RESONATORS, RITUAL_PREFABS,
} from '../types/world';
import { canNudge, isValidPose } from '../state/overlays';
import {
  columnTop, encodeVoxelDelta, voxelAtWorld, MAX_VOXEL_CELLS_PER_EDIT, VOXEL_EDITS_PER_MINUTE, VOXEL_PLOT_ORIGIN,
} from '../state/voxelSync';
import { pixelBoardDeltas, type PixelBoard } from '../world/pixelBoard';
import { VOXEL_SIZE, VoxelDelta } from '../world/voxel';
import { isBuildable } from '../world/layout';
import { effectivePortals, freeSlot, newAnchor } from './portals';

const BUILD_REACH_M = 24;
const REMOVE_RADIUS_M = 1.6;
const NOTES_RULE = { limit: 4, windowMs: 60_000 };
const BUILD_RULE = { limit: BUILDS_PER_MINUTE, windowMs: 60_000 };
/** 公告板与图书馆位于中心区块，其内容固定存放在 0_0 的 Y.Doc */
export const TOWN_CHUNK: ChunkKey = '0_0';

export type PlaceVerdict = 'ok' | 'far' | 'blocked' | 'overlap' | 'full' | 'quota' | 'locked' | 'center';
const VERDICT_TEXT: Record<Exclude<PlaceVerdict, 'ok'>, string> = {
  far: '太远了，走近一点再放',
  blocked: '这里是道路、广场或建筑，换块草地吧',
  overlap: '这里已经有东西了',
  full: '这个区块已经摆满了',
  quota: `你在这个区块的配额用完了。灯塔节点可摆放 ${LIGHTHOUSE_BUILD_QUOTA} 个`,
  locked: '这是灯塔节点的专属建筑，多为邻居提供算力或备份即可解锁',
  center: '传送门要建在广场以外的区块，它会自动连回广场',
};

const NUDGE_RULE = { limit: 20, windowMs: 60_000 };
const VOXEL_RULE = { limit: VOXEL_EDITS_PER_MINUTE, windowMs: 60_000 };
/** 整幅画一次发布至多四条差分，单独限频：一分钟立六幅足够，刷墙顶不住 */
const PIXEL_RULE = { limit: 6, windowMs: 60_000 };
const PUSH_M = 0.8;
const PUSH_TURN = 0.45;

const newId = () => crypto.randomUUID();

export interface BuilderPrivileges {
  isLighthouse: () => boolean;
}

/** 对共享世界的所有写操作：建造、拆除、公告与日志 */
export const createBuilder = (world: YjsWorld, peerId: PeerId, privileges: BuilderPrivileges) => {
  const limiter = createRateLimiter();

  const usedQuota = (chunk: ChunkKey) => world.view(chunk).props.filter((p) => p.creatorPeerId === peerId).length;
  const quota = () => (privileges.isLighthouse() ? LIGHTHOUSE_BUILD_QUOTA : BUILD_QUOTA);
  const isUnlocked = (prefab: PrefabId) => !PREFABS[prefab].isExclusive || privileges.isLighthouse();

  const check = (actor: ActorRuntime, prefab: PrefabId, x: number, z: number): PlaceVerdict => {
    const { radius } = PREFABS[prefab];
    if (!isUnlocked(prefab)) return 'locked';
    if (prefab === 'portal_gate' && chunkAt({ x, z }) === TOWN_CHUNK) return 'center';
    if (Math.hypot(x - actor.pos.x, z - actor.pos.z) > BUILD_REACH_M) return 'far';
    if (!isBuildable(x, z, radius)) return 'blocked';
    const props = world.view(chunkAt({ x, z })).props;
    if (props.length >= MAX_PROPS_PER_CHUNK) return 'full';
    if (usedQuota(chunkAt({ x, z })) >= quota()) return 'quota';
    const isOnGate = effectivePortals(world.portals()).some((a) => Math.hypot(a.targetPos.x - x, a.targetPos.z - z) < PREFABS.portal_gate.radius + radius);
    const isOverlapping = isOnGate || props.some((p) => Math.hypot(p.pos.x - x, p.pos.z - z) < (PREFABS[p.prefabId].radius + radius) * 0.8);
    return isOverlapping ? 'overlap' : 'ok';
  };

  const log = (chunk: ChunkKey, text: string) =>
    world.addLog(chunk, { id: newId(), text: text.slice(0, 120), authorPeerId: peerId, createdAt: Date.now() });

  const place = (actor: ActorRuntime, spec: Pick<PlacedProp, 'prefabId' | 'colorHex' | 'label' | 'rotY' | 'isLocked'>, x: number, z: number, id = newId()) => {
    const verdict = check(actor, spec.prefabId, x, z);
    if (verdict !== 'ok') return VERDICT_TEXT[verdict];
    if (!limiter.allow('build', BUILD_RULE)) return `每分钟最多摆放 ${BUILDS_PER_MINUTE} 个，稍等一下`;
    const label = spec.label?.trim().slice(0, MAX_PROP_LABEL);
    const isBlueprint = RITUAL_PREFABS.includes(spec.prefabId);
    const isPlaced = world.placeProp({
      ...spec, label: label || undefined, id, pos: { x, y: 0, z }, creatorPeerId: peerId, createdAt: Date.now(),
      ...(isBlueprint && { activationState: 'blueprint', requiredResonators: RESONATORS }),
    });
    if (!isPlaced) return '区块尚未载入，请稍后再试';
    log(chunkAt({ x, z }), `${actor.name} ${isBlueprint ? '画下了蓝图：' : '摆放了'}${PREFABS[spec.prefabId].name}`);
    return null;
  };

  /** 传送门需要先在广场找到空门位，成功后才摆放本端 */
  const anchorPortal = async (actor: ActorRuntime, spec: Parameters<typeof place>[1], x: number, z: number): Promise<string | null> => {
    const verdict = check(actor, 'portal_gate', x, z);
    if (verdict !== 'ok') return VERDICT_TEXT[verdict];
    const anchors = await world.portalsIn(TOWN_CHUNK);
    const { radius } = PREFABS.portal_gate;
    const isFree = (p: Vec3) => world.view(TOWN_CHUNK).props.every((q) => Math.hypot(q.pos.x - p.x, q.pos.z - p.z) > radius + PREFABS[q.prefabId].radius);
    const slot = freeSlot(anchors, isFree);
    if (!slot) return '广场上的传送门位已满';
    const propId = newId();
    const draft = newAnchor(peerId, newId(), spec.label?.trim().slice(0, MAX_PROP_LABEL) ?? '', { x, y: 0, z }, slot, propId);
    if (!effectivePortals([...anchors, draft]).some((a) => a.id === draft.id)) return '每人最多建两座传送门';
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
    return !!prop && isValidPose(prop, pose) && limiter.allow(`nudge:${actor.id}`, NUDGE_RULE) && world.movePropTo(chunkAt(prop.pos), pose);
  };
  const pushNear = (actor: ActorRuntime, x: number, z: number): string | null => {
    const nearest = world.view(chunkAt({ x, z })).props
      .map((prop) => ({ prop, dist: Math.hypot(prop.pos.x - x, prop.pos.z - z) }))
      .filter(({ prop, dist }) => dist < REMOVE_RADIUS_M && canNudge(prop))
      .sort((a, b) => a.dist - b.dist)[0]?.prop;
    if (!nearest) return '这里没有推得动的长椅或路灯';
    const [dx, dz] = [nearest.pos.x - actor.pos.x, nearest.pos.z - actor.pos.z];
    const reach = Math.hypot(dx, dz);
    if (reach > BUILD_REACH_M) return VERDICT_TEXT.far;
    const scale = PUSH_M / Math.max(0.01, reach);
    const isMoved = nudge(actor, nearest.id, { x: nearest.pos.x + dx * scale, z: nearest.pos.z + dz * scale }, nearest.rotY + PUSH_TURN);
    return isMoved ? null : '推不动了，换个方向试试';
  };

  const removeNear = (x: number, z: number): string | null => {
    const nearest = world.view(chunkAt({ x, z })).props
      .map((prop) => ({ prop, dist: Math.hypot(prop.pos.x - x, prop.pos.z - z) }))
      .filter(({ dist }) => dist < REMOVE_RADIUS_M)
      .sort((a, b) => a.dist - b.dist)[0];
    if (!nearest) return '这里没有可以拆除的摆件';
    if (nearest.prop.creatorPeerId !== peerId) return '只能拆除自己摆放的东西';
    const anchor = nearest.prop.prefabId === 'portal_gate' ? portalAt(nearest.prop) : undefined;
    world.removeProp(nearest.prop);
    if (anchor) world.removePortal(anchor).catch((err: unknown) => console.warn('[portal] 移除锚点失败', err));
    return null;
  };

  /** 体素地块点击：选了材质就在该列顶上堆一格，选“拆除”就拆掉顶上一格 */
  const voxelClick = (actor: ActorRuntime, x: number, z: number): string | null => {
    const cell = voxelAtWorld(x, z);
    if (!cell) return '体素地块在广场东南的草坪里，走进围栏再搭';
    if (Math.hypot(x - actor.pos.x, z - actor.pos.z) > BUILD_REACH_M) return VERDICT_TEXT.far;
    const { buildMaterial } = useTownStore.getState();
    const top = columnTop(world.view(TOWN_CHUNK).voxels, cell.x, cell.z);
    let entry: { x: number; y: number; z: number; material: number };
    if (buildMaterial === 0) {
      if (top < 0) return '这一列已经空了';
      entry = { x: cell.x, y: top, z: cell.z, material: 0 };
    } else {
      if (top + 1 >= VOXEL_SIZE) return `这一列搭到顶了（${VOXEL_SIZE} 格）`;
      entry = { x: cell.x, y: top + 1, z: cell.z, material: buildMaterial };
    }
    if (!limiter.allow('voxel', VOXEL_RULE)) return '搭得太快了，稍等一下';
    const delta = new VoxelDelta().set(entry);
    const isWritten = world.writeVoxelEdit(TOWN_CHUNK, {
      id: newId(), delta: encodeVoxelDelta(delta), authorPeerId: peerId, createdAt: Date.now(),
    });
    return isWritten ? null : '区块尚未载入，请稍后再试';
  };

  /** 把 16×16 像素画立到体素地块远边的墙上：只发改动的格子，走同一套签名差分 */
  const publishPixelBoard = (actor: ActorRuntime, board: PixelBoard): string | null => {
    const nearX = Math.min(Math.max(actor.pos.x, VOXEL_PLOT_ORIGIN.x), VOXEL_PLOT_ORIGIN.x + VOXEL_SIZE);
    const nearZ = Math.min(Math.max(actor.pos.z, VOXEL_PLOT_ORIGIN.z), VOXEL_PLOT_ORIGIN.z + VOXEL_SIZE);
    if (Math.hypot(actor.pos.x - nearX, actor.pos.z - nearZ) > BUILD_REACH_M) return '走近广场东南草坪再立画';
    const deltas = pixelBoardDeltas(board, world.view(TOWN_CHUNK).voxels, MAX_VOXEL_CELLS_PER_EDIT);
    if (!deltas.length) return '画板和墙上现在一样，没有要改的';
    if (!limiter.allow('pixel', PIXEL_RULE)) return '立画太频繁了，稍等一下';
    const at = Date.now();
    const isWritten = deltas.every((delta, i) => world.writeVoxelEdit(TOWN_CHUNK, {
      id: newId(), delta: encodeVoxelDelta(delta), authorPeerId: peerId, createdAt: at + i,
    }));
    if (!isWritten) return '区块尚未载入，请稍后再试';
    log(TOWN_CHUNK, `${actor.name} 在草坪墙上立了一幅像素画`);
    return null;
  };

  return {
    check,
    usedQuota,
    quota,
    isUnlocked,
    place,
    nudge,
    publishPixelBoard,
    /** 处理一次建造模式下的点击 */
    click: (actor: ActorRuntime, x: number, z: number, rotY: number) => {
      const { buildPrefab, buildColor, buildLabel, buildLocked } = useTownStore.getState();
      const notify = (problem: string | null) => void (problem && showToast(problem));
      if (buildPrefab === 'voxel') return notify(voxelClick(actor, x, z));
      if (buildPrefab === 'remove') return notify(removeNear(x, z));
      if (buildPrefab === 'nudge') return notify(pushNear(actor, x, z));
      const spec = { prefabId: buildPrefab, colorHex: buildColor, label: buildLabel, rotY, ...(buildLocked && { isLocked: true }) };
      if (buildPrefab !== 'portal_gate') return notify(place(actor, spec, x, z));
      anchorPortal(actor, spec, x, z).then(notify, (err: unknown) => {
        console.warn('[portal] 建造失败', err);
        showToast('传送门没有建成，请再试一次');
      });
    },
    post: (
      actor: ActorRuntime,
      collection: 'notes' | 'knowledge',
      draft: Pick<BulletinNote, 'title' | 'body' | 'tags' | 'isPoeticReplyTo'>,
    ): string | null => {
      const title = draft.title.trim().slice(0, MAX_NOTE_TITLE);
      if (!title) return '请写一个标题';
      if (!limiter.allow(`note:${actor.id}`, NOTES_RULE)) return '贴得太快了，过一会儿再来';
      const isWritten = world.addNote(TOWN_CHUNK, collection, {
        id: newId(), title, body: draft.body.trim().slice(0, MAX_NOTE_BODY), authorPeerId: peerId, authorName: actor.name,
        authorKind: actor.kind, createdAt: Date.now(), tags: draft.tags, ...(draft.isPoeticReplyTo && { isPoeticReplyTo: draft.isPoeticReplyTo }),
      });
      if (!isWritten) return '你离中心广场太远，公告板尚未载入';
      if (collection === 'notes') log(TOWN_CHUNK, `${actor.name} 贴出《${title}》`);
      return null;
    },
    removeNote: (collection: 'notes' | 'knowledge', note: BulletinNote) => {
      if (note.authorPeerId === peerId) world.removeNote(TOWN_CHUNK, collection, note.id);
    },
  };
};

export type Builder = ReturnType<typeof createBuilder>;
