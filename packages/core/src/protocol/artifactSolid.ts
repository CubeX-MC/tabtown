import { resolveArtifactPhysics } from './physics.js';
import type { SemanticArtifact } from './v2_1.js';
import { SYSTEM_PEER } from './world.js';

/** Neglected artifacts become forgotten (and non-solid) after seven days without a witness. */
export const ARTIFACT_FORGET_MS = 168 * 3_600_000;

/**
 * Single pure source of truth for whether an artifact physically exists in the world.
 * Collision, pathfinding, seating and crosshair raycasts all consult this helper so a
 * dismantled, depleted, hidden or forgotten object can never keep blocking or seating.
 */
export const isArtifactSolid = (
  artifact: SemanticArtifact,
  now = Date.now(),
  hiddenIds?: ReadonlySet<string>,
): boolean => {
  if (hiddenIds?.has(artifact.artifactId)) return false;
  if (artifact.dismantled || artifact.parentKind !== 'chunk_ground' || !artifact.pos) return false;
  if (resolveArtifactPhysics(artifact).durability <= 0) return false;
  // Baseline town seeds (createdAt 0 by the system identity) are timeless.
  if (artifact.createdAt === 0 && artifact.creatorPeerId === SYSTEM_PEER) return true;
  const lastTouched = Math.max(
    Number.isFinite(artifact.createdAt) ? artifact.createdAt : 0,
    Number.isFinite(artifact.lastWitnessedAt) ? (artifact.lastWitnessedAt as number) : 0,
  );
  // Epoch-zero records predate decay timestamps (and test fixtures); keep them timeless.
  return lastTouched <= 0 || !Number.isFinite(now) || now - lastTouched < ARTIFACT_FORGET_MS;
};
