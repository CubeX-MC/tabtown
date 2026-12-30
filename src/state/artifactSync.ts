import {
  enforceArtifactCaps,
  recordWitnessReceipt,
} from '../../packages/core/src/protocol/v2_1';
import { holderOfCoreClaim, isCoreClaimAuthentic, type CoreSignedClaim } from '../../packages/core/src/index';
import { isSignedClaim } from '../net/claimShape';
import { isSemanticArtifact } from '../net/validator';
import type { ArtifactHistoryEntry, PeerId, SemanticArtifact, SignedClaim } from '../types/protocol';

/**
 * 物件原件只由创建者签名；别人无法改写，所以每个改动过它的人各存一条自己签名的状态记录，
 * 读取时按时间顺序套用门控规则合成。合成是纯函数，所有客户端结果一致。
 */
export interface ArtifactStateRecord {
  id: string; // `${artifactId}:${改动者公钥前 12 位}`
  artifactId: string;
  actorPeerId: PeerId;
  createdAt: number;
  stateText: string;
  lastActionVerb?: string;
  holderPeerId: PeerId;
  parentKind: SemanticArtifact['parentKind'];
  parentId: string;
  microGeo?: SemanticArtifact['microGeo'];
  catalogId?: string;
  arena?: string;
  activityKind?: SemanticArtifact['activityKind'];
  lastActorName?: string;
  pos?: SemanticArtifact['pos'];
  historyTail: ArtifactHistoryEntry[];
  attachedClaim?: SignedClaim;
  station?: SemanticArtifact['station'];
  relic?: SemanticArtifact['relic'];
  physics?: SemanticArtifact['physics'];
  propKind?: string;
  buildingKind?: string;
  rot?: number;
  dismantled?: boolean;
}

export type ArtifactRecord = SemanticArtifact & { id: string };

export const artifactStateId = (artifactId: string, actor: PeerId): string => `${artifactId}:${actor.slice(0, 12)}`;

export const toStateRecord = (a: SemanticArtifact, actor: PeerId, attachedClaim?: SignedClaim): ArtifactStateRecord => ({
  id: artifactStateId(a.artifactId, actor),
  artifactId: a.artifactId,
  actorPeerId: actor,
  createdAt: a.lastMutatedAt,
  stateText: a.stateText,
  ...(a.microGeo && { microGeo: a.microGeo }),
  ...(a.catalogId && { catalogId: a.catalogId }),
  ...(a.arena && { arena: a.arena }),
  ...(a.activityKind && { activityKind: a.activityKind }),
  ...(a.lastActorName && { lastActorName: a.lastActorName }),
  ...(a.lastActionVerb && { lastActionVerb: a.lastActionVerb }),
  holderPeerId: a.holderPeerId,
  parentKind: a.parentKind,
  parentId: a.parentId,
  ...(a.pos && { pos: a.pos }),
  historyTail: a.historyTail.filter((h) => h.actorPeerId === actor).slice(-5),
  ...(attachedClaim && { attachedClaim }),
  ...(a.station && { station: a.station }),
  ...(a.relic && { relic: a.relic }),
  ...(a.physics && { physics: a.physics }),
  ...(a.propKind && { propKind: a.propKind }),
  ...(a.buildingKind && { buildingKind: a.buildingKind }),
  ...(a.rot !== undefined && { rot: a.rot }),
  ...(a.dismantled && { dismantled: true }),
});

export const isArtifactStateRecord = (v: unknown): v is ArtifactStateRecord => {
  const r = v as Partial<ArtifactStateRecord> | null;
  if (!r || typeof r.artifactId !== 'string' || typeof r.actorPeerId !== 'string' || r.id !== artifactStateId(r.artifactId, r.actorPeerId)) return false;
  if (r.attachedClaim !== undefined && !isSignedClaim(r.attachedClaim)) return false;
  // 借用物件自身的形状校验检查各可变字段
  return isSemanticArtifact({
    ...r, name: '·', creatorPeerId: r.actorPeerId, accessRule: 'public', portable: false,
    lastMutatedAt: r.createdAt, lastWitnessedAt: r.createdAt, recentWitnesses: [],
  });
};

