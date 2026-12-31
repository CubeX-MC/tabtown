import type { SemanticArtifact } from './v2_1.js';
import type { ChunkKey, SignedClaim, TownEventPayloadV2_1 } from './types.js';

export type ArtifactMutatePayload = Extract<TownEventPayloadV2_1, { type: 'artifact_mutate' }>;

export interface ArtifactMutateExtras {
  actionVerb?: string;
  newStateText?: string;
  activityKind?: string;
  lastActorName?: string;
  microGeo?: SemanticArtifact['microGeo'];
  attachedClaim?: SignedClaim;
}

/**
 * Build a complete `artifact_mutate` event payload from the canonical artifact
 * state so browser and Daemon cannot drift on optional world fields.
 */
export const artifactMutatePayload = (
  artifact: SemanticArtifact,
  chunk: ChunkKey,
  extra: ArtifactMutateExtras = {},
): ArtifactMutatePayload => {
  const activityKind = extra.activityKind ?? artifact.activityKind;
  return {
    type: 'artifact_mutate',
    artifactId: artifact.artifactId,
    actionVerb: extra.actionVerb ?? artifact.lastActionVerb ?? 'update',
    newStateText: extra.newStateText ?? artifact.stateText,
    chunk,
    ...(extra.lastActorName !== undefined ? { lastActorName: extra.lastActorName } : {}),
    ...(activityKind ? { activityKind } : {}),
    ...(artifact.traits?.length ? { traits: artifact.traits } : {}),
    ...(artifact.interactionRadius !== undefined ? { interactionRadius: artifact.interactionRadius } : {}),
    ...(artifact.production ? { production: artifact.production } : {}),
    ...(artifact.station ? { station: artifact.station } : {}),
    ...(extra.microGeo !== undefined ? { microGeo: extra.microGeo } : {}),
    ...(extra.attachedClaim ? { attachedClaim: extra.attachedClaim } : {}),
  };
};
