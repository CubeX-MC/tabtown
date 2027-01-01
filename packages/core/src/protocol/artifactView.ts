import type { SemanticArtifact } from './v2_1.js';
import { resolveArtifactPhysics } from './physics.js';

/**
 * P5 single-source presentation + collision partition.
 *
 * Every live SemanticArtifact (not dismantled and with positive durability) belongs to
 * exactly one renderer track:
 * - `buildings`: concrete buildings placed on chunk ground (BuildingsLayer)
 * - `props`: prefab/furniture props placed on chunk ground (ArtifactPropsLayer)
 * - `special`: stations, relics, catalog fixtures, trait fixtures, mounted objects, totems (ArtifactsLayer)
 *
 * The classifier is pure and total so renderer, collision, haul and tests all derive ownership
 * from the same live-artifact view instead of parallel `props` collections.
 */
export const ARTIFACT_RENDERER_IDS = ['buildings', 'props', 'special'] as const;
export type ArtifactRendererId = typeof ARTIFACT_RENDERER_IDS[number];

/** True while the artifact still exists in the world (positive durability and not dismantled). */
export const isLiveArtifact = (artifact: SemanticArtifact): boolean =>
  !artifact.dismantled && resolveArtifactPhysics(artifact).durability > 0;

/** Single owner for every artifact. Only ground-mounted, renderable buildings/props get their dedicated layer. */
export const classifyArtifactRenderer = (artifact: SemanticArtifact): ArtifactRendererId => {
  if (artifact.buildingKind && artifact.parentKind === 'chunk_ground' && artifact.pos) return 'buildings';
  if (artifact.propKind && artifact.parentKind === 'chunk_ground' && artifact.pos) return 'props';
  return 'special';
};

export interface ArtifactPose {
  x: number;
  y: number;
  z: number;
  rot: number;
}

/** Canonical render/collision/haul pose derived from the live artifact (never from a legacy prop row). */
export const artifactPoseOf = (artifact: SemanticArtifact): ArtifactPose | null => {
  if (!artifact.pos) return null;
  return {
    x: artifact.pos.x,
    y: artifact.pos.y ?? 0,
    z: artifact.pos.z,
    rot: Number.isFinite(artifact.rot) ? (artifact.rot as number) : 0,
  };
};

/** Resolve a live world position for an artifact, following one parent link for prop-mounted items. */
export const artifactWorldPos = (
  artifact: SemanticArtifact,
  all: readonly SemanticArtifact[],
): SemanticArtifact['pos'] => {
  if (artifact.pos) return artifact.pos;
  if (artifact.parentKind !== 'prop') return undefined;
  const parent = all.find((p) => p.artifactId === artifact.parentId || p.artifactId === `prop_${artifact.parentId}`);
  return parent?.pos;
};

export interface ArtifactRendererBuckets {
  buildings: SemanticArtifact[];
  props: SemanticArtifact[];
  special: SemanticArtifact[];
}

/** Partition all live artifacts into their three disjoint renderer tracks (coverage 100%, zero duplicates). */
export const partitionArtifactsByRenderer = (artifacts: readonly SemanticArtifact[]): ArtifactRendererBuckets => {
  const buckets: ArtifactRendererBuckets = { buildings: [], props: [], special: [] };
  for (const artifact of artifacts) {
    if (!isLiveArtifact(artifact)) continue;
    buckets[classifyArtifactRenderer(artifact)].push(artifact);
  }
  return buckets;
};
