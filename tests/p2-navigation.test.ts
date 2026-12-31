import { describe, expect, test } from 'vitest';
import type { NavPathResult } from '../packages/core/src/agent/pathfinding';
import { advance, NAV_MAX_REPLANS, type Walker } from '../src/app/navigate';
import { moveToward } from '../src/app/movement';

describe('P2.2 bounded route replanning and sliding-window movement progress', () => {
  test('a stuck walker with an existing route replans at most twice with cooldown before giving up', () => {
    const walker: Walker = { actor: { pos: { x: 0, y: 0, z: 4.05 }, rotY: 0 }, route: [{ x: 0, z: 0 }] };
    let routeCalls = 0;
    const blocked: Array<Extract<NavPathResult, { status: 'blocked' }>> = [];
    let stillMoving = true;
    let frames = 0;
    while (stillMoving && frames < 80) {
      stillMoving = advance(walker, { x: 0, z: 0 }, 3, 0.2, {
        maxReplans: NAV_MAX_REPLANS,
        replanCooldownSec: 0.6,
        findRoute: () => {
          routeCalls += 1;
          return { status: 'ok', path: [{ x: 0, y: 0, z: 0 }], cost: 1 };
        },
        onBlocked: (result) => { blocked.push(result); },
      });
      frames += 1;
    }
    expect(stillMoving).toBe(false);
    expect(routeCalls).toBe(2);
    expect(blocked).toHaveLength(1);
    expect(frames).toBeGreaterThan(6);
  });

  test('open-path movement stays moving over a multi-frame sliding window until arrival', () => {
    const actor = { pos: { x: 0, y: 0, z: 8 }, rotY: 0 };
    const results: string[] = [];
    for (let i = 0; i < 45; i += 1) {
      results.push(moveToward(actor, { x: 10, z: 8 }, 4, 0.1));
      if (results.at(-1) === 'arrived') break;
    }
    expect(results).toContain('arrived');
    expect(results).not.toContain('stuck');
  });

  test('a target switch resets route retry and cooldown state', () => {
    const walker: Walker = { actor: { pos: { x: 0, y: 0, z: 4.05 }, rotY: 0 }, route: [] };
    const opts = {
      maxReplans: 2,
      replanCooldownSec: 1,
      findRoute: () => ({ status: 'ok' as const, path: [{ x: 0, y: 0, z: 0 }], cost: 1 }),
    };
    expect(advance(walker, { x: 0, z: 0 }, 3, 0.2, opts)).toBe(true);
    expect(walker.routeRetries).toBe(1);
    expect(walker.replanCooldown).toBe(1);
    const moving = advance(walker, { x: 8, z: 4.05 }, 3, 0.2, opts);
    expect(moving).toBe(true);
    expect(walker.navTargetKey).toBe('8,4.05');
    expect(walker.routeRetries).toBe(0);
    expect(walker.replanCooldown).toBe(0);
  });
});
