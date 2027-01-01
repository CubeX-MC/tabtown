import { RESONATORS, SYSTEM_PEER } from '../../packages/core/src/protocol/world';
import { isLiveArtifact } from '../../packages/core/src/protocol/artifactView';
import type {
  ActivationRecord,
  PeerId,
  PlacedProp,
  PrefabId,
  SemanticArtifact,
  WitnessRecord,
} from '../types/protocol';
import { PREFABS, RITUAL_PREFABS } from '../types/world';
import { tallyWitnesses } from './overlays';

/**
 * P5 clean break: the only remaining `PlacedProp` view is a pure projection of live
 * SemanticArtifacts. There is no legacy Yjs `props` collection anymore; rendering and
 * collision consume `artifacts` directly, while gameplay code that still speaks
 * `PlacedProp` (decay visuals, rituals, lamps, seating) reads this derived view.
 */
export interface PlacedPropOverlays {
  witness?: readonly WitnessRecord[];
  activations?: readonly ActivationRecord[];
}

export const placedPropIdOf = (artifact: Pick<SemanticArtifact, 'artifactId'>): string =>
  artifact.artifactId.startsWith('prop_') ? artifact.artifactId.slice(5) : artifact.artifactId;

export const placeablePrefabOf = (artifact: SemanticArtifact): PrefabId | null => {
  if (!artifact.propKind) return null;
  return Object.prototype.hasOwnProperty.call(PREFABS, artifact.propKind) ? (artifact.propKind as PrefabId) : null;
};

/** Derive one prefab-backed PlacedProp row from a live artifact, or null when the artifact is not such a prop. */
export const artifactToPlacedProp = (
  artifact: SemanticArtifact,
  overlays: PlacedPropOverlays = {},
): PlacedProp | null => {
  if (!isLiveArtifact(artifact)) return null;
  if (artifact.parentKind !== 'chunk_ground' || !artifact.pos) return null;
  const prefabId = placeablePrefabOf(artifact);
  if (!prefabId) return null;
  const id = placedPropIdOf(artifact);
  const createdAt = artifact.createdAt;
  const isRitual = RITUAL_PREFABS.includes(prefabId);
  let lastWitnessedAt = createdAt;
  let witnessCount = 0;
  let activationState: 'active' | 'blueprint' = 'active';
  if (isRitual) {
    activationState = 'blueprint';
    const activation = overlays.activations?.find((a) => a.id === id);
    if (activation && activation.resonators.length >= RESONATORS) activationState = 'active';
    lastWitnessedAt = Math.max(lastWitnessedAt, activation?.createdAt ?? 0);
  }
  if (overlays.witness?.length) {
    const tallies = tallyWitnesses(overlays.witness, 'prop', new Map([[id, artifact.creatorPeerId as PeerId]]));
    const tally = tallies.get(id);
    if (tally) {
      lastWitnessedAt = Math.max(lastWitnessedAt, tally.lastAt);
      witnessCount = tally.count;
    }
  }
  return {
    id,
    prefabId,
    pos: { x: artifact.pos.x, y: artifact.pos.y ?? 0, z: artifact.pos.z },
    rotY: Number.isFinite(artifact.rot) ? (artifact.rot as number) : 0,
    colorHex: artifact.colorHex ?? PREFABS[prefabId].defaultColor,
    ...(artifact.name ? { label: artifact.name } : {}),
    ...(prefabId === 'signpost' ? { text: artifact.stateText.slice(0, 80) } : {}),
    ...(artifact.activityKind ? { activityKind: artifact.activityKind } : {}),
    originPos: artifact.originPos ?? artifact.pos,
    ...(artifact.movedBy ? { movedBy: artifact.movedBy } : {}),
    creatorPeerId: artifact.creatorPeerId,
    createdAt,
    activationState,
    lastWitnessedAt,
    witnessCount,
    ...(artifact.createdAt === 0 && artifact.creatorPeerId === SYSTEM_PEER ? { immortal: true } : {}),
    ...(artifact.accessRule !== 'public' ? { isLocked: true } : {}),
  };
};

/** Pure artifact -> PlacedProp projection; used by world views, render overlays and tests. */
export const derivePlacedPropsFromArtifacts = (
  artifacts: readonly SemanticArtifact[],
  overlays: PlacedPropOverlays = {},
): PlacedProp[] => {
  const out: PlacedProp[] = [];
  for (const artifact of artifacts) {
    const row = artifactToPlacedProp(artifact, overlays);
    if (row) out.push(row);
  }
  return out;
};
