import {
  terrainSlopeTanAt,
  terrainSurfaceAt,
} from '../../packages/core/src/protocol/salience';
import {
  evaluateHaulPhysics,
  resolveArtifactPhysics,
  type HaulSurface,
} from '../../packages/core/src/protocol/physics';
import type { ActorVitals } from '../../packages/core/src/protocol/vitals';
import type { PeerId, SemanticArtifact } from '../types/protocol';
import { heightAt } from '../world/relief';

export interface HaulSession {
  artifactId: string;
  leaderId: PeerId;
  helperIds: PeerId[];
  x: number;
  z: number;
  rot: number;
  strain01: number;
  speedMultiplier: number;
  canMove: boolean;
  totalForce: number;
  loadRatio: number;
  massKg: number;
  hungerDrainPerMin: number;
  engagedHelperIds?: PeerId[];
}

export const surfaceAt = (x: number, z: number): HaulSurface => terrainSurfaceAt(x, z);

export const slopeTanAt = (x: number, z: number, nx: number, nz: number): number =>
  terrainSlopeTanAt(x, z, nx, nz, heightAt);

export const evaluateSession = (
  artifact: SemanticArtifact,
  session: HaulSession,
  participants: Array<{ peerId: PeerId; vitals: ActorVitals; posture?: string; x: number; z: number }>,
  nextX: number,
  nextZ: number,
): HaulSession => {
  const physics = resolveArtifactPhysics(artifact);
  const reach = physics.footprintRadiusM + 3.5;
  const engaged = new Set(session.engagedHelperIds ?? []);
  const helperIds = session.helperIds.filter((id) => {
    if (id === session.leaderId) return false;
    const helper = participants.find((p) => p.peerId === id);
    // 协助的人可能还在赶来：进过范围之后再走开，或倒下，才卸下
    if (!helper) return true;
    if (helper.vitals.state === 'downed') return false;
    const near = Math.hypot(helper.x - session.x, helper.z - session.z) <= reach;
    if (near) engaged.add(id);
    return near || !engaged.has(id);
  });
  const helpers = participants.filter((p) => helperIds.includes(p.peerId) && p.vitals.state !== 'downed' && Math.hypot(p.x - session.x, p.z - session.z) <= reach);
  const leader = participants.find((p) => p.peerId === session.leaderId);
  const crew = [
    ...(leader && leader.vitals.state !== 'downed' ? [leader] : []),
    ...helpers,
  ];
  const physicsResult = evaluateHaulPhysics({
    massKg: physics.massKg,
    participants: crew.map((p) => ({ vitals: p.vitals, posture: p.posture })),
    surface: surfaceAt(session.x, session.z),
    slopeTan: slopeTanAt(session.x, session.z, nextX, nextZ),
  });
  return {
    ...session,
    helperIds,
    engagedHelperIds: helperIds.filter((id) => engaged.has(id)),
    strain01: physicsResult.strain01,
    speedMultiplier: physicsResult.speedMultiplier,
    canMove: physicsResult.canMove,
    totalForce: physicsResult.totalForce,
    loadRatio: physicsResult.loadRatio,
    massKg: physics.massKg,
    hungerDrainPerMin: physicsResult.hungerDrainPerMin,
    ...(physicsResult.canMove ? { x: nextX, z: nextZ } : {}),
  };
};
