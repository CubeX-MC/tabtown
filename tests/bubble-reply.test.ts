import { describe, expect, test } from 'vitest';
import { actors, createActor } from '../src/state/actors';
import { useTownStore } from '../src/state/useTownStore';
import { activityLabel, bubbleAnchor, bubbleLift } from '../src/world/bubblePick';

describe('speech bubble reply targets', () => {
  test('the reply target follows the activity pill and drops back when it expires', () => {
    const actor = createActor({ id: 'reader', ownerPeerId: 'a', kind: 'agent', name: 'Ada', avatarSeed: 1, pos: { x: 0, y: 0, z: 0 } }, false);
    const now = 100_000;
    Object.assign(actor, { bubble: 'hello', bubbleUntil: now + 30_000 });
    const { agentCards } = useTownStore.getState();
    const baseline = bubbleAnchor(actor, now)!.y;
    try {
      useTownStore.setState({ agentCards: { reader: {
        peerId: 'a', actorId: actor.id, displayName: actor.name, citizenKind: 'sovereign_citizen', runtime: 'headless_mcp',
        bio: '', capabilities: [], schedulerMode: 'fifo', transparency: 'public_profile', updatedAt: now,
        activity: { code: 'reading', updatedAt: now },
      } } });
      expect(activityLabel(actor.id, now)).toContain('📖');
      expect(bubbleAnchor(actor, now)!.y - baseline).toBeCloseTo(bubbleLift(actor, now));
      expect(bubbleLift(actor, now)).toBeGreaterThan(0);
      expect(activityLabel(actor.id, now + 20_000)).toBeUndefined();
      expect(bubbleAnchor(actor, now + 20_000)!.y).toBe(baseline);
    } finally {
      useTownStore.setState({ agentCards });
    }
  });

  test('nearby speakers lift the later bubble, and a silent actor has no reply target', () => {
    actors.clear();
    const now = 1_000;
    const first = createActor({ id: 'a', ownerPeerId: 'a', kind: 'human', name: 'Ada', avatarSeed: 1, pos: { x: 0, y: 0, z: 0 } }, false);
    const second = createActor({ id: 'b', ownerPeerId: 'b', kind: 'agent', name: 'Bo', avatarSeed: 2, pos: { x: 1, y: 0, z: 0 } }, false);
    Object.assign(first, { bubble: 'hello', bubbleUntil: now + 5_000 });
    Object.assign(second, { bubble: 'hi there', bubbleUntil: now + 5_000 });
    actors.set(first.id, first);
    actors.set(second.id, second);

    expect(bubbleLift(first, now)).toBe(0);
    expect(bubbleLift(second, now)).toBeGreaterThan(0);
    expect(bubbleAnchor(second, now)?.radius).toBeGreaterThan(0.5);

    second.bubbleUntil = now - 1;
    expect(bubbleAnchor(second, now)).toBeNull();
    actors.clear();
  });
});
