import { resolveArtifactPhysics, type ArtifactPhysics } from './physics.js';
import { STARTER_ARCHIVE_POS, STARTER_MEDIA_IDS } from './mediaRelic.js';
import { emptyBookshelf, emptyGramophone, emptyLectern, stationForCatalog } from './stations.js';
import type { SemanticArtifact } from './v2_1.js';
import type { ChunkKey } from '../adapters/index.js';

import { chunkCenter, SYSTEM_PEER } from './world.js';
const SYSTEM = SYSTEM_PEER;

/** Canonical buildingKind mapping shared across browser and daemon. */
export const canonicalBuildingKind = (role: string): string => (role === 'hall' ? 'town_hall' : role);

/** Canonical continuous physics for chunk buildings shared across browser and daemon. */
export const buildingPhysicsForRole = (role: string, w: number, d: number): ArtifactPhysics => {
  const massKg = role === 'hall' ? 35_000
    : role === 'library' ? 28_000
      : role === 'cafe' || role === 'workshop' ? 12_000
        : 8_000 + Math.round(w * d * 40);
  const maxDurability = role === 'hall' ? 8_000 : role === 'library' ? 7_200 : 3_000;
  return {
    massKg,
    durability: maxDurability,
    maxDurability,
    hardness: 3.8,
    footprintRadiusM: Math.max(w, d) / 2,
  };
};

/** 门朝最近道路。localX/localZ 是区块局部坐标。图书馆固定朝 +Z。 */
export const seedBuildingRotY = (kind: string, localX: number, localZ: number): number => {
  if (kind === 'library') return 0;
  if (Math.abs(localX) < Math.abs(localZ)) return localX > 0 ? -Math.PI / 2 : Math.PI / 2;
  return localZ > 0 ? Math.PI : 0;
};

const SEED_BUILDING_ID = /^bldg_(-?\d+_-?\d+):/;
const UNMOVED_M = 0.15;
const FULL_TURN = Math.PI * 2;

/** 注册种子建筑的规范朝向；不是种子建筑或缺少 originPos 时返回 null。 */
export const canonicalBuildingRotOf = (artifact: SemanticArtifact): number | null => {
  if (!artifact.buildingKind || artifact.createdAt !== 0 || artifact.creatorPeerId !== SYSTEM || !artifact.originPos) return null;
  const match = SEED_BUILDING_ID.exec(artifact.artifactId);
  if (!match) return null;
  const center = chunkCenter(match[1] as ChunkKey);
  return seedBuildingRotY(artifact.buildingKind, artifact.originPos.x - center.x, artifact.originPos.z - center.z);
};

/** 旧版本把种子建筑的默认朝向写成 0。只修「从未搬动、rot 恰为 0」的注册建筑。 */
export const normalizeSeedBuildingRot = (artifact: SemanticArtifact): SemanticArtifact => {
  if (!artifact.buildingKind || !SEED_BUILDING_ID.test(artifact.artifactId)) return artifact;
  if (artifact.createdAt !== 0 || artifact.creatorPeerId !== SYSTEM) return artifact;
  if (artifact.rot !== undefined && artifact.rot !== 0) return artifact;
  const { pos, originPos } = artifact;
  if (!pos || !originPos) return artifact;
  if (Math.hypot(pos.x - originPos.x, pos.z - originPos.z) > UNMOVED_M) return artifact;
  const canonical = canonicalBuildingRotOf(artifact);
  if (canonical === null || canonical === 0) return artifact;
  return { ...artifact, rot: canonical };
};

/** 搬运落地编码：注册建筑被明确转回 0 时写 2π，避免下次读取被当成旧默认值归一。 */
export const encodeBuildingRot = (artifact: SemanticArtifact, rot: number): number => {
  const canonical = canonicalBuildingRotOf(artifact);
  if (canonical === null || canonical === 0 || !Number.isFinite(rot)) return rot;
  const wrapped = ((rot % FULL_TURN) + FULL_TURN) % FULL_TURN;
  return wrapped < 1e-9 || FULL_TURN - wrapped < 1e-9 ? FULL_TURN : rot;
};

