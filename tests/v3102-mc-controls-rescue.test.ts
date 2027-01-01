import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { addSlotToInventory, emptyInventory } from '../packages/core/src/protocol/items';
import type { MediaRelicMeta } from '../packages/core/src/protocol/mediaRelic';
import type { SemanticArtifact } from '../src/types/protocol';
import { EN } from '../src/i18n/en';
import { decideMcRmbAction } from '../src/world/controls/mouseControls';
import {
  decideDropKeyAction,
  decideGlobalKeyEAction,
  decideGlobalKeyFAction,
  formatDirectArtifactHint,
  isCustomInspectableArtifact,
  resolveCarriedArtifactPlacement,
} from '../src/world/directActions';

const makeArt = (over: Partial<SemanticArtifact> = {}): SemanticArtifact => ({
  artifactId: 'art_stone',
  name: '路边记事石',
  parentKind: 'chunk_ground',
  parentId: '0_0',
  pos: { x: 0, y: 0, z: -2.0 },
  creatorPeerId: 'alice',
  holderPeerId: 'alice',
  stateText: '今晚广场有琴声',
  accessRule: 'public',
  portable: false,
  createdAt: 0,
  lastMutatedAt: 0,
  lastWitnessedAt: 0,
  recentWitnesses: [],
  historyTail: [],
  physics: {
    massKg: 28,
    hardness: 2.5,
    durability: 100,
    maxDurability: 100,
    footprintRadiusM: 0.7,
  },
  ...over,
});

const makeRelic = (id = 'rel_1'): MediaRelicMeta => ({
  id,
  chunkKey: '0_0',
  x: 0,
  z: 0,
  title: 'Old Note',
  kind: 'text',
  form: 'book',
  ext: 'md',
  byteLength: 120,
  authorId: 'me',
  authorName: 'Me',
  createdAt: 1,
  lastTouchedAt: 1,
});

describe('Part 1: RMB inspect on custom / agent-placed SemanticArtifacts', () => {
  it('enables RMB inspect and [右键] 查看 hint for custom artifacts, hiding [Del] for non-owners', () => {
    const stone = makeArt({ artifactId: 'custom_note_stone', name: '路边记事石', creatorPeerId: 'alice', holderPeerId: 'alice' });
    const ownedTotem = makeArt({
      artifactId: 'custom_totem',
      name: '小图腾',
      creatorPeerId: 'me',
      holderPeerId: 'me',
      microGeo: { version: 1, parts: [{ kind: 'box', pos: [0, 0.3, 0], rot: [0, 0, 0], scale: [0.3, 0.6, 0.3], color: 1, finish: 0 }] },
    });

    expect(isCustomInspectableArtifact(stone)).toBe(true);
    expect(isCustomInspectableArtifact(ownedTotem)).toBe(true);

    expect(decideMcRmbAction({
      leadingHaulId: null,
      isSeated: false,
      target: { kind: 'artifact', id: stone.artifactId, artifact: stone, dist: 2 },
      inventory: emptyInventory(8),
      hp: 100,
      hunger: 100,
      hasNearby: true,
      playerPos: { x: 0, z: 0 },
      peerId: 'me',
    })).toEqual({ type: 'inspect_artifact', artifactId: stone.artifactId });

    expect(formatDirectArtifactHint({
      artifact: stone,
      title: '路边记事石',
      inventory: emptyInventory(8),
      activeHauls: [],
      peerId: 'me',
    })).toBe('路边记事石 (28kg) · [右键] 查看 · [G] 搬运 · [左键] 敲击');

    expect(formatDirectArtifactHint({
      artifact: ownedTotem,
      title: '小图腾',
      inventory: emptyInventory(8),
      activeHauls: [],
      peerId: 'me',
    })).toBe('小图腾 (28kg) · [右键] 查看 · [G] 搬运 · [左键] 敲击 · [Del] 拆除');
  });

  it('keeps structural buildings and decorative fences/planters RMB-silent unless damaged + repair material', () => {
    const building = makeArt({
      artifactId: 'bldg_0_0:b2:library',
      buildingKind: 'library',
      physics: { massKg: 28000, hardness: 3.8, durability: 7000, maxDurability: 7200, footprintRadiusM: 6 },
    });
    const fence = makeArt({ artifactId: 'fence_1', propKind: 'fence' });
    const planter = makeArt({ artifactId: 'planter_1', propKind: 'planter' });

    expect(isCustomInspectableArtifact(building)).toBe(false);
    expect(isCustomInspectableArtifact(fence)).toBe(false);
    expect(isCustomInspectableArtifact(planter)).toBe(false);

    expect(decideMcRmbAction({
      leadingHaulId: null,
      isSeated: false,
      target: { kind: 'artifact', id: building.artifactId, artifact: building, dist: 2 },
      inventory: emptyInventory(8),
      hp: 100,
      hunger: 100,
      hasNearby: false,
      playerPos: { x: 0, z: 0 },
      peerId: 'me',
    })).toEqual({ type: 'noop' });

    const timberInv = addSlotToInventory(emptyInventory(8), { kind: 'item', itemId: 'timber', qty: 1 }).inventory;
    expect(decideMcRmbAction({
      leadingHaulId: null,
      isSeated: false,
      target: { kind: 'artifact', id: building.artifactId, artifact: building, dist: 2 },
      inventory: timberInv,
      hp: 100,
      hunger: 100,
      hasNearby: false,
      playerPos: { x: 0, z: 0 },
      peerId: 'me',
    })).toEqual({ type: 'repair_artifact', artifactId: building.artifactId, itemId: 'timber' });
  });
});

