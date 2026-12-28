import type { VoxelClusterSummary } from '../../packages/core/src/world/clusters';
import { countItemInInventory, type ActorInventory, type GroundItemRecord, type ResourceNode } from '../../packages/core/src/protocol/items';
import { escapeUntrustedWorldText } from '../../packages/core/src/protocol/v2_1';

/**
 * Deterministic Small-Model Perception Translator for 0.8B–4B browser models.
 * - Hides raw clusterId (`vox_0_0_...`) and numeric enclosureRatio floats.
 * - Prunes to Top 3 voxel clusters ([Place A], [Place B], [Place C]) and Top 4 ground items.
 * - Produces inventory-aware Egocentric Voxel Macro affordances.
 */

const PLACE_HANDLES = ['[Place A]', '[Place B]', '[Place C]'] as const;
const MAX_CLUSTERS = 3;
const MAX_GROUND_ITEMS = 4;

export interface TranslatedPlace {
  handle: string;
  clusterId: string;
  summary: string;
  isUnnamed: boolean;
  hasContainer: boolean;
  hasOpenings: boolean;
  distM: number;
}

export interface SpatialAffordanceHint {
  kind: 'gather' | 'build_shelter' | 'patch_wall' | 'store_items' | 'name_place';
  label: string;
  targetClusterId?: string;
}

export interface SmallModelSpatialInput {
  pos: { x: number; z: number };
  chunkOrigin: { x: number; z: number };
  clusters: readonly VoxelClusterSummary[];
  groundItems: readonly GroundItemRecord[];
  resourceNodes: readonly ResourceNode[];
  inventory: ActorInventory;
  containerLockedIds?: ReadonlySet<string>;
}

const compassDir = (dx: number, dz: number): string => {
  if (Math.hypot(dx, dz) < 1.5) return 'here';
  if (Math.abs(dx) >= Math.abs(dz)) return dx >= 0 ? 'east' : 'west';
  return dz >= 0 ? 'south' : 'north';
};

const topMaterialsLabel = (mix: Record<string, number>): string => {
  const names = Object.keys(mix)
    .slice(0, 2)
    .map((m) => m.replace(/_(plank|beam|wall|roof|slab|block|rung)$/i, ''));
  return names.length ? names.join('-and-') : 'mixed';
};

export const translateSpatialContext = (
  input: SmallModelSpatialInput,
): { places: TranslatedPlace[]; groundSummary: string[]; hints: SpatialAffordanceHint[]; promptText: string } => {
  const rankedClusters = [...input.clusters]
    .map((c) => {
      const cx = input.chunkOrigin.x + (c.bounds.minX + c.bounds.maxX) / 2;
      const cz = input.chunkOrigin.z + (c.bounds.minZ + c.bounds.maxZ) / 2;
      return { c, cx, cz, dist: Math.round(Math.hypot(cx - input.pos.x, cz - input.pos.z)) };
    })
    .sort((a, b) => a.dist - b.dist)
    .slice(0, MAX_CLUSTERS);

  const places: TranslatedPlace[] = rankedClusters.map(({ c, cx, cz, dist }, idx) => {
    const handle = PLACE_HANDLES[idx]!;
    const dir = compassDir(cx - input.pos.x, cz - input.pos.z);
    const matLabel = topMaterialsLabel(c.materialMix);
    const kindWord = c.hasRoof ? 'shelter' : 'structure';
    const doorNote = c.openings[0] ? `${c.openings[0]} doorway` : '';
    const contCount = c.insideContainerIds.length;
    const lockedCount = c.insideContainerIds.filter((id) => input.containerLockedIds?.has(id)).length;
    const contNote = contCount
      ? `contains ${contCount} ${lockedCount ? 'locked ' : ''}crate${contCount > 1 ? 's' : ''}`
      : '';
    const primaryName = c.subjectiveNames[0]?.label ? escapeUntrustedWorldText(c.subjectiveNames[0].label, 28) : '';
    const altName = c.subjectiveNames[1]?.label ? escapeUntrustedWorldText(c.subjectiveNames[1].label, 28) : '';
    const details = [c.hasRoof ? 'roofed' : '', doorNote, contNote].filter(Boolean).join(', ');

    const summary = primaryName
      ? `${handle} ${dist}m ${dir}: "${primaryName}"${altName ? ` (some call it "${altName}")` : ''}, ${matLabel} ${kindWord}${details ? ` (${details})` : ''}`
      : `${handle} ${dist}m ${dir}: ${c.footprint.width}×${c.footprint.depth} ${matLabel} walled ${kindWord}${details ? ` (${details}, unnamed)` : ' (unnamed)'}`;

    return {
      handle,
      clusterId: c.clusterId,
      summary,
      isUnnamed: !primaryName,
      hasContainer: contCount > 0,
      hasOpenings: c.openings.length > 0,
      distM: dist,
    };
  });

  const groundSummary = [...input.groundItems]
    .map((g) => ({ g, dist: Math.round(Math.hypot(g.pos.x - input.pos.x, g.pos.z - input.pos.z)) }))
    .sort((a, b) => a.dist - b.dist)
    .slice(0, MAX_GROUND_ITEMS)
    .map(({ g, dist }) => {
      const dir = compassDir(g.pos.x - input.pos.x, g.pos.z - input.pos.z);
      const label = g.slot.kind === 'item'
        ? `${g.slot.itemId.replace(/_/g, ' ')} ×${g.slot.qty}`
        : escapeUntrustedWorldText(g.slot.name, 24);
      return `- ${label} (${dist}m ${dir})`;
    });

  // Inventory-aware multi-step affordance scaffolding
  const hints: SpatialAffordanceHint[] = [];
  const timber = countItemInInventory(input.inventory, 'timber');
  const stone = countItemInInventory(input.inventory, 'stone');
  const usedSlots = input.inventory.slots.filter(Boolean).length;
  const nearTimber = input.resourceNodes.some((n) => n.itemId === 'timber');

  if (timber < 24 && nearTimber) {
    hints.push({ kind: 'gather', label: `Gather nearby timber (backpack: ${timber}/24)` });
  }
  if (timber >= 24) {
    hints.push({ kind: 'build_shelter', label: 'Build a 4×4 timber shelter ahead (uses 24 timber)' });
  }
  if (stone >= 4 && places[0]?.hasOpenings) {
    hints.push({ kind: 'patch_wall', label: `Patch gap in ${places[0].handle} wall (uses 4 stone)`, targetClusterId: places[0].clusterId });
  }
  const contPlace = places.find((p) => p.hasContainer);
  if (usedSlots >= Math.max(1, input.inventory.capacity - 2) && contPlace) {
    hints.push({ kind: 'store_items', label: `Store items in crate inside ${contPlace.handle}`, targetClusterId: contPlace.clusterId });
  }
  const unnamedPlace = places.find((p) => p.isUnnamed);
  if (unnamedPlace) {
    hints.push({ kind: 'name_place', label: `Suggest a name for ${unnamedPlace.handle}`, targetClusterId: unnamedPlace.clusterId });
  }

  const lines: string[] = [];
  if (places.length) lines.push('Nearby places:', ...places.map((p) => p.summary));
  if (groundSummary.length) lines.push('Nearby items:', ...groundSummary);
  if (hints.length) lines.push('Suggested steps:', ...hints.map((h) => `- ${h.label}`));

  return { places, groundSummary, hints, promptText: lines.join('\n') };
};