const seed = (
  artifactId: string,
  name: string,
  chunk: ChunkKey,
  x: number,
  z: number,
  extra: Partial<SemanticArtifact>,
): SemanticArtifact => {
  const artifact: SemanticArtifact = {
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
  };
  return { ...artifact, physics: resolveArtifactPhysics(artifact) };
};

/** Deterministic 0_0 buildings, plaza furniture, and starter media stations. Virtual until mutated. */
export const generateSeedTownArtifacts = (
  chunk: ChunkKey,
  existingIds: ReadonlySet<string> = new Set(),
): SemanticArtifact[] => {
  if (chunk !== '0_0') return [];
  const buildings: Array<{ id: string; name: string; kind: string; x: number; z: number; mass: number; hp: number; r: number }> = [
    { id: '0_0:b2:library', name: 'Library', kind: 'library', x: -19, z: -17.5, mass: 28_000, hp: 7_200, r: 6 },
    { id: '0_0:b7:cafe', name: 'Cafe', kind: 'cafe', x: 14, z: -24, mass: 12_000, hp: 3_000, r: 3.6 },
    { id: '0_0:b8:market', name: 'Market', kind: 'market', x: 25, z: -15, mass: 9_000, hp: 3_000, r: 3.9 },
    { id: '0_0:b9:workshop', name: 'Workshop', kind: 'workshop', x: -14, z: 20, mass: 12_000, hp: 3_000, r: 3.3 },
    { id: '0_0:b10:canteen', name: 'Canteen', kind: 'canteen', x: -24.5, z: 12, mass: 9_000, hp: 3_000, r: 3.2 },
    { id: '0_0:b11:hall', name: 'Town Hall', kind: 'town_hall', x: -25, z: 24, mass: 35_000, hp: 8_000, r: 3.2 },
  ];
  const furniture: Array<{ id: string; name: string; kind: string; x: number; z: number; rot?: number; activityKind?: string; interactionRadius?: number }> = [
    { id: 'world_0_0_fountain', name: 'Fountain', kind: 'fountain', x: 0, z: 0, interactionRadius: 5 },
    { id: 'world_0_0_board', name: 'Notice Board', kind: 'board', x: 8.5, z: -8.5, rot: -Math.PI / 4 },
    { id: 'world_0_0_bell', name: 'Resonance Bell', kind: 'bell', x: -8.5, z: 7.5 },
    { id: 'world_0_0_notebox', name: 'Note Box', kind: 'notebox', x: 8.5, z: 7.5, rot: Math.atan2(-8.5, -7.5) },
    { id: 'world_0_0_portal', name: 'Portal Arch', kind: 'portal_arch', x: 0, z: -19 },
    { id: 'world_0_0_stall_4', name: 'Stall', kind: 'stall', x: -8.5, z: -7.5, rot: 0.8478169733934057 },
    { id: 'world_0_0_lamp_12', name: 'Lamp', kind: 'lamp', x: 11.456106203139957, z: 4.745274561327113, activityKind: 'lit' },
    { id: 'world_0_0_lamp_13', name: 'Lamp', kind: 'lamp', x: 4.745274561327114, z: 11.456106203139957, activityKind: 'lit' },
    { id: 'world_0_0_lamp_14', name: 'Lamp', kind: 'lamp', x: -4.745274561327113, z: 11.456106203139957, activityKind: 'lit' },
    { id: 'world_0_0_lamp_15', name: 'Lamp', kind: 'lamp', x: -11.456106203139957, z: 4.745274561327115, activityKind: 'lit' },
    { id: 'world_0_0_lamp_16', name: 'Lamp', kind: 'lamp', x: -11.456106203139957, z: -4.745274561327112, activityKind: 'lit' },
    { id: 'world_0_0_lamp_17', name: 'Lamp', kind: 'lamp', x: -4.74527456132712, z: -11.456106203139953, activityKind: 'lit' },
    { id: 'world_0_0_lamp_18', name: 'Lamp', kind: 'lamp', x: 4.745274561327117, z: -11.456106203139955, activityKind: 'lit' },
    { id: 'world_0_0_lamp_19', name: 'Lamp', kind: 'lamp', x: 11.456106203139953, z: -4.745274561327121, activityKind: 'lit' },
    { id: 'world_0_0_fence_20', name: 'Fence', kind: 'fence', x: 19, z: 7.5 },
    { id: 'world_0_0_fence_21', name: 'Fence', kind: 'fence', x: 29.5, z: 12.4, rot: Math.PI / 2 },
    { id: 'world_0_0_fence_22', name: 'Fence', kind: 'fence', x: 19, z: 28.5 },
    { id: 'world_0_0_fence_23', name: 'Fence', kind: 'fence', x: 29.5, z: 23.6, rot: Math.PI / 2 },
    { id: 'world_0_0_bench_1', name: 'Bench', kind: 'bench', x: -4.2, z: 6.4 },
    { id: 'world_0_0_bench_2', name: 'Bench', kind: 'bench', x: 4.4, z: 6.2 },
    { id: 'world_0_0_bench_3', name: 'Bench', kind: 'bench', x: 6.8, z: -3.4 },
  ];
  const out: SemanticArtifact[] = [];
  const push = (artifact: SemanticArtifact) => {
    if (!existingIds.has(artifact.artifactId)) out.push(artifact);
  };
  for (const building of buildings) {
    push(seed(`bldg_${building.id}`, building.name, chunk, building.x, building.z, {
      buildingKind: building.kind,
      rot: seedBuildingRotY(building.kind, building.x, building.z),
      physics: {
        massKg: building.mass,
        durability: building.hp,
        maxDurability: building.hp,
        hardness: 3.8,
        footprintRadiusM: building.r,
      },
      // Large structures declare their reach explicitly; the unified gate is interactionRadius ?? 2.8m.
      interactionRadius: Math.min(6, Math.max(2.8, Math.round((building.r + 2.4) * 10) / 10)),
    }));
  }
  for (const item of furniture) {
    push(seed(item.id, item.name, chunk, item.x, item.z, {
      propKind: item.kind,
      rot: item.rot ?? 0,
      ...(item.interactionRadius !== undefined ? { interactionRadius: item.interactionRadius } : {}),
      ...(item.activityKind ? { activityKind: item.activityKind, stateText: item.activityKind } : {}),
    }));
  }
  const station = (id: string, name: string, catalogId: string, pos: { x: number; z: number }, state: SemanticArtifact['station']) =>
    seed(id, name, chunk, pos.x, pos.z, {
      catalogId,
      arena: 'plaza',
      activityKind: catalogId === 'gramophone' ? 'music' : 'read',
      station: state ?? stationForCatalog(catalogId),
    });
  push(station(STARTER_MEDIA_IDS.archive_desk, 'Archive Desk', 'archive_desk', STARTER_ARCHIVE_POS.archive_desk, { kind: 'archive_desk' }));
  push(station(STARTER_MEDIA_IDS.gramophone, 'Gramophone', 'gramophone', STARTER_ARCHIVE_POS.gramophone, {
    kind: 'gramophone',
    gramophone: emptyGramophone(),
  }));
  push(station(STARTER_MEDIA_IDS.lectern, 'Lectern', 'lectern', STARTER_ARCHIVE_POS.lectern, {
    kind: 'lectern',
    lectern: emptyLectern(),
  }));
  push(station(STARTER_MEDIA_IDS.bookshelf, 'Bookshelf', 'bookshelf', STARTER_ARCHIVE_POS.bookshelf, {
    kind: 'bookshelf',
    bookshelf: emptyBookshelf(),
  }));
  return out;
};