describe('Part 2: Carried 3D artifact placement & zombie-slot recovery', () => {
  it('places valid carried artifacts and forces legacy non-portable stuck furniture safely to ground', () => {
    const portableCup = makeArt({
      artifactId: 'cup_1',
      name: 'Clay Cup',
      parentKind: 'actor_inventory',
      parentId: 'me',
      pos: undefined,
      portable: true,
    });
    const stuckEasel = makeArt({
      artifactId: 'sv_0_0_painting_easel',
      name: 'Painting Easel',
      catalogId: 'painting_easel',
      parentKind: 'actor_inventory',
      parentId: 'me',
      pos: undefined,
      portable: false,
    });

    expect(resolveCarriedArtifactPlacement({ kind: 'artifact', artifactId: 'cup_1', name: 'Clay Cup' }, [portableCup]))
      .toEqual({ type: 'place_ground', artifact: portableCup, useLegacyForceGround: false });

    expect(resolveCarriedArtifactPlacement({ kind: 'artifact', artifactId: 'sv_0_0_painting_easel', name: 'Painting Easel' }, [stuckEasel]))
      .toEqual({ type: 'place_ground', artifact: stuckEasel, useLegacyForceGround: true });
  });

  it('clears orphaned, dismantled, or already-grounded zombie 3D slots without crashing', () => {
    const slot = { kind: 'artifact' as const, artifactId: 'gone_1', name: 'Ghost' };
    expect(resolveCarriedArtifactPlacement(slot, [])).toEqual({ type: 'clear_orphan', reason: 'missing' });

    const dismantled = makeArt({ artifactId: 'gone_1', parentKind: 'actor_inventory', dismantled: true });
    expect(resolveCarriedArtifactPlacement(slot, [dismantled])).toEqual({ type: 'clear_orphan', reason: 'dismantled' });

    const grounded = makeArt({ artifactId: 'gone_1', parentKind: 'chunk_ground', pos: { x: 1, y: 0, z: 1 } });
    expect(resolveCarriedArtifactPlacement(slot, [grounded])).toEqual({ type: 'clear_orphan', reason: 'already_grounded' });

    expect(resolveCarriedArtifactPlacement(null, [])).toEqual({ type: 'not_artifact' });
  });

  it('allows RMB on clear ground within 4m to place a held carried 3D artifact', () => {
    const inv = addSlotToInventory(emptyInventory(8), { kind: 'artifact', artifactId: 'sv_0_0_painting_easel', name: 'Painting Easel' }).inventory;
    expect(decideMcRmbAction({
      leadingHaulId: null,
      isSeated: false,
      target: null,
      inventory: inv,
      hp: 100,
      hunger: 100,
      hasNearby: false,
      groundHit: { x: 1.5, z: -1.5 },
      playerPos: { x: 0, z: 0 },
    })).toEqual({ type: 'place_held_artifact', slotIndex: 0, x: 1.5, z: -1.5 });
  });
});

