import { withResolvedPhysics } from '../../packages/core/src/protocol/physics';
import {
  buildingPhysicsForRole,
  canonicalBuildingKind,
  generateSeedTownArtifacts,
  migratedPropIds,
  migrateLegacyProp,
} from '../../packages/core/src/protocol/townWorldSeeds';
import type { ChunkKey, PeerId, SemanticArtifact } from '../types/protocol';
import { chunkCenter } from '../types/world';
import { layoutOf } from './layout';
import { buildingsOfChunk } from './townBuildings';

export { migratedPropIds, migrateLegacyProp };

import { SYSTEM_PEER } from '../../packages/core/src/protocol/world';
const SYSTEM: PeerId = SYSTEM_PEER;

const base = (
  artifactId: string,
  name: string,
  chunk: ChunkKey,
  x: number,
  z: number,
  extra: Partial<SemanticArtifact>,
): SemanticArtifact => withResolvedPhysics({
  artifactId,
  name: name.slice(0, 32),
  parentKind: 'chunk_ground',
  parentId: chunk,
  pos: { x, y: 0, z },
  creatorPeerId: SYSTEM,
  holderPeerId: SYSTEM,
  stateText: name.slice(0, 120),
  accessRule: 'public',
  portable: false,
  createdAt: 0,
  lastMutatedAt: 0,
  lastWitnessedAt: 0,
  recentWitnesses: [],
  historyTail: [],
  ...extra,
});

/** Deterministic starter buildings and plaza furniture, using canonical core specs for 0_0 and shared rules everywhere else. */
export const generateSeedWorldArtifacts = (
  chunk: ChunkKey,
  existingIds: ReadonlySet<string> = new Set(),
): SemanticArtifact[] => {
  if (chunk === '0_0') {
    return generateSeedTownArtifacts('0_0', existingIds);
  }
  const center = chunkCenter(chunk);
  const out: SemanticArtifact[] = [];
  const push = (artifact: SemanticArtifact) => {
    if (!existingIds.has(artifact.artifactId)) out.push(artifact);
  };

  for (const building of buildingsOfChunk(chunk)) {
    push(base(`bldg_${building.id}`, building.name, chunk, center.x + building.x, center.z + building.z, {
      buildingKind: canonicalBuildingKind(building.role),
      rot: 0,
      physics: buildingPhysicsForRole(building.role, building.w, building.d),
    }));
  }

  const layout = layoutOf(chunk);
  layout.items.forEach((item, index) => {
    if (item.kind === 'lamp' || item.kind === 'stall' || item.kind === 'fence') {
      const kind = item.kind;
      push(base(`world_${chunk}_${kind}_${index}`, kind === 'lamp' ? 'Lamp' : kind === 'stall' ? 'Stall' : 'Fence', chunk, center.x + item.x, center.z + item.z, {
        propKind: kind,
        rot: item.rotY,
        ...(kind === 'lamp' ? { activityKind: 'lit', stateText: 'lit' } : {}),
      }));
    } else if (item.kind === 'fountain') {
      push(base(`world_${chunk}_fountain`, 'Fountain', chunk, center.x + item.x, center.z + item.z, { propKind: 'fountain', rot: item.rotY }));
    } else if (item.kind === 'board') {
      push(base(`world_${chunk}_board`, 'Notice Board', chunk, center.x + item.x, center.z + item.z, { propKind: 'board', rot: item.rotY }));
    } else if (item.kind === 'bell') {
      push(base(`world_${chunk}_bell`, 'Resonance Bell', chunk, center.x + item.x, center.z + item.z, { propKind: 'bell', rot: item.rotY }));
    } else if (item.kind === 'notebox') {
      push(base(`world_${chunk}_notebox`, 'Note Box', chunk, center.x + item.x, center.z + item.z, { propKind: 'notebox', rot: item.rotY }));
    } else if (item.kind === 'portal') {
      push(base(`world_${chunk}_portal`, 'Portal Arch', chunk, center.x + item.x, center.z + item.z, { propKind: 'portal_arch', rot: item.rotY }));
    }
  });

  return out;
};
