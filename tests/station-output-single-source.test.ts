import { describe, expect, test } from 'vitest';
import {
  applyArtifactAction,
  artifactProductionView,
  claimableOutputOf,
  createSigner,
  generateSecretKeyHex,
  generateSeedSmallvilleArtifacts,
  inventoryFromPackSlots,
  takeSmelterSlot,
  settleArtifactStation,
  type SemanticArtifact,
} from '../packages/core/src/index';

const NOW = 1_000_000;
const seedStove = generateSeedSmallvilleArtifacts('0_0').find((a) => a.catalogId === 'cooking_stove')!;
const catalogOnlyStove = (): SemanticArtifact => {
  const { station: _station, ...rest } = seedStove;
  return rest as SemanticArtifact;
};
const flour = (qty = 1) => inventoryFromPackSlots([{ slotIndex: 0, itemId: 'flour', qty }]);
const actor = () => createSigner(generateSecretKeyHex()).peerId;

describe('#45 smelter is the single source of truth for station output', () => {
  test('clearing the smelter output slot empties the production view and claimable batch', () => {
    const baked = applyArtifactAction(seedStove, flour(), 'bake_bread', NOW, { actorPeerId: actor() });
    expect(baked.ok).toBe(true);
    expect(baked.artifact.station?.kind).toBe('smelter');
    expect(artifactProductionView(baked.artifact, NOW + 100).output).toEqual({ itemId: 'bread', qty: 1 });

    if (baked.artifact.station?.kind !== 'smelter') throw new Error('smelter expected');
    const took = takeSmelterSlot(baked.artifact.station.smelter, 'output', NOW + 200);
    expect(took.ok).toBe(true);
    if (!took.ok) return;
    // Mirror `production.output` intentionally left stale, as the legacy station_take path did.
    const after: SemanticArtifact = { ...baked.artifact, station: { kind: 'smelter', smelter: took.state } };
    expect(after.production?.output).toEqual({ itemId: 'bread', qty: 1 });
    expect(artifactProductionView(after, NOW + 300).output).toBeNull();
    expect(claimableOutputOf(after, NOW + 300)).toBeNull();
    const again = applyArtifactAction(after, inventoryFromPackSlots([]), 'take_output', NOW + 400, { actorPeerId: actor() });
    expect(again.ok).toBe(false);
  });

  test('1 flour yields at most 1 bread regardless of take order; rebake starts from 1', () => {
    const baked = applyArtifactAction(seedStove, flour(), 'bake_bread', NOW, { actorPeerId: actor() });
    const first = applyArtifactAction(baked.artifact, inventoryFromPackSlots([]), 'take_output', NOW + 3_000, { actorPeerId: actor() });
    expect(first.ok).toBe(true);
    const second = applyArtifactAction(first.artifact, first.inventory, 'take_output', NOW + 3_100, { actorPeerId: actor() });
    expect(second.ok).toBe(false);
    const total = first.inventory.slots.reduce((n, s) => n + (s?.kind === 'item' && s.itemId === 'bread' ? s.qty : 0), 0);
    expect(total).toBe(1);
    const rebake = applyArtifactAction(first.artifact, flour(), 'bake_bread', NOW + 10_000, { actorPeerId: actor() });
    expect(rebake.ok).toBe(true);
    expect(rebake.product).toEqual({ itemId: 'bread', qty: 1 });
  });

  test('catalog-only legacy stove behaves identically through both entry points', () => {
    const legacy = catalogOnlyStove();
    const baked = applyArtifactAction(legacy, flour(), 'bake_bread', NOW, { actorPeerId: actor() });
    expect(baked.ok).toBe(true);
    expect(artifactProductionView(baked.artifact, NOW + 100).output).toEqual({ itemId: 'bread', qty: 1 });
    // Legacy save with only production.output and no station: migrated once into the smelter.
    const legacyBaked: SemanticArtifact = { ...legacy, production: { output: { itemId: 'bread', qty: 1 }, lastBakedAt: NOW } };
    expect(artifactProductionView(legacyBaked, NOW + 100).output).toEqual({ itemId: 'bread', qty: 1 });
    const settled = settleArtifactStation(legacyBaked, NOW + 100);
    expect(settled.station?.kind === 'smelter' && settled.station.smelter.output).toEqual({ itemId: 'bread', qty: 1 });
    const taken = applyArtifactAction(legacyBaked, inventoryFromPackSlots([]), 'take_output', NOW + 3_000, { actorPeerId: actor() });
    expect(taken.ok).toBe(true);
    expect(artifactProductionView(taken.artifact, NOW + 3_100).output).toBeNull();
    expect(applyArtifactAction(taken.artifact, taken.inventory, 'take_output', NOW + 3_200, { actorPeerId: actor() }).ok).toBe(false);
  });
});
