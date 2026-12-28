import { describe, expect, test } from 'vitest';
import { createSigner, emptyInventory, addSlotToInventory, generateSecretKeyHex } from '../packages/core/src/index';
import { extractThinking, stripThinking } from '../src/agent/thinking';
import { translateSpatialContext } from '../src/agent/spatialTranslator';
import { buildAffordancePrompt } from '../src/agent/prompt';

describe('v2.5 Phase B: thinking export & small-model spatial perception translator', () => {
  test('src/agent/thinking.ts re-exports extractThinking and guards truncated CoT', () => {
    expect(extractThinking('<think>a</think>ok')).toEqual({ thought: 'a', answer: 'ok' });
    expect(stripThinking('hello <think>cut off')).toBe('hello');
  });

  test('translates raw clusters into [Place A/B/C], caps Top 3 / Top 4, hides clusterId & enclosureRatio', () => {
    const peer = createSigner(generateSecretKeyHex()).peerId;
    const clusters = Array.from({ length: 5 }, (_, i) => ({
      clusterId: `vox_0_0_${10 + i * 6}_0_10`,
      bounds: { minX: 10 + i * 6, minY: 0, minZ: 10, maxX: 15 + i * 6, maxY: 3, maxZ: 14 },
      voxelCount: 60,
      footprint: { width: 6, depth: 5, height: 4 },
      enclosureRatio: 0.86,
      hasRoof: true,
      openings: ['south'],
      materialMix: { timber_plank: 40, cut_stone: 20 },
      recentBuilders: [peer],
      insideContainerIds: i === 0 ? ['c-locked'] : [],
      insideArtifactIds: [],
      subjectiveNames: i === 0
        ? [{ label: 'East Gate Depot', weight: 1, count: 1 }, { label: 'Raider Den', weight: 0.2, count: 2 }]
        : [],
    }));
    const groundItems = Array.from({ length: 7 }, (_, i) => ({
      id: `g${i}`,
      chunk: '0_0' as const,
      pos: { x: 1 + i, y: 0, z: 0 },
      slot: { kind: 'item' as const, itemId: 'timber' as const, qty: 2 },
      droppedByPeerId: peer,
      createdAt: i,
    }));

    let inv = emptyInventory();
    inv = addSlotToInventory(inv, { kind: 'item', itemId: 'timber', qty: 8 }).inventory;
    inv = addSlotToInventory(inv, { kind: 'item', itemId: 'stone', qty: 5 }).inventory;

    const translated = translateSpatialContext({
      pos: { x: -20, z: -20 },
      chunkOrigin: { x: -32, z: -32 },
      clusters,
      groundItems,
      resourceNodes: [{ nodeId: 'n1', chunk: '0_0', itemId: 'timber', pos: { x: -18, y: 0, z: -20 }, yieldQty: 2 }],
      inventory: inv,
      containerLockedIds: new Set(['c-locked']),
    });

    // Strict pruning caps
    expect(translated.places).toHaveLength(3);
    expect(translated.groundSummary).toHaveLength(4);
    expect(translated.places[0]!.handle).toBe('[Place A]');
    expect(translated.places[0]!.summary).toContain('"East Gate Depot"');
    expect(translated.places[0]!.summary).toContain('(some call it "Raider Den")');
    expect(translated.places[0]!.summary).toContain('locked crate');
    expect(translated.places[1]!.summary).toContain('unnamed');

    // NEVER leak raw internal clusterId or enclosureRatio into small-model prompts
    expect(translated.promptText).not.toContain('vox_0_0_');
    expect(translated.promptText).not.toContain('enclosureRatio');
    expect(translated.promptText).not.toContain('0.86');

    // Inventory-aware scaffolding hints
    expect(translated.hints.some((h) => h.label.includes('Gather nearby timber (backpack: 8/24)'))).toBe(true);
    expect(translated.hints.some((h) => h.label.includes('Patch gap in [Place A] wall (uses 4 stone)'))).toBe(true);
    expect(translated.hints.some((h) => h.label.includes('Suggest a name for [Place B]'))).toBe(true);

    // Rich inventory switches to Egocentric shelter macro
    const richInv = addSlotToInventory(inv, { kind: 'item', itemId: 'timber', qty: 16 }).inventory;
    const richOut = translateSpatialContext({
      pos: { x: -20, z: -20 },
      chunkOrigin: { x: -32, z: -32 },
      clusters,
      groundItems,
      resourceNodes: [],
      inventory: richInv,
    });
    expect(richOut.hints.some((h) => h.label.includes('Build a 4×4 timber shelter ahead (uses 24 timber)'))).toBe(true);

    // Verify prompt assembly injects spatialSummary cleanly without raw IDs
    const msgs = buildAffordancePrompt(
      {
        agentId: 'a1', name: 'Bot', kind: 'agent', persona: 'curious', pos: { x: 0, y: 0, z: 0 }, home: { x: 0, z: 0 },
        isMoving: false, isTownSquare: true, nearby: [], heard: [], notes: [], questions: [], knowledge: [],
        chunk: '0_0', furniture: [], ruins: [], isHushed: false, activity: 'explore', timeLabel: '12:00', weatherLabel: 'sunny',
        spatialSummary: translated.promptText,
      },
      [],
      [{ index: 0, kind: 'wander', label: 'walk' }],
    );
    expect(msgs[1]!.content).toContain('[Place A]');
    expect(msgs[1]!.content).not.toContain('vox_0_0_');
  });
});
