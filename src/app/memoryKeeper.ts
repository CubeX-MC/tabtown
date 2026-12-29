import { kvGet, kvSet } from '../crypto/idb';
import { computeSelfRestoreTimestamp } from '../../packages/core/src/protocol/v2_1';
import { witnessIdOf } from '../net/validator';
import type { ActorRuntime } from '../state/actors';
import { canWitness, stageOf, WITNESS_INTERVAL_MS } from '../state/decay';
import { pushRestoration } from '../state/fx';
import { patchTown, showToast, useTownStore } from '../state/useTownStore';
import type { YjsWorld } from '../state/yjsWorld';
import type { BulletinNote, LinkPayload, PeerId, PlacedProp } from '../types/protocol';
import { chunkAt } from '../types/world';
import { LANDMARKS } from '../world/layout';
import { TOWN_CHUNK } from './builder';
import { t } from '../i18n';

const GUARD_KEY = 'memory-guard-count';
export const REMEMBER_REACH_M = 3.5;
/** 在濒危物体旁停驻多久即自动铭记 */
const DWELL_MS = 2_500;

export interface KeeperDeps {
  world: YjsWorld;
  peerId: PeerId;
  self: ActorRuntime;
  broadcast: (payload: LinkPayload) => void;
  /** 自己亲手照看了一件东西 */
  onKept?: () => void;
}

/** 铭记与修缮：只在玩家或智能体主动触发时写入一条时间戳，且同一目标 10 分钟内不重复写。 */
export const createMemoryKeeper = ({ world, peerId, self, broadcast, onKept }: KeeperDeps) => {
  let dwell: { id: string; since: number; x: number; z: number } | null = null;
  let guarded = 0;
  kvGet<number>(GUARD_KEY).then((stored) => {
    guarded += Number(stored) || 0;
    patchTown({ guardCount: guarded });
  }, (err: unknown) => console.warn('[memory] 守护计数读取失败', err));

  const countGuard = () => {
    guarded += 1;
    onKept?.();
    patchTown({ guardCount: guarded });
    kvSet(GUARD_KEY, guarded).catch((err: unknown) => console.warn('[memory] 守护计数保存失败', err));
  };

  const isRestorable = (prop: PlacedProp) => prop.activationState !== 'blueprint' && stageOf(prop) !== 'fresh';
  const decayingNear = (pos: { x: number; z: number }, reach = REMEMBER_REACH_M): PlacedProp | null =>
    useTownStore.getState().props
      .filter(isRestorable)
      .map((prop) => ({ prop, dist: Math.hypot(prop.pos.x - pos.x, prop.pos.z - pos.z) }))
      .filter(({ dist }) => dist <= reach)
      .sort((a, b) => a.dist - b.dist)[0]?.prop ?? null;

  /**
   * 这次要写下的铭记时间；写了也不让物件新多少就返回 null。
   * 自己的东西最多维持在风化下限，没有这道判断，站在旁边会一直写入和广播。
   */
  const witnessTime = (prevTs: number, isOwn: boolean): number | null => {
    const nextTs = computeSelfRestoreTimestamp(prevTs, Date.now(), isOwn);
    return isOwn && nextTs - prevTs < WITNESS_INTERVAL_MS ? null : nextTs;
  };

  const restoreProp = (actor: ActorRuntime, id: string): PlacedProp | null => {
    const prop = useTownStore.getState().props.find((p) => p.id === id);
    if (!prop || !isRestorable(prop) || !canWitness(prop)) return null;
    if (Math.hypot(prop.pos.x - actor.pos.x, prop.pos.z - actor.pos.z) > REMEMBER_REACH_M + 1) return null;
    const chunk = chunkAt(prop.pos);
    const isCreator = prop.creatorPeerId === peerId;
    const prevWitnessTs = Math.max(prop.createdAt, prop.lastWitnessedAt ?? 0);
    // v2.1 禁止自铭记永生：创建者自己最多将状态维持在 48 小时风化期下限，无法独自重置为鲜活态（0h）
    const createdAt = witnessTime(prevWitnessTs, isCreator);
    if (createdAt === null) return null;
    const isWritten = world.witness(chunk, { id: witnessIdOf(id, peerId), targetId: id, targetKind: 'prop', witnessPeerId: peerId, createdAt });
    if (!isWritten) return null;
    broadcast({ type: 'restore_memory', targetKind: 'prop', targetId: id, chunk });
    pushRestoration(id, prop.pos.x, prop.pos.z);
    if (actor === self) countGuard();
    return prop;
  };

  return {
    decayingNear,
    restoreProp,
    restoreNote: (note: BulletinNote): boolean => {
      if (stageOf(note) === 'fresh' || !canWitness(note)) return false;
      const { id } = note;
      const createdAt = witnessTime(Math.max(note.createdAt, note.lastWitnessedAt ?? 0), note.authorPeerId === peerId);
      if (createdAt === null) return false;
      if (!world.witness(TOWN_CHUNK, { id: witnessIdOf(id, peerId), targetId: id, targetKind: 'note', witnessPeerId: peerId, createdAt })) return false;
      broadcast({ type: 'restore_memory', targetKind: 'note', targetId: id, chunk: TOWN_CHUNK });
      pushRestoration(id, LANDMARKS.board.x, LANDMARKS.board.z);
      countGuard();
      return true;
    },
    /** 他人的铭记：数据由 CRDT 同步，这里只播放动画 */
    onRemote: (payload: Extract<LinkPayload, { type: 'restore_memory' }>) => {
      const prop = payload.targetKind === 'prop' ? useTownStore.getState().props.find((p) => p.id === payload.targetId) : undefined;
      const spot = prop?.pos ?? (payload.targetKind === 'note' ? LANDMARKS.board : null);
      if (spot) pushRestoration(payload.targetId, spot.x, spot.z);
    },
    /** 停驻检测：站定 2.5 秒自动铭记；已被遗忘的残印需要主动按键 */
    tick: (now: number) => {
      const prop = decayingNear(self.pos);
      const isStill = !!dwell && Math.hypot(self.pos.x - dwell.x, self.pos.z - dwell.z) < 0.05;
      if (!prop || stageOf(prop) === 'forgotten') {
        dwell = null;
        return;
      }
      if (!dwell || dwell.id !== prop.id || !isStill) {
        dwell = { id: prop.id, since: now, x: self.pos.x, z: self.pos.z };
        return;
      }
      if (now - dwell.since < DWELL_MS) return;
      dwell = null;
      if (restoreProp(self, prop.id)) showToast(t('你停下来看了一会儿，它重新鲜活了起来'));
    },
  };
};

export type MemoryKeeper = ReturnType<typeof createMemoryKeeper>;
