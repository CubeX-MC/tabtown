import { withResolvedPhysics } from '../../packages/core/src/protocol/physics';
import { naturalLandmarkId, type LandmarkBaseEntry, type SemanticLandmark } from '../../packages/core/src/protocol/landmarks';
import { generateSeedSmallvilleArtifacts } from '../../packages/core/src/protocol/smallvilleCatalog';
import {
  buildingPhysicsForRole,
  canonicalBuildingKind,
  generateSeedTownArtifacts,
  seedBuildingRotY,
} from '../../packages/core/src/protocol/townWorldSeeds';
import type { ChunkKey, PeerId, SemanticArtifact } from '../types/protocol';
import { chunkCenter, TOWN_SEED } from '../types/world';
import { layoutOf } from './layout';
import { buildingsOfChunk, seedBuildingArtifacts } from './townBuildings';

import { SYSTEM_PEER } from '../../packages/core/src/protocol/world';
const SYSTEM: PeerId = SYSTEM_PEER;

/** Deterministic natural-wonder landmarks derived from the chunk layout (no Yjs writes needed to observe them). */
export const naturalWonderLandmarks = (chunk: ChunkKey): SemanticLandmark[] => {
  const wonder = layoutOf(chunk).wonder;
  if (!wonder) return [];
  const center = chunkCenter(chunk);
  const x = center.x + wonder.x;
  const z = center.z + wonder.z;
  const id = naturalLandmarkId(TOWN_SEED, x, z, wonder.kind);
  return [{
    id,
    kind: wonder.kind,
    chunk,
    pos: { x, y: 0, z },
    source: 'natural',
    canonical_name: null,
    aliases: {},
    named_by: null,
    named_at: null,
    status: 'active',
    updated_at: 0,
  }];
};

/** Shared Yjs base record for a natural wonder so name claims remain readable to every client/daemon. */
export const naturalWonderBaseEntry = (lm: SemanticLandmark): LandmarkBaseEntry => ({
  entryKind: 'base',
  id: lm.id,
  landmarkId: lm.id,
  kind: lm.kind,
  chunk: lm.chunk,
  pos: { ...lm.pos },
  source: 'natural',
  createdAt: 0,
});

/** Every deterministic virtual seed artifact for a chunk (buildings, Smallville furniture, starter town). */
export const generateAllSeedArtifacts = (chunk: ChunkKey, existingIds: ReadonlySet<string> = new Set()): SemanticArtifact[] => {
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
