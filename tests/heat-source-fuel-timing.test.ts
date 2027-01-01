import { describe, expect, test } from 'vitest';
import {
  actionAvailability,
  applyArtifactAction,
  artifactProductionView,
  createSigner,
  generateSecretKeyHex,
  validateAndCreateArtifact,
  type ActorInventory,
  type SemanticArtifact,
} from '../packages/core/src/index';

const T0 = 1_000_000;
const actor = () => createSigner(generateSecretKeyHex()).peerId;
const campfire = (): SemanticArtifact => {
  const signer = createSigner(generateSecretKeyHex());
  const created = validateAndCreateArtifact({
    artifactId: 'fire-1', name: 'Fire Pit', parentKind: 'chunk_ground', parentId: '0_0', pos: { x: 0, y: 0, z: 8 },
    creatorPeerId: signer.peerId, stateText: 'cold', accessRule: 'public', traits: ['heat_source'], now: T0 - 10,
  }, []);
  if (!created.ok) throw new Error(created.error);
  return created.artifact;
};
const inv = (): ActorInventory => ({
  capacity: 8, heldSlot: 0,
  slots: [{ kind: 'item', itemId: 'timber', qty: 2 }, { kind: 'item', itemId: 'stick', qty: 1 }, null, null, null, null, null, null],
});

describe('#47 heat_source without smelter keeps remaining burn time', () => {
  test('consecutive add_fuel accumulates burn time and settles by timestamp', () => {
    const first = applyArtifactAction(campfire(), inv(), 'add_fuel', T0, { actorPeerId: actor() });
    expect(first.ok).toBe(true);
    const second = applyArtifactAction(first.artifact, first.inventory, 'add_fuel', T0 + 1_000, { actorPeerId: actor() });
    expect(second.ok).toBe(true);
    expect(second.artifact.production?.burningUntil).toBe(T0 + 60_000);
    expect(second.artifact.production?.fuel).toEqual({ itemId: 'timber', qty: 2 });

    expect(artifactProductionView(second.artifact, T0 + 30_000).fuel).toEqual({ itemId: 'timber', qty: 1 });
    expect(artifactProductionView(second.artifact, T0 + 59_999).fuel?.qty).toBe(1);
    const out = artifactProductionView(second.artifact, T0 + 60_000);
    expect(out.fuel).toBeNull();
    expect(out.burning).toBe(false);
  });

  test('after burnout the slot is free: a different fuel is accepted and starts from now', () => {
    const first = applyArtifactAction(campfire(), inv(), 'add_fuel', T0, { actorPeerId: actor() });
    const later = T0 + 120_000;
    // While still burning, a different fuel is rejected...
    const stickInv: ActorInventory = { ...first.inventory, slots: [null, { kind: 'item', itemId: 'stick', qty: 1 }, ...Array(6).fill(null)] };
    expect(actionAvailability('add_fuel', first.artifact, stickInv, T0 + 1_000).available).toBe(false);
    // ...but once it has burnt out the old fuel no longer occupies the slot.
    expect(actionAvailability('add_fuel', first.artifact, stickInv, later).available).toBe(true);
    const swapped = applyArtifactAction(first.artifact, stickInv, 'add_fuel', later, { actorPeerId: actor() });
    expect(swapped.ok).toBe(true);
    expect(swapped.artifact.production?.fuel).toEqual({ itemId: 'stick', qty: 1 });
    expect(swapped.artifact.production?.burningUntil).toBe(later + 12_000);
  });

  test('a stale expired stack is re-fillable and a legacy save settles lazily on read', () => {
    const legacy: SemanticArtifact = { ...campfire(), production: { fuel: { itemId: 'timber', qty: 3 }, burningUntil: T0 } };
    expect(artifactProductionView(legacy, T0 - 1).fuel).toEqual({ itemId: 'timber', qty: 1 });
    expect(artifactProductionView(legacy, T0 + 1).fuel).toBeNull();
    const refuelled = applyArtifactAction(legacy, inv(), 'add_fuel', T0 + 5_000, { actorPeerId: actor() });
    expect(refuelled.ok).toBe(true);
    expect(refuelled.artifact.production?.fuel).toEqual({ itemId: 'timber', qty: 1 });
    expect(refuelled.artifact.production?.burningUntil).toBe(T0 + 35_000);
  });
});
