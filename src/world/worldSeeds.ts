import { resolveArtifactPhysics, withResolvedPhysics } from '../../packages/core/src/protocol/physics';
import type { ChunkKey, PeerId, PlacedProp, SemanticArtifact } from '../types/protocol';
import { chunkCenter } from '../types/world';
import { layoutOf } from './layout';
import { buildingsOfChunk } from './townBuildings';

const SYSTEM: PeerId = '0'.repeat(64);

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

/** Deterministic starter buildings, plaza furniture, and migrated props. */
export const generateSeedWorldArtifacts = (
  chunk: ChunkKey,
  existingIds: ReadonlySet<string> = new Set(),
): SemanticArtifact[] => {
  const center = chunkCenter(chunk);
  const out: SemanticArtifact[] = [];
  const push = (artifact: SemanticArtifact) => {
    if (!existingIds.has(artifact.artifactId)) out.push(artifact);
  };

  for (const building of buildingsOfChunk(chunk)) {
    const mass = building.role === 'hall' ? 35_000
      : building.role === 'library' ? 28_000
        : building.role === 'cafe' || building.role === 'workshop' ? 12_000
          : 8_000 + Math.round(building.w * building.d * 40);
    push(base(`bldg_${building.id}`, building.name, chunk, center.x + building.x, center.z + building.z, {
      buildingKind: building.role === 'hall' ? 'town_hall' : building.role,
      rot: 0,
      physics: {
        massKg: mass,
        durability: building.role === 'hall' ? 8_000 : building.role === 'library' ? 7_200 : 3_000,
        maxDurability: building.role === 'hall' ? 8_000 : building.role === 'library' ? 7_200 : 3_000,
        hardness: 3.8,
        footprintRadiusM: Math.max(building.w, building.d) / 2,
      },
    }));
  }

  const layout = layoutOf(chunk);
  layout.items.forEach((item, index) => {
    if (item.kind === 'lamp' || item.kind === 'stall' || item.kind === 'fence') {
      const kind = item.kind;
      push(base(`world_${chunk}_${kind}_${index}`, kind === 'lamp' ? 'Lamp' : kind === 'stall' ? 'Stall' : 'Fence', chunk, center.x + item.x, center.z + item.z, {
        propKind: kind,
        rot: item.rotY,
        ...(kind === 'lamp' ? { activityKind: 'lit' } : {}),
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

  if (chunk === '0_0') {
    const benches = [
      { id: 'world_0_0_bench_1', x: -4.2, z: 6.4 },
      { id: 'world_0_0_bench_2', x: 4.4, z: 6.2 },
      { id: 'world_0_0_bench_3', x: 6.8, z: -3.4 },
    ];
    for (const bench of benches) {
      push(base(bench.id, 'Bench', chunk, bench.x, bench.z, { propKind: 'bench' }));
    }
  }
  return out;
};

export const migrateLegacyProp = (prop: PlacedProp, chunk: ChunkKey): SemanticArtifact =>
  withResolvedPhysics({
    artifactId: `prop_${prop.id}`.slice(0, 64),
    name: (prop.label || prop.prefabId).slice(0, 32),
    parentKind: 'chunk_ground',
    parentId: chunk,
    pos: { ...prop.pos },
    creatorPeerId: prop.creatorPeerId,
    holderPeerId: prop.creatorPeerId,
    stateText: (prop.text || prop.label || prop.prefabId).slice(0, 120),
    accessRule: prop.isLocked ? 'holder_only' : 'public',
    portable: false,
    createdAt: prop.createdAt,
    lastMutatedAt: prop.createdAt,
    lastWitnessedAt: prop.lastWitnessedAt ?? prop.createdAt,
    recentWitnesses: [],
    historyTail: [],
    propKind: prop.prefabId,
    rot: prop.rotY,
    physics: resolveArtifactPhysics({
      artifactId: prop.id,
      name: prop.prefabId,
      parentKind: 'chunk_ground',
      parentId: chunk,
      creatorPeerId: prop.creatorPeerId,
      holderPeerId: prop.creatorPeerId,
      stateText: prop.prefabId,
      accessRule: 'public',
      portable: false,
      createdAt: prop.createdAt,
      lastMutatedAt: prop.createdAt,
      lastWitnessedAt: prop.createdAt,
      recentWitnesses: [],
      historyTail: [],
      propKind: prop.prefabId,
    }),
  });

export const migratedPropIds = (artifacts: readonly SemanticArtifact[]): Set<string> => {
  const ids = new Set<string>();
  for (const artifact of artifacts) {
    if (artifact.artifactId.startsWith('prop_')) ids.add(artifact.artifactId.slice(5));
  }
  return ids;
};
