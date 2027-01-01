import type { SemanticArtifact } from '../types/protocol';
import type { SolidBox2D } from './controls/cameraRig';
import { BUILDING_WALL_HEIGHT_M, buildingWallSlabs } from './crosshairTarget';

/**
 * Camera occlusion volumes for one building: enterable rooms use their wall slabs
 * (leaving the doorway open), while solid buildings stay one full-footprint OBB.
 */
export const cameraObstaclesForBuilding = (
  artifact: Pick<SemanticArtifact, 'buildingKind'>,
  x: number,
  z: number,
  rot: number,
  halfW: number,
  halfD: number,
  height: number,
): SolidBox2D[] => {
  const kind = artifact.buildingKind;
  if (kind === 'library' || kind === 'house' || kind === 'cottage') {
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    return buildingWallSlabs(artifact as SemanticArtifact, halfW, halfD).map((slab) => ({
      x: x + slab.x * cos + slab.z * sin,
      z: z - slab.x * sin + slab.z * cos,
      hx: slab.hx,
      hz: slab.hz,
      rot,
      height: BUILDING_WALL_HEIGHT_M,
    }));
  }
  return [{ x, z, hx: halfW, hz: halfD, rot, height }];
};
