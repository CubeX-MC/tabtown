import { describe, expect, it } from 'vitest';
import { addSlotToInventory, emptyInventory } from '../packages/core/src/protocol/items';
import { silentWorkFallback } from '../packages/core/src/agent/affordances';
import { clipAtSentence } from '../packages/core/src/thinking';
import { pickReviveItem, reviveFailureText } from '../src/app/reviveItem';
import type { SemanticArtifact } from '../src/types/protocol';
import { decideMcRmbAction } from '../src/world/controls/mouseControls';
import { resolveCrosshairTarget, type CrosshairTarget } from '../src/world/crosshairTarget';

const base = {
  leadingHaulId: null,
  isSeated: false,
  inventory: emptyInventory(8),
  hp: 100,
  hunger: 100,
  canPlant: false,
  playerPos: { x: 0, z: 0 },
};

const art = (over: Partial<SemanticArtifact>): SemanticArtifact => ({
  artifactId: 'a1', name: 'thing', parentKind: 'chunk_ground', parentId: '0_0', pos: { x: 0, y: 0, z: -2 },
  creatorPeerId: 'o', holderPeerId: 'o', stateText: '', createdAt: 0, lastMutatedAt: 0,
  ...over,
} as SemanticArtifact);

const aimed = (artifact: SemanticArtifact): CrosshairTarget => ({ kind: 'artifact', id: artifact.artifactId, artifact, dist: 2 });

describe('v4.02 crosshair is the only authority in 3d/1p', () => {
  it('does nothing when the crosshair hits nothing actionable', () => {
    expect(decideMcRmbAction({ ...base, target: null })).toEqual({ type: 'noop' });
    expect(decideMcRmbAction({ ...base, target: aimed(art({ propKind: 'fence' })) })).toEqual({ type: 'noop' });
  });

  it('still plants a held seed on bare ground', () => {
    expect(decideMcRmbAction({ ...base, target: null, canPlant: true })).toEqual({ type: 'fallback_interact' });
  });

  it('sits on the aimed bench or indoor seat, not the one nearest the feet', () => {
    expect(decideMcRmbAction({ ...base, target: aimed(art({ propKind: 'bench' })) }))
      .toEqual({ type: 'sit', at: { x: 0, y: 0, z: -2 } });
    expect(decideMcRmbAction({ ...base, target: { kind: 'spot', key: 'seat', id: null, pos: { x: 1, z: 2 }, dist: 1 } }))
      .toEqual({ type: 'sit', at: { x: 1, z: 2 } });
  });

  it('gathers the aimed resource node', () => {
    const node = { nodeId: 'n1', itemId: 'timber', pos: { x: 0, y: 0, z: -1 }, yieldQty: 1 } as never;
    expect(decideMcRmbAction({ ...base, target: { kind: 'node', id: 'n1', node, dist: 1 } }))
      .toEqual({ type: 'gather_node', nodeId: 'n1' });
  });

  it.each([['board', 'bulletin'], ['bell', 'bell'], ['stall', 'turing'], ['notebox', 'notebox']])(
    'opens the aimed %s', (propKind, key) => {
      expect(decideMcRmbAction({ ...base, target: aimed(art({ propKind: propKind as never })) }))
        .toEqual({ type: 'use_nearby', key, id: null });
    });

  it('resolves and uses an aimed spot that has no mesh of its own, such as a sign', () => {
    const target = resolveCrosshairTarget({
      ray: { origin: { x: 0, y: 1, z: 0 }, direction: { x: 0, y: 0, z: -1 } },
      playerPos: { x: 0, y: 0, z: 0 },
      artifacts: [], actors: [], crops: [], animals: [],
      spots: [{ key: 'sign', id: 's1', x: 0, z: -2, reach: 3 }],
    });
    expect(target).toMatchObject({ kind: 'spot', key: 'sign', id: 's1' });
    expect(decideMcRmbAction({ ...base, target })).toEqual({ type: 'use_nearby', key: 'sign', id: 's1' });
  });
});

describe('v4.02 revive guidance', () => {
  const withItems = (...ids: Array<'timber' | 'bandage' | 'bread'>) =>
    ids.reduce((inv, itemId) => addSlotToInventory(inv, { kind: 'item', itemId, qty: 1 }).inventory, emptyInventory(8));

  it('takes a bandage from the backpack while holding something else', () => {
    expect(pickReviveItem(withItems('timber', 'bandage'))).toBe('bandage');
  });

  it('prefers the held revive item, then a bandage', () => {
    expect(pickReviveItem(withItems('bread', 'bandage'))).toBe('bread');
    expect(pickReviveItem(withItems('timber', 'bread', 'bandage'))).toBe('bandage');
    expect(pickReviveItem(withItems('timber'))).toBeUndefined();
  });

  it('says what to do for every rejection', () => {
    const errors = ['too_far', 'invalid_revive_item', 'rescuer_downed', 'target_not_downed', 'self_revive'];
    const texts = errors.map(reviveFailureText);
    expect(new Set(texts).size).toBe(errors.length);
    expect(texts.join()).not.toContain('现在救不了');
    expect(reviveFailureText('invalid_revive_item')).toContain('绷带');
    expect(reviveFailureText('invalid_revive_item')).toContain('E');
  });
});

describe('v4.02 daemon companions eat what they carry', () => {
  it('eats before wandering when the model gives no usable choice', () => {
    const options = [{ kind: 'read_sign' as const }, { kind: 'consume_item' as const }, { kind: 'wander' as const }];
    expect(silentWorkFallback(options)?.kind).toBe('consume_item');
    expect(silentWorkFallback([{ kind: 'consume_item' as const, available: false }, { kind: 'wander' as const }])?.kind).toBe('wander');
  });
});

describe('v4.02 thought traces are not cut mid-sentence', () => {
  const long = '先看看长椅。'.repeat(60);

  it('ends on a sentence boundary within the limit', () => {
    const cut = clipAtSentence(long, 280);
    expect(cut.length).toBeLessThanOrEqual(280);
    expect(cut.endsWith('。')).toBe(true);
    expect(clipAtSentence('短句。', 280)).toBe('短句。');
    const en = clipAtSentence(`Check the 3.5 m bench. ${'Then walk over there. '.repeat(30)}`, 280);
    expect(en.endsWith('there.')).toBe(true);
  });

  it('marks text that has no boundary to cut at', () => {
    expect(clipAtSentence('长'.repeat(300), 280)).toBe(`${'长'.repeat(279)}…`);
  });
});
