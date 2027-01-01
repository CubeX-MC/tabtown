import { resolveArtifactPhysics } from '../../packages/core/src/protocol/physics';
import type { ChunkKey, SemanticArtifact } from '../types/protocol';
import { chunkAt } from '../types/world';

/** Resolve which chunk owns a building artifact (registry ids embed `bldg_<chunk>:...`). */
export const buildingArtifactChunkOf = (artifact: Pick<SemanticArtifact, 'artifactId' | 'buildingKind' | 'pos'>): ChunkKey | null => {
  if (!artifact.buildingKind) return null;
  const match = /^bldg_(-?\d+_-?\d+):/.exec(artifact.artifactId);
  if (match) return match[1] as ChunkKey;
  return artifact.pos ? chunkAt(artifact.pos) : null;
};

export const registryBuildingArtifactChunkOf = (artifactId: string): ChunkKey | null => {
  const match = /^bldg_(-?\d+_-?\d+):/.exec(artifactId);
  return match ? (match[1] as ChunkKey) : null;
};

/**
 * Per-chunk render signature. Any hammer/repair/position change only changes the signature of
 * the affected chunk, so neighboring chunk batches keep their merged geometry untouched.
 */
export const buildingChunkSignature = (
  chunk: ChunkKey,
  artifacts: readonly SemanticArtifact[],
  removedArtifactIds: readonly string[],
  activeHauls: ReadonlyArray<{ artifactId: string }>,
): string => {
  let signature = '';
  const hauled = new Set(activeHauls.map((haul) => haul.artifactId));
  for (const artifact of artifacts) {
    if (buildingArtifactChunkOf(artifact) !== chunk) continue;
    const physics = resolveArtifactPhysics(artifact);
    signature += `${artifact.artifactId}|${artifact.buildingKind}|${artifact.pos?.x ?? ''},${artifact.pos?.z ?? ''}|${artifact.rot ?? 0}|${artifact.dismantled ? 1 : 0}|${physics.durability}/${physics.maxDurability}/${physics.footprintRadiusM}`;
    if (hauled.has(artifact.artifactId)) signature += '|haul';
    signature += ';';
  }
  for (const haul of activeHauls) {
    const owner = registryBuildingArtifactChunkOf(haul.artifactId);
    if (owner === chunk) signature += `|H:${haul.artifactId}`;
  }
  for (const id of removedArtifactIds) {
    const owner = registryBuildingArtifactChunkOf(id);
    // Registry ids encode their chunk; non-registry removals are rare and conservatively
    // refresh every chunk so the individual mesh path can pick up its removal.
    if (owner === chunk || owner === null) signature += `|R:${id}`;
  }
  return signature;
};
