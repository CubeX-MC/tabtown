import { describe, expect, test } from 'vitest';
import {
  actionAvailability,
  applyArtifactAction,
  createSigner,
  generateSecretKeyHex,
  validateAndCreateArtifact,
  type ActorInventory,
  type SemanticArtifact,
} from '../packages/core/src/index';

const NOW = 1_000_000;
const actor = () => createSigner(generateSecretKeyHex()).peerId;
const crate = (): SemanticArtifact => {
  const signer = createSigner(generateSecretKeyHex());
  const created = validateAndCreateArtifact({
    artifactId: 'crate-1', name: 'Crate', parentKind: 'chunk_ground', parentId: '0_0', pos: { x: 0, y: 0, z: 8 },
    creatorPeerId: signer.peerId, stateText: 'empty', accessRule: 'public', traits: ['container'], now: NOW,
  }, []);
  if (!created.ok) throw new Error(created.error);
  return created.artifact;
};
const inv = (slots: ActorInventory['slots']): ActorInventory => ({ capacity: 8, heldSlot: 0, slots: [...slots, ...Array(8 - slots.length).fill(null)] });

describe('#46 container store_item is lossless', () => {
  test('mixed backpack: bound key stays, the plain key is the one stored', () => {
    const bound = { kind: 'item' as const, itemId: 'iron_key' as const, qty: 1, boundContainerId: 'chest-9' };
    const plain = { kind: 'item' as const, itemId: 'iron_key' as const, qty: 1 };
    const res = applyArtifactAction(crate(), inv([bound, plain]), 'store_item', NOW, { actorPeerId: actor() });
    expect(res.ok).toBe(true);
    expect(res.inventory.slots[0]).toEqual(bound);
    expect(res.inventory.slots[1]).toBeNull();
    expect(res.artifact.production?.contents).toEqual([{ itemId: 'iron_key', qty: 1 }]);
  });

  test('only a bound key: availability and execution agree, nothing changes', () => {
    const bound = { kind: 'item' as const, itemId: 'iron_key' as const, qty: 1, boundContainerId: 'chest-9' };
    const backpack = inv([bound]);
    const art = crate();
    expect(actionAvailability('store_item', art, backpack, NOW).available).toBe(false);
    const res = applyArtifactAction(art, backpack, 'store_item', NOW, { actorPeerId: actor() });
    expect(res.ok).toBe(false);
    expect(res.inventory).toBe(backpack);
    expect(res.artifact).toBe(art);
  });

  test('claim-ref, labelled and relic slots are preserved; stacks decrement only the chosen slot', () => {
    const token = { kind: 'item' as const, itemId: 'bearer_token' as const, qty: 1, claimRef: 'c1' };
    const labelled = { kind: 'item' as const, itemId: 'timber' as const, qty: 3, label: 'mine' };
    const wheat = { kind: 'item' as const, itemId: 'wheat' as const, qty: 2 };
    const res = applyArtifactAction(crate(), inv([token, labelled, wheat]), 'store_item', NOW, { actorPeerId: actor() });
    expect(res.ok).toBe(true);
    expect(res.inventory.slots[0]).toEqual(token);
    expect(res.inventory.slots[1]).toEqual(labelled);
    expect(res.inventory.slots[2]).toEqual({ kind: 'item', itemId: 'wheat', qty: 1 });
  });
});
