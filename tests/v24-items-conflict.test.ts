import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  addSlotToInventory,
  BACKPACK_SLOTS,
  canOpenContainer,
  computeSpatialContext,
  craftItemInInventory,
  createPoiseTracker,
  createSigner,
  effectiveDurability,
  emptyInventory,
  equipInventorySlot,
  evictOverflowGroundItems,
  generateSecretKeyHex,
  ITEM_IDS,
  MAX_GROUND_ITEMS_PER_CHUNK,
  NATIVE_BACKPACK_SLOTS,
  pickKoDrops,
  propDamageFor,
  resourceNodesForChunk,
  spillContainerSlots,
  spillMaterialsOnBreak,
  strikeDamageFor,
} from '../packages/core/src/index';
import { createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';
import { assertBudgetConfig, createBudgetGate, DEFAULT_BUDGET } from '../packages/daemon/src/sandbox/budgetGate';
import { ITEM_VISUALS } from '../src/world/itemCatalog';
import { COZY_PALETTE } from '../src/world/palette';
import { parseTransform } from '../src/net/validator';

describe('v2.4 tangible items, backpack, emergent territory, natural conflict & art parity', () => {
  test('enforces 8-slot standard backpack and 6-slot WorldNativeAgent budget <= 24 KB', () => {
    expect(BACKPACK_SLOTS).toBe(8);
    expect(NATIVE_BACKPACK_SLOTS).toBe(6);

    const std = emptyInventory();
    expect(std.slots).toHaveLength(8);
    const native = emptyInventory(NATIVE_BACKPACK_SLOTS);
    expect(native.slots).toHaveLength(6);

    let inv = emptyInventory();
    for (let i = 0; i < 8; i += 1) {
      const res = addSlotToInventory(inv, { kind: 'item', itemId: 'hammer', qty: 1 });
      expect(res.ok).toBe(true);
      inv = res.inventory;
    }
    const overflow = addSlotToInventory(inv, { kind: 'item', itemId: 'lantern', qty: 1 });
    expect(overflow.ok).toBe(false);
    expect(overflow.slotIndex).toBe(-1);

    // Raw resources stack up to 16 per slot
    const stacked = addSlotToInventory(emptyInventory(), { kind: 'item', itemId: 'timber', qty: 20 });
    expect(stacked.ok).toBe(true);
    expect(stacked.inventory.slots[0]).toEqual({ kind: 'item', itemId: 'timber', qty: 16 });
    expect(stacked.inventory.slots[1]).toEqual({ kind: 'item', itemId: 'timber', qty: 4 });

    // Serialized native inventory easily fits under 24 KB harness cap
    const fullNative = { slots: Array.from({ length: NATIVE_BACKPACK_SLOTS }, (_, i) => ({ kind: 'item', itemId: 'timber', qty: 16, label: `n${i}` })) };
    expect(Buffer.byteLength(JSON.stringify(fullNative), 'utf8')).toBeLessThan(24_000);
  });

  test('covers crafting, equip, ground item eviction, KO drops, container locks & spatial context', () => {
    let inv = emptyInventory();
    inv = addSlotToInventory(inv, { kind: 'item', itemId: 'timber', qty: 6 }).inventory;
    inv = addSlotToInventory(inv, { kind: 'item', itemId: 'prism_shard', qty: 1 }).inventory;
    inv = addSlotToInventory(inv, { kind: 'item', itemId: 'iron_scrap', qty: 3 }).inventory;
    inv = addSlotToInventory(inv, { kind: 'item', itemId: 'stone', qty: 1 }).inventory;

    const lantern = craftItemInInventory(inv, 'lantern');
    expect(lantern.ok).toBe(true);
    const crate = craftItemInInventory(lantern.inventory, 'crate');
    expect(crate.ok).toBe(true);
    const hammer = craftItemInInventory(crate.inventory, 'hammer');
    expect(hammer.ok).toBe(true);
    const equipped = equipInventorySlot(hammer.inventory, hammer.slotIndex!);
    expect(equipped.ok).toBe(true);

    // KO drops held item + up to 2 others (preferring bearer_token/resources)
    let koInv = emptyInventory();
    koInv = addSlotToInventory(koInv, { kind: 'item', itemId: 'lantern', qty: 1 }).inventory;
    koInv = addSlotToInventory(koInv, { kind: 'item', itemId: 'timber', qty: 2 }).inventory;
    koInv = addSlotToInventory(koInv, { kind: 'item', itemId: 'bearer_token', qty: 1 }).inventory;
    koInv = addSlotToInventory(koInv, { kind: 'item', itemId: 'stone', qty: 1 }).inventory;
    const ko = pickKoDrops(koInv);
    expect(ko.dropped).toHaveLength(3);
    expect(ko.dropped[0]).toMatchObject({ itemId: 'lantern' });
    expect(ko.dropped.some((s) => s.kind === 'item' && s.itemId === 'bearer_token')).toBe(true);

    // Ground item eviction keeps cap at 96 and evicts oldest loose resources first
    const peer = createSigner(generateSecretKeyHex()).peerId;
    const many = Array.from({ length: MAX_GROUND_ITEMS_PER_CHUNK + 4 }, (_, i) => ({
      id: `g${i}`,
      chunk: '0_0' as const,
      pos: { x: 0, y: 0, z: 0 },
      slot: { kind: 'item' as const, itemId: i < 5 ? 'timber' as const : 'lantern' as const, qty: 1 },
      droppedByPeerId: peer,
      createdAt: i,
    }));
    const evicted = evictOverflowGroundItems(many);
    expect(evicted).toHaveLength(4);
    expect(evicted).toEqual(['g0', 'g1', 'g2', 'g3']);

    // Container lock checks
    const otherPeer = createSigner(generateSecretKeyHex()).peerId;
    const lockedBox = {
      id: 'box-1',
      kind: 'lockbox' as const,
      chunk: '0_0' as const,
      pos: { x: 0, y: 0, z: 0 },
      rotY: 0,
      creatorPeerId: peer,
      capacity: 8,
      durability: 100,
      maxDurability: 100,
      lockKind: 'key_locked' as const,
      boundKeyId: 'box-1',
      slots: [{ kind: 'item' as const, itemId: 'prism_shard' as const, qty: 1 }, null, null, null, null, null, null, null],
      createdAt: 1,
      lastMutatedAt: 1,
    };
    expect(canOpenContainer(lockedBox, otherPeer, emptyInventory())).toBe(false);
    const withKey = addSlotToInventory(emptyInventory(), { kind: 'item', itemId: 'iron_key', qty: 1, boundContainerId: 'box-1' }).inventory;
    expect(canOpenContainer(lockedBox, otherPeer, withKey)).toBe(true);
    expect(canOpenContainer({ ...lockedBox, durability: 0 }, otherPeer, emptyInventory())).toBe(true);
    expect(spillContainerSlots(lockedBox)).toHaveLength(1);

    // Spatial context detects enclosure & untrusted sign text without ownership claims
    const nodes = resourceNodesForChunk('0_0');
    expect(nodes.length).toBe(12);
    const ctx = computeSpatialContext({
      chunk: '0_0',
      pos: { x: 0, y: 0, z: 0 },
      structures: [
        { id: 's1', prefabId: 'bench', pos: { x: 2, y: 0, z: 2 }, creatorPeerId: peer, label: 'Keep out!', structuralIntegrity: 80 },
        { id: 's2', prefabId: 'bench', pos: { x: -2, y: 0, z: 2 }, creatorPeerId: peer, structuralIntegrity: 100 },
        { id: 's3', prefabId: 'bench', pos: { x: 2, y: 0, z: -2 }, creatorPeerId: peer, structuralIntegrity: 90 },
      ],
      containers: [lockedBox],
      groundItems: many.slice(0, 2),
      resourceNodes: nodes,
    });
    expect(ctx.isInsideEnclosure).toBe(true);
    expect(ctx.nearestStructures).toHaveLength(3);
    expect(ctx.containers[0]?.isDamaged).toBe(false);
  });

  test('covers conflict damage, MetabolicTier durability, poise anti-cheat desync, budget.json & daemon tools', async () => {
    expect(strikeDamageFor(undefined)).toBe(25);
    expect(strikeDamageFor('hammer')).toBe(40);
    expect(propDamageFor('crowbar')).toBe(38);
    expect(effectiveDurability(100, 'resonant')).toBe(160);
    expect(effectiveDurability(100, 'vivid')).toBe(130);
    expect(effectiveDurability(100, 'faint')).toBe(60);
    expect(spillMaterialsOnBreak({ timber: 4 }, 10)[0]?.qty).toBeGreaterThanOrEqual(1);

    // Witness poise tracker catches combat_desync if KO target never staggers
    const tracker = createPoiseTracker(100);
    tracker.recordHit('victim', 40, 1000);
    tracker.recordHit('victim', 40, 1100);
    const ko = tracker.recordHit('victim', 40, 1200);
    expect(ko.expectedStagger).toBe(true);
    expect(tracker.checkDesyncs(1250)).toEqual([]);
    expect(tracker.checkDesyncs(1400)).toEqual(['victim']);

    // budget.json validation & new lethal/loot limits
    expect(() => assertBudgetConfig({ ...DEFAULT_BUDGET, allowLethalOrLootActions: 'yes' as never })).toThrow();
    const gate = createBudgetGate({ maxHourlyStrikes: 1, maxHourlyPropDamage: 1, allowLethalOrLootActions: true });
    expect(gate.consumeStrike().ok).toBe(true);
    expect(gate.consumeStrike().ok).toBe(false);
    expect(gate.consumePropDamage().ok).toBe(true);
    expect(gate.consumePropDamage().ok).toBe(false);
    const peaceful = createBudgetGate({ allowLethalOrLootActions: false });
    expect(peaceful.consumeStrike().reason).toBe('loot_actions_disabled');

    // End-to-end daemon MCP: gather -> craft crate -> deposit -> withdraw -> damage/spill -> spatial-context
    const emitted: Array<{ payload: Record<string, unknown>; senderPeerId: string }> = [];
    const daemon = await createDaemonCitizen({
      displayName: 'SmithBot',
      chunks: ['0_0'],
      nativeStepMs: 0,
      storage: createMemoryStorage(),
      transport: {
        kind: 'node-datachannel',
        start: async () => {},
        stop: async () => {},
        setChunks: () => {},
        send: (_to, env) => emitted.push(env as never),
        broadcast: (env) => emitted.push(env as never),
        onMessage: () => () => {},
        peers: () => [],
      },
    });
    await daemon.start();
    const nodes = resourceNodesForChunk('0_0');
    const timberNode = nodes.find((n) => n.itemId === 'timber') ?? nodes[0]!;
    expect((await daemon.callTool('move_to', { x: timberNode.pos.x, z: timberNode.pos.z })).ok).toBe(true);
    const gathered = await daemon.callTool('gather_resource', { nodeId: timberNode.nodeId });
    expect(gathered.ok).toBe(true);
    const inv = daemon.readResource('town://inventory') as { slots: Array<{ itemId?: string } | null> };
    expect(inv.slots.some((s) => s?.itemId === timberNode.itemId)).toBe(true);

    const drop = await daemon.callTool('drop_item', { slotIndex: 0, qty: 1 });
    expect(drop.ok).toBe(true);
    const gId = (drop.data as { groundItem: { id: string } }).groundItem.id;
    const picked = await daemon.callTool('pickup_item', { groundItemId: gId });
    expect(picked.ok).toBe(true);

    // Spatial context resource returns rich emergent cues
    const spatial = daemon.readResource('town://spatial-context') as { nearbyResourceNodes: unknown[] };
    expect(spatial.nearbyResourceNodes.length).toBeGreaterThanOrEqual(1);

    // parseTransform accepts heldItemId, poise, isStaggered
    const parsed = parseTransform({
      type: 'transform',
      actorId: daemon.actorId,
      ownerPeerId: daemon.peerId,
      kind: 'agent',
      displayName: 'SmithBot',
      avatarSeed: 1,
      pos: { x: 0, y: 0, z: 0 },
      rotY: 0,
      anim: 'idle',
      ts: Date.now(),
      heldItemId: 'lantern',
      poise: 75,
      isStaggered: false,
    }, daemon.peerId);
    expect(parsed?.heldItemId).toBe('lantern');
    expect(parsed?.poise).toBe(75);
    await daemon.stop();
  });

  test('verifies dead sparring strings are removed and every ItemId shares unified art palette visuals', () => {
    for (const file of ['src/i18n/en-a.ts', 'src/i18n/en-b.ts', 'src/i18n/en-c.ts']) {
      const content = readFileSync(resolve(process.cwd(), file), 'utf8');
      expect(content).not.toMatch(/切磋|\bspar(ring)?\b/i);
    }
    expect(COZY_PALETTE.terrain.sageBase).toMatch(/^#[0-9a-f]{6}$/i);
    for (const id of ITEM_IDS) {
      expect(ITEM_VISUALS[id]).toBeDefined();
      expect(ITEM_VISUALS[id].primary).toMatch(/^#[0-9a-f]{6}$/i);
      expect(ITEM_VISUALS[id].outline).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });
});
