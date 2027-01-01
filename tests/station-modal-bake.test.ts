import { describe, expect, test } from 'vitest';
import { countItemInInventory } from '../packages/core/src/protocol/items';
import { executeWorldCommand, type WorldActorContext } from '../packages/core/src/protocol/commands';
import { artifactProductionView, inventoryFromPackSlots } from '../packages/core/src/protocol/production';
import { generateSeedSmallvilleArtifacts } from '../packages/core/src/index';
import { browserArtifactCopy } from '../src/agent/artifactText';
import { classifySmelterInsert, decideStationModalKey, planStationInsert } from '../src/world/directActions';

const NOW = 1_000_000;
const stove = generateSeedSmallvilleArtifacts('0_0').find((a) => a.catalogId === 'cooking_stove')!;
const A = stove.holderPeerId;
const ctxFor = (slots: Parameters<typeof inventoryFromPackSlots>[0]): WorldActorContext => ({
  actorPeerId: A,
  actorName: 'Player',
  pos: { x: stove.pos!.x, z: stove.pos!.z },
  inventory: inventoryFromPackSlots(slots),
  now: NOW,
  copy: browserArtifactCopy(),
});
const bake = (artifact: typeof stove, slots: Parameters<typeof inventoryFromPackSlots>[0]) =>
  executeWorldCommand({ artifacts: [artifact] }, ctxFor(slots), { type: 'artifact_action', actorId: 'p:self', artifactId: artifact.artifactId, action: 'bake_bread' });

describe('#54 stove panel: flour bakes deterministically for the player', () => {
  test('planStationInsert routes flour to the bake recipe and keeps meat/timber/fuel shortcuts', () => {
    expect(planStationInsert('flour')).toEqual({ type: 'bake' });
    expect(planStationInsert('flour', { altKey: true })).toEqual({ type: 'bake' });
    expect(planStationInsert('raw_meat')).toEqual({ type: 'slot', slot: 'input' });
    expect(planStationInsert('wheat')).toEqual({ type: 'slot', slot: 'input' });
    expect(planStationInsert('timber')).toEqual({ type: 'slot', slot: 'fuel' });
    expect(planStationInsert('timber', { altKey: true })).toEqual({ type: 'slot', slot: 'input' });
    expect(planStationInsert('charcoal')).toEqual({ type: 'slot', slot: 'fuel' });
    expect(planStationInsert('stone')).toBeNull();
    // Legacy classifier is unchanged; flour is still not a plain smelter item.
    expect(classifySmelterInsert('flour')).toBeNull();
    // Number keys still resolve to backpack slots (click and hotkey share the same insert path).
    expect(decideStationModalKey('Digit1', { isTyping: false, slotCount: 8 })).toEqual({ type: 'slot', slotIndex: 0 });
  });

  test('one flour makes exactly one bread on the surface; Space-collect then empties it', () => {
    const baked = bake(stove, [{ slotIndex: 0, itemId: 'flour', qty: 3 }]);
    expect(baked.ok).toBe(true);
    expect(baked.applied).toBe(true);
    expect(countItemInInventory(baked.inventory!, 'flour')).toBe(2);
    expect(artifactProductionView(baked.artifact!, NOW + 100).output).toEqual({ itemId: 'bread', qty: 1 });
  });

  test('failure shows a localized reason and deducts nothing', () => {
    const noFlour = bake(stove, []);
    expect(noFlour.ok).toBe(false);
    expect(noFlour.reason ?? '').toMatch(/[\u4e00-\u9fff]/);
    expect(noFlour.inventory).toBeUndefined();

    const first = bake(stove, [{ slotIndex: 0, itemId: 'flour', qty: 1 }]);
    const busy = executeWorldCommand({ artifacts: [first.artifact!] }, { ...ctxFor([{ slotIndex: 0, itemId: 'flour', qty: 1 }]), now: NOW + 500 }, { type: 'artifact_action', actorId: 'p:self', artifactId: stove.artifactId, action: 'bake_bread' });
    expect(busy.ok).toBe(false);
    expect(busy.reason ?? '').toMatch(/[\u4e00-\u9fff]/);
  });
});
