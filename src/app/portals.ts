import type { PeerId, PortalAnchor, SemanticArtifact, Vec3 } from '../types/protocol';
import { chunkAt, PREFABS } from '../types/world';

/** 中心广场北侧草坪的固定门位：位置确定，所有客户端看到同一排传送门 */
export const GATE_SLOTS: readonly Vec3[] = Array.from({ length: 6 }, (_, i) => ({ x: 11 + i * 3.2, y: 0, z: 10 }));
const MAX_PER_AUTHOR = 2;
const ARRIVAL_OFFSET_M = 2.6;
const GATE_REACH_M = 3.2;

const isSame = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.z - b.z) < 0.1;
const slotOf = (pos: Vec3) => GATE_SLOTS.findIndex((s) => isSame(s, pos));

/** 广场端必须落在固定门位上，否则不能作为传送依据 */
export const isTownAnchor = (a: PortalAnchor): boolean => a.targetChunk === '0_0' && slotOf(a.targetPos) >= 0;

/** 确定性取舍：同一门位以最早者为准，单人最多两座；规则对所有人一致 */
export const effectivePortals = (anchors: readonly PortalAnchor[]): PortalAnchor[] => {
  const taken = new Set<number>();
  const perAuthor = new Map<PeerId, number>();
  return [...anchors]
    .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1))
    .filter((a) => {
      const slot = slotOf(a.targetPos);
      const count = perAuthor.get(a.creatorPeerId) ?? 0;
      if (!isTownAnchor(a) || taken.has(slot) || count >= MAX_PER_AUTHOR) return false;
      taken.add(slot);
      perAuthor.set(a.creatorPeerId, count + 1);
      return true;
    });
};

export const freeSlot = (anchors: readonly PortalAnchor[], isFree: (pos: Vec3) => boolean): Vec3 | null =>
  GATE_SLOTS.find((s) => !effectivePortals(anchors).some((a) => isSame(a.targetPos, s)) && isFree(s)) ?? null;

export interface GateEnd {
  anchor: PortalAnchor;
  from: Vec3;
  to: Vec3;
}

export const gateNear = (anchors: readonly PortalAnchor[], pos: Pick<Vec3, 'x' | 'z'>): GateEnd | null => {
  const isNear = (p: Vec3) => Math.hypot(p.x - pos.x, p.z - pos.z) < GATE_REACH_M;
  for (const anchor of anchors) {
    if (anchor.activationState !== 'active') continue; // 未经共鸣点亮的蓝图不能通行
    if (isNear(anchor.sourcePos)) return { anchor, from: anchor.sourcePos, to: anchor.targetPos };
    if (isNear(anchor.targetPos)) return { anchor, from: anchor.targetPos, to: anchor.sourcePos };
  }
  return null;
};

export const arrivalOf = (gate: Vec3): Vec3 => ({ x: gate.x, y: 0, z: gate.z + ARRIVAL_OFFSET_M });

/** Resolve the plaza anchor owned by a player-built gate artifact (shared by every removal path). */
export const portalForArtifact = (
  artifact: Pick<SemanticArtifact, 'artifactId' | 'creatorPeerId' | 'pos' | 'propKind'>,
  anchors: readonly PortalAnchor[],
): PortalAnchor | undefined => {
  if (artifact.propKind !== 'portal_gate') return undefined;
  const propId = artifact.artifactId.startsWith('prop_') ? artifact.artifactId.slice(5) : artifact.artifactId;
  return anchors.find((anchor) => {
    if (anchor.propId && (anchor.propId === propId || `prop_${anchor.propId}` === artifact.artifactId)) return true;
    return anchor.creatorPeerId === artifact.creatorPeerId && !!artifact.pos &&
      Math.hypot(anchor.sourcePos.x - artifact.pos.x, anchor.sourcePos.z - artifact.pos.z) < 0.1;
  });
};

export const newAnchor = (creatorPeerId: PeerId, id: string, label: string, sourcePos: Vec3, targetPos: Vec3, propId: string): PortalAnchor => ({
  id, propId, activationState: 'blueprint', label: label || PREFABS.portal_gate.name, sourceChunk: chunkAt(sourcePos), sourcePos, targetChunk: '0_0', targetPos, creatorPeerId, createdAt: Date.now(),
});
