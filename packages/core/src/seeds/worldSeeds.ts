import { withResolvedPhysics } from '../protocol/physics.js';
import { generateSeedSmallvilleArtifacts } from '../protocol/smallvilleCatalog.js';
import {
  buildingPhysicsForRole,
  canonicalBuildingKind,
  generateSeedTownArtifacts,
  seedBuildingRotY,
} from '../protocol/townWorldSeeds.js';
import { chunkCenter, SYSTEM_PEER } from '../protocol/world.js';
import type { SemanticArtifact } from '../protocol/v2_1.js';
import type { ChunkKey } from '../adapters/index.js';
import { layoutOf } from './layout.js';
import { createBuildingRegistry, type BuildingRegistry } from './townBuildings.js';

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
  originPos: { x, y: 0, z },
  creatorPeerId: SYSTEM_PEER,
  holderPeerId: SYSTEM_PEER,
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

/** The single seed generator of both peers: same chunk, same artifactId set. */
export const createWorldSeeds = ({ buildingsOfChunk, seedBuildingArtifacts }: BuildingRegistry) => {
  /** Deterministic starter buildings and plaza furniture, using canonical core specs for 0_0 and shared rules everywhere else. */
  const generateSeedWorldArtifacts = (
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

    const layout = layoutOf(chunk);
    for (const building of buildingsOfChunk(chunk)) {
      const item = layout.items[building.itemIndex];
      push(base(`bldg_${building.id}`, building.name, chunk, center.x + building.x, center.z + building.z, {
        buildingKind: canonicalBuildingKind(building.role),
        rot: item ? item.rotY : seedBuildingRotY(building.role === 'library' ? 'library' : 'house', building.x, building.z),
        physics: buildingPhysicsForRole(building.role, building.w, building.d),
      }));
    }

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

  /** Every deterministic virtual seed artifact for a chunk (buildings, Smallville furniture, starter town). */
  const generateAllSeedArtifacts = (chunk: ChunkKey, existingIds: ReadonlySet<string> = new Set()): SemanticArtifact[] => {
    const seen = new Set(existingIds);
    const out: SemanticArtifact[] = [];
    const push = (artifact: SemanticArtifact) => {
      if (seen.has(artifact.artifactId)) return;
      seen.add(artifact.artifactId);
      out.push(artifact);
    };
    for (const artifact of seedBuildingArtifacts(chunk, seen)) push(artifact);
    for (const artifact of generateSeedSmallvilleArtifacts(chunk, seen)) push(artifact);
    for (const artifact of generateSeedWorldArtifacts(chunk, seen)) push(artifact);
    for (const artifact of generateSeedTownArtifacts(chunk, seen)) push(artifact);
    return out;
  };

  return { generateSeedWorldArtifacts, generateAllSeedArtifacts };
};

export const { generateSeedWorldArtifacts, generateAllSeedArtifacts } = createWorldSeeds(createBuildingRegistry());
