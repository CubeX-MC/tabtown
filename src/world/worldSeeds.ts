import { naturalLandmarkId, type LandmarkBaseEntry, type SemanticLandmark } from '../../packages/core/src/protocol/landmarks';
import { createWorldSeeds } from '../../packages/core/src/seeds/worldSeeds';
import type { ChunkKey } from '../types/protocol';
import { chunkCenter, TOWN_SEED } from '../types/world';
import { layoutOf } from './layout';
import { buildingRegistry } from './townBuildings';

export const { generateSeedWorldArtifacts, generateAllSeedArtifacts } = createWorldSeeds(buildingRegistry);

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
