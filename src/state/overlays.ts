import { SELF_RESTORE_FLOOR_AGE_MS } from '../../packages/core/src/protocol/v2_1';
import type { ActivationRecord, BulletinNote, PeerId, PlacedProp, PortalAnchor, PoseRecord, WitnessRecord } from '../types/protocol';
import { chunkAt, MAX_NUDGE_M, MOVABLE_PREFABS, PREFABS, RESONATORS, RITUAL_PREFABS } from '../types/world';
import { isBuildable } from '../world/layout';

/**
 * 摆件、留言都由作者签名，别人改不了。铭记、竣工、挪动因此各存为一条独立的签名记录，
 * 读取时合并到实体上；合并是纯函数，所有客户端对同一份数据得出相同结果。
 */

interface Tally {
  lastAt: number;
  count: number;
}

/** authors 给出目标的作者：改过代码的客户端给自己的东西写“刚刚铭记”，读取时同样压到风化下限 */
export const tallyWitnesses = (
  records: readonly WitnessRecord[],
  kind: WitnessRecord['targetKind'],
  authors: ReadonlyMap<string, PeerId> = new Map(),
  now = Date.now(),
): Map<string, Tally> => {
  const tallies = new Map<string, Tally>();
  for (const { targetId, targetKind, createdAt, witnessPeerId } of records) {
    if (targetKind !== kind) continue;
    const prev = tallies.get(targetId);
    const at = authors.get(targetId) === witnessPeerId ? Math.min(createdAt, now - SELF_RESTORE_FLOOR_AGE_MS) : createdAt;
    tallies.set(targetId, { lastAt: Math.max(prev?.lastAt ?? 0, at), count: (prev?.count ?? 0) + 1 });
  }
  return tallies;
};

export const requiredOf = (prop: PlacedProp): number => Math.max(RESONATORS, Math.min(12, prop.requiredResonators ?? RESONATORS));

export const canNudge = (prop: PlacedProp): boolean => MOVABLE_PREFABS.includes(prop.prefabId) && !prop.isLocked;

/** 只能在原位附近挪动，且不能推到路上或邻近区块 */
export const isValidPose = (prop: PlacedProp, pose: Pick<PoseRecord, 'pos'>): boolean => {
  const origin = prop.originPos ?? prop.pos;
  return (
    canNudge(prop) && Math.hypot(pose.pos.x - origin.x, pose.pos.z - origin.z) <= MAX_NUDGE_M &&
    chunkAt(pose.pos) === chunkAt(origin) && isBuildable(pose.pos.x, pose.pos.z, PREFABS[prop.prefabId].radius)
  );
};

export interface Overlays {
  witness: readonly WitnessRecord[];
  activations: readonly ActivationRecord[];
  poses: readonly PoseRecord[];
}

export const composeProps = (props: readonly PlacedProp[], { witness, activations, poses }: Overlays): PlacedProp[] => {
  const tallies = tallyWitnesses(witness, 'prop', new Map(props.map((p) => [p.id, p.creatorPeerId])));
  const activated = new Map(activations.map((a) => [a.id, a]));
  const moved = new Map(poses.map((p) => [p.id, p]));
  return props.map((raw) => {
    const prop: PlacedProp = { ...raw, originPos: undefined, movedBy: undefined };
    const tally = tallies.get(prop.id);
    const activation = activated.get(prop.id);
    // 作者自称已激活不算数，必须有竣工记录
    const isRitual = RITUAL_PREFABS.includes(prop.prefabId);
    const isActive = !isRitual || (!!activation && activation.resonators.length >= requiredOf(prop));
    const pose = moved.get(prop.id);
    const isMoved = !!pose && isValidPose(prop, pose);
    return {
      ...prop,
      lastWitnessedAt: Math.max(prop.createdAt, tally?.lastAt ?? 0, activation?.createdAt ?? 0),
      witnessCount: tally?.count ?? 0,
      activationState: isActive ? 'active' : 'blueprint',
      ...(isMoved && { pos: { ...pose.pos, y: 0 }, rotY: pose.rotY, originPos: prop.pos, movedBy: pose.actorId }),
    };
  });
};

export const composePortals = (portals: readonly PortalAnchor[], activations: readonly ActivationRecord[]): PortalAnchor[] => {
  const activated = new Set(activations.map((a) => a.id));
  return portals.map((a) => ({ ...a, activationState: a.propId && activated.has(a.propId) ? 'active' : 'blueprint' }));
};

export const composeNotes = (notes: readonly BulletinNote[], witness: readonly WitnessRecord[]): BulletinNote[] => {
  const tallies = tallyWitnesses(witness, 'note', new Map(notes.map((n) => [n.id, n.authorPeerId])));
  return notes.map((n) => ({ ...n, lastWitnessedAt: Math.max(n.createdAt, tallies.get(n.id)?.lastAt ?? 0) }));
};
