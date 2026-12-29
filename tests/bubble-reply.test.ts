import { describe, expect, test } from 'vitest';
import { actors, createActor } from '../src/state/actors';
import { bubbleAnchor, bubbleLift } from '../src/world/bubblePick';

describe('speech bubble reply targets', () => {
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