const holdsValidClaim = (base: SemanticArtifact, record: ArtifactStateRecord): boolean => {
  const claim = record.attachedClaim as CoreSignedClaim | undefined;
  return !!claim && claim.terms.issuerPeerId === base.gateIssuerPeerId && holderOfCoreClaim(claim) === record.actorPeerId &&
    (claim.terms.expiresAt === undefined || record.createdAt < claim.terms.expiresAt) && isCoreClaimAuthentic(claim);
};

const isAllowed = (
  base: SemanticArtifact,
  record: ArtifactStateRecord,
  trustedBy?: (holder: PeerId) => ReadonlySet<PeerId> | undefined,
): boolean => {
  const actor = record.actorPeerId;
  if (base.parentKind === 'actor_inventory') return actor === base.parentId;
  const isMoved = record.parentKind !== base.parentKind || record.parentId !== base.parentId;
  if (isMoved && !base.portable) return false;
  if (base.accessRule === 'public' || actor === base.holderPeerId) return true;
  if (base.accessRule === 'claim_gated') return !isMoved && holdsValidClaim(base, record);
  if (base.accessRule === 'trust_gated') return !isMoved && !!trustedBy?.(base.holderPeerId)?.has(actor);
  return false;
};

const apply = (current: SemanticArtifact, record: ArtifactStateRecord): SemanticArtifact => {
  const actor = record.actorPeerId;
  const isExternal = actor !== current.creatorPeerId;
  const history = [...current.historyTail, ...record.historyTail.filter((h) => h.actorPeerId === actor)];
  const unique = [...new Map(history.map((h) => [`${h.ts}:${h.actorPeerId}`, h])).values()].sort((a, b) => a.ts - b.ts).slice(-5);
  return {
    ...current,
    stateText: record.stateText,
    ...(record.microGeo && { microGeo: record.microGeo }),
    ...(record.catalogId && { catalogId: record.catalogId }),
    ...(record.arena && { arena: record.arena }),
    ...(record.activityKind && { activityKind: record.activityKind }),
    ...(record.lastActorName && { lastActorName: record.lastActorName }),
    ...(record.lastActionVerb && { lastActionVerb: record.lastActionVerb }),
    holderPeerId: record.holderPeerId,
    parentKind: record.parentKind,
    parentId: record.parentId,
    pos: record.pos,
    lastMutatedAt: record.createdAt,
    lastWitnessedAt: isExternal ? Math.max(current.lastWitnessedAt, record.createdAt) : current.lastWitnessedAt,
    recentWitnesses: isExternal
      ? recordWitnessReceipt(current.recentWitnesses, { witnessPeerId: actor, kind: 'restore_or_mutate', ts: record.createdAt }, record.createdAt)
      : current.recentWitnesses,
    historyTail: unique,
    ...(record.station && { station: record.station }),
    ...(record.relic && { relic: record.relic }),
    ...(record.physics && { physics: record.physics }),
    ...(record.propKind && { propKind: record.propKind }),
    ...(record.buildingKind && { buildingKind: record.buildingKind }),
    ...(record.rot !== undefined && { rot: record.rot }),
    ...(record.dismantled && { dismantled: true }),
  };
};

/** seeds 为确定性派生的建筑物件：只有被改动过的才会出现在结果里 */
export const composeArtifacts = (
  originals: readonly ArtifactRecord[],
  states: readonly ArtifactStateRecord[],
  seeds: readonly SemanticArtifact[] = [],
  trustedBy?: (holder: PeerId) => ReadonlySet<PeerId> | undefined,
): SemanticArtifact[] => {
  const byArtifact = new Map<string, ArtifactStateRecord[]>();
  for (const s of [...states].sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1))) {
    byArtifact.set(s.artifactId, [...(byArtifact.get(s.artifactId) ?? []), s]);
  }
  // 原件里的见证与历史一律不采信，从签名的状态记录重新推出
  const own = originals.map((a) => ({
    ...a, recentWitnesses: [], historyTail: a.historyTail.filter((h) => h.actorPeerId === a.creatorPeerId),
  }));
  const touched = seeds.filter((s) => byArtifact.has(s.artifactId) && !own.some((a) => a.artifactId === s.artifactId));
  const composed = [...own, ...touched].map((base) =>
    (byArtifact.get(base.artifactId) ?? []).reduce((acc, record) => (isAllowed(acc, record, trustedBy) ? apply(acc, record) : acc), base as SemanticArtifact));
  return enforceArtifactCaps(composed);
};
