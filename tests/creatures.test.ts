import { afterEach, describe, expect, test } from 'vitest';
import { restLabel, seatFor } from '../src/agent/rest';
import { actors, createActor } from '../src/state/actors';
import { BIRD_COUNT, catSeat, chatCircle, createBird, flockSpot, isStartled, poseBird, takeOff } from '../src/world/creatures';
import { layoutOf } from '../src/world/layout';
import { isClear } from '../src/world/route';
import { makeProp } from './helpers';

const A = 'a'.repeat(64); const NOW = 1_800_000_000_000;
afterEach(() => actors.clear());
const gap = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

describe('环境生物', () => {
  test('同一时刻大家算出的猫在同一处，且站得住脚', () => {
    for (let t = 0; t < 900; t += 45) { const seat = catSeat('0_0', [], t, null, NOW); expect(catSeat('0_0', [], t + 3, null, NOW)).toEqual(seat); expect(isClear(seat.x, seat.z)).toBe(true); }
  });
  test('猫爱往热闹的人堆和新房子边上凑，不理旧房子', () => {
    const circle = { x: 0, z: 9 }; const beside = catSeat('0_0', [], 0, circle, NOW); expect(gap(beside, circle)).toBeLessThan(2.5); expect(beside.look).toEqual(circle);
    const fresh = makeProp(A, { pos: { x: 18, y: 0, z: 18 }, createdAt: NOW - 1000 }); const looks = Array.from({ length: 20 }, (_, i) => catSeat('0_0', [fresh], i * 45, null, NOW).look); const visits = looks.filter((l) => l.x === 18 && l.z === 18).length; expect(visits).toBeGreaterThan(8); expect(visits).toBeLessThan(20);
    expect(Array.from({ length: 20 }, (_, i) => catSeat('0_0', [{ ...fresh, createdAt: NOW - 48 * 3_600_000 }], i * 45, null, NOW).look).some((l) => l.x === 18)).toBe(false);
  });
  test('有人挨着说话才算人堆，小精灵不算', () => {
    const add = (id: string, x: number, kind: 'human' | 'sprite', bubble: string | null) => actors.set(id, Object.assign(createActor({ id, ownerPeerId: A, kind, name: id, avatarSeed: 1, pos: { x, y: 0, z: 8 } }, false), { bubble, bubbleUntil: NOW + 1000 }));
    add('a', 0, 'human', '嗨'); add('s', 1, 'sprite', null); expect(chatCircle(NOW)).toBeNull(); add('b', 2, 'human', null); expect(chatCircle(NOW)).toEqual({ x: 0, z: 8 }); expect(chatCircle(NOW + 2000)).toBeNull();
  });
  test('鸟群受惊整群换地方，落地后安静啄食', () => {
    const home = flockSpot('0_0', 0); const birds = Array.from({ length: BIRD_COUNT }, (_, i) => createBird(home, i)); expect(isStartled(birds, [{ x: home.x + 30, z: home.z }])).toBe(false); expect(isStartled(birds, [home])).toBe(true);
    const next = flockSpot('0_0', 1); const flying = takeOff(birds, next, 10).map((b, i) => poseBird(b, i, 11.3)); expect(flying.every((b) => b.y > 3 && b.flight)).toBe(true); expect(isStartled(flying, [home])).toBe(false);
    const landed = flying.map((b, i) => poseBird(b, i, 14)); expect(landed.every((b) => b.flight === null && gap(b, next) < 2.5)).toBe(true); expect(poseBird(landed[0]!, 0, 20).y).toBeLessThan(0.2);
  });
});

describe('离开时的休息', () => {
  const radius = layoutOf('0_0').plazaRadius;
  test('先找空长椅，再找广场边', () => {
    const bench = makeProp(A, { pos: { x: 3, y: 0, z: 9 }, rotY: 1 }); expect(seatFor({ x: 0, z: 8 }, [bench], [], '0_0')).toEqual({ x: 3, z: 9, rotY: 1 }); const edge = seatFor({ x: 0, z: 8 }, [bench], [{ x: 3, z: 9 }], '0_0'); expect(Math.hypot(edge.x, edge.z)).toBeCloseTo(radius - 1.6); expect(isClear(edge.x, edge.z)).toBe(true);
  });
  test('离开时长写得简短', () => { expect([0, 5 * 60_000, 3 * 3_600_000].map((ms) => restLabel(NOW, NOW + ms))).toEqual(['💤 刚离开', '💤 离开 5 分', '💤 离开 3 小时']); });
});