describe('Part 3: MC-style Q drop, E Inventory/Craft toggle, and F interact', () => {
  it('Q drops 1 item, Shift+Q drops whole stack, places relics & carried 3D artifacts, and yields while hauling', () => {
    const stackInv = addSlotToInventory(emptyInventory(8), { kind: 'item', itemId: 'timber', qty: 5 }).inventory;
    expect(decideDropKeyAction({ isLeadingHaul: false, isDowned: false, inventory: stackInv, wholeStack: false }))
      .toEqual({ type: 'drop_item', slotIndex: 0, qty: 1 });
    expect(decideDropKeyAction({ isLeadingHaul: false, isDowned: false, inventory: stackInv, wholeStack: true }))
      .toEqual({ type: 'drop_item', slotIndex: 0, qty: 5 });
    expect(decideDropKeyAction({ isLeadingHaul: true, isDowned: false, inventory: stackInv, wholeStack: false }))
      .toEqual({ type: 'noop' });
    expect(decideDropKeyAction({ isLeadingHaul: false, isDowned: true, inventory: stackInv, wholeStack: false }))
      .toEqual({ type: 'noop' });

    const relicInv = addSlotToInventory(emptyInventory(8), { kind: 'item', itemId: 'book_relic', qty: 1, relic: makeRelic() }).inventory;
    expect(decideDropKeyAction({ isLeadingHaul: false, isDowned: false, inventory: relicInv, wholeStack: true }))
      .toEqual({ type: 'place_relic', slotIndex: 0 });

    const artInv = addSlotToInventory(emptyInventory(8), { kind: 'artifact', artifactId: 'easel', name: 'Easel' }).inventory;
    expect(decideDropKeyAction({ isLeadingHaul: false, isDowned: false, inventory: artInv, wholeStack: false }))
      .toEqual({ type: 'place_carried_artifact', slotIndex: 0 });
  });

  it('E toggles Inventory/Craft or finishes active haul; F interacts or snaps 90° while hauling', () => {
    expect(decideGlobalKeyEAction({ isCraftOpen: false, isLeadingHaul: false })).toBe('open_craft');
    expect(decideGlobalKeyEAction({ isCraftOpen: true, isLeadingHaul: false })).toBe('close_craft');
    expect(decideGlobalKeyEAction({ isCraftOpen: false, isLeadingHaul: true })).toBe('finish_haul');

    expect(decideGlobalKeyFAction({ isLeadingHaul: true, hasInteractTarget: true })).toBe('noop_hauling');
    expect(decideGlobalKeyFAction({ isLeadingHaul: false, hasInteractTarget: true })).toBe('interact');
    expect(decideGlobalKeyFAction({ isLeadingHaul: false, hasInteractTarget: false })).toBe('consume_held');
  });

  it('keeps PlayOverlay prompt badge on F, HudOverlay wired to E/Q/F, and EN keys complete', () => {
    const playOverlay = readFileSync(resolve(process.cwd(), 'src/ui/PlayOverlay.tsx'), 'utf8');
    const hud = readFileSync(resolve(process.cwd(), 'src/ui/HudOverlay.tsx'), 'utf8');
    expect(playOverlay).toContain("<kbd>{keyLabel('interact')}</kbd>");
    expect(hud).toContain("decideGlobalKeyEAction");
    expect(hud).toContain("decideGlobalKeyFAction");
    expect(hud).toContain("executeDropHeld");
    for (const key of [
      '背包 / 合成',
      '背包 / 合成（E）',
      '放置',
      '该格不是微雕物件',
      '已清理失效物件槽位',
      '已将「{0}」放回地面',
      '留声机（手持黑胶唱片按 F 或右键播放）',
      '快捷栏第 {0} 格有黑胶唱片，切过去按 F 或右键即可播放',
      '请先在快捷栏选中一张 .mid 黑胶唱片，再按 F 或右键放入播放',
    ]) {
      expect(EN[key], `Missing EN translation for ${key}`).toBeTruthy();
    }
  });
});
