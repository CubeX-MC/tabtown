import { describe, expect, test } from 'vitest';
import { moveByDirection, moveToward } from '../src/app/movement';
import { createActor } from '../src/state/actors';
import { PREFABS, WALK_SPEED, WORLD_LIMIT } from '../src/types/world';
import type { PrefabId } from '../src/types/protocol';
import { clockLabel, skyAt } from '../src/world/dayCycle';
import { createInterpolator, lerpAngle } from '../src/world/interpolation';
import { generateLayout, isBuildable, LANDMARKS, layoutOf, portalArrival, resolveCollisions } from '../src/world/layout';
import { buildPrefab } from '../src/world/prefabs';
import { buildChunkGeometry } from '../src/world/terrainGeometry';

const actorAt = (x: number, z: number) => createActor({ id: 'a', ownerPeerId: 'p', kind: 'human', name: 'n', avatarSeed: 1, pos: { x, y: 0, z } }, true);

describe('程序化地形', () => {
  test('同一区块在任何客户端完全一致，不同区块不同', () => { expect(generateLayout('3_-2')).toEqual(generateLayout('3_-2')); expect(generateLayout('3_-2')).not.toEqual(generateLayout('3_-1')); expect(layoutOf('1_1')).toBe(layoutOf('1_1')); });
  test('建造规则：草坪可以，广场、道路、建筑不行', () => { expect(isBuildable(LANDMARKS.lawn.x, LANDMARKS.lawn.z, 0.9)).toBe(true); expect(isBuildable(0, 0, 0.5)).toBe(false); expect(isBuildable(0, 30, 0.5)).toBe(false); expect(isBuildable(LANDMARKS.library.x, LANDMARKS.library.z, 0.5)).toBe(false); });
  test('碰撞把角色推出喷泉、建筑与世界边界', () => { const p = resolveCollisions(1, 0); expect(Math.hypot(p.x, p.z)).toBeGreaterThan(3.6); expect(resolveCollisions(0, 0).x).toBeGreaterThan(3.6); expect(resolveCollisions(LANDMARKS.library.x + 5.9, LANDMARKS.library.z).x).toBeGreaterThan(LANDMARKS.library.x + 6); expect(resolveCollisions(LANDMARKS.library.x, LANDMARKS.library.z - 4.4).z).toBeLessThan(LANDMARKS.library.z - 4.5); expect(resolveCollisions(1e5, 0).x).toBeLessThanOrEqual(WORLD_LIMIT); });
  test('传送落点不在障碍内', () => { for (const k of ['0_0', '4_-3'] as const) { const a = portalArrival(k); const r = resolveCollisions(a.x, a.z); expect(Math.hypot(r.x - a.x, r.z - a.z)).toBeLessThan(0.01); } });
  test('区块与全部预制件都能生成几何体', () => { for (const k of ['0_0', '2_1'] as const) { const g = buildChunkGeometry(k); expect(Object.values(g).filter(Boolean).length).toBeGreaterThan(0); } for (const id of Object.keys(PREFABS) as PrefabId[]) expect(buildPrefab(id, '#ffffff').getAttribute('position').count).toBeGreaterThan(8); });
});

describe('移动', () => {
  test('斜向不超速，微小输入忽略', () => { const a = actorAt(0, 8); moveByDirection(a, 1, 1, WALK_SPEED, 0.1); expect(Math.hypot(a.pos.x, a.pos.z - 8)).toBeCloseTo(0.6, 5); const p = { ...a.pos }; moveByDirection(a, 0.01, 0, WALK_SPEED, 0.1); expect(a.pos).toEqual(p); });
  test('走向目标：到达、移动中、受阻', () => { expect(moveToward(actorAt(0, 8), { x: 0, z: 8.1 }, 6, 0.1)).toBe('arrived'); expect(moveToward(actorAt(0, 8), { x: 5, z: 8 }, 6, 0.1)).toBe('moving'); expect(moveToward(actorAt(0, 4.05), { x: 0, z: 0 }, 6, 0.1)).toBe('stuck'); });
});

describe('插值与昼夜', () => {
  const at = (x: number) => ({ x, y: 0, z: 0 });
  test('角度走最短路径', () => expect(lerpAngle(3, -3, 0.5)).toBeCloseTo(Math.PI, 1));
  test('丢包时短暂外推，乱序旧包忽略，传送直接跳到', () => {
    const i = createInterpolator(); expect(i.sample(0)).toBeNull(); i.push(at(0), 0, 0, 0); expect(i.sample(500)!.x).toBe(0); i.push(at(1), 0, 100, 100); expect(i.sample(130 + 150)!.x).toBeCloseTo(1.5); expect(i.sample(9999)!.x).toBeCloseTo(3.5); i.push(at(9), 0, 50, 110); expect(i.sample(180)!.x).toBeCloseTo(0.5); expect(i.sample(100)!.x).toBe(0); i.push(at(100), 0, 200, 200); expect(i.sample(210)!.x).toBe(100);
  });
  test('对方时钟跳变后重新对齐', () => { const i = createInterpolator(); i.push(at(0), 0, 1000, 1000); i.push(at(1), 0, 900_000, 1100); expect(i.sample(1300)!.x).toBe(1); });
  test('天空关键帧连续，钟面从 06:00 开始', () => { for (let t = 0; t < 600; t += 7) { const { k } = skyAt(t); expect(k).toBeGreaterThanOrEqual(0); expect(k).toBeLessThanOrEqual(1); } expect(clockLabel(0)).toBe('06:00'); expect(clockLabel(300)).toBe('18:00'); });
});
