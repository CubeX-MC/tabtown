import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createBody, RUN_SPEED } from '../src/app/body';
import { seatNear } from '../src/app/seats';
import { createSpar } from '../src/app/spar';
import type { AuthedLink } from '../src/net/transport';
import { actorIdFor, isLinkPayload, isPlacedProp, parseTransform } from '../src/net/validator';
import { actors, applyTransform, createActor, toPacket } from '../src/state/actors';
import { loadControls, saveControls } from '../src/state/controls';
import { lookOf, lookSeed, MBTI } from '../src/state/looks';
import { MAX_HEARTS, poseCode, poseFrom, POSES } from '../src/state/pose';
import { useTownStore } from '../src/state/useTownStore';
import { WALK_SPEED } from '../src/types/world';
import { BIOMES, regionName, regionOf, sharesAt } from '../src/world/biomes';
import { floorAt, isHeadBlocked } from '../src/world/blockWalls';
import { layoutOf, resolveCollisions, roomAt, setPlotWalls } from '../src/world/layout';
import { levelFor, loadQuality, saveQuality } from '../src/world/quality';
import { groundHit, heightAt } from '../src/world/relief';
import * as THREE from 'three';

const [ME, YOU] = ['a'.repeat(64), 'b'.repeat(64)];
const DEVICE = 'abcdef';
const person = (peer: string, x: number, z: number, isLocal: boolean) =>
  createActor({ id: actorIdFor(peer, 'self', DEVICE), ownerPeerId: peer, kind: 'human', name: peer === ME ? '我' : '你', avatarSeed: 1, pos: { x, y: 0, z } }, isLocal);
const STEP = 1 / 60;

let clock = 0;
beforeEach(() => { clock = 1_000_000; actors.clear(); });
afterEach(() => { setPlotWalls('0_0', null); actors.clear(); });
const run = (body: ReturnType<typeof createBody>, seconds: number) => {
  for (let t = 0; t < seconds; t += STEP) {
    clock += STEP * 1000;
    body.step(STEP);
  }
};
const makeBody = (x = 0, z = 26) => {
  const self = person(ME, x, z, true);
  actors.set(self.id, self);
  return { self, body: createBody(self, () => clock) };
};
/** 中心区块地块最小角在 (11, 10) */
const blocks = (...cells: [number, number, number][]) => {
  const grid = new Uint8Array(4096);
  cells.forEach(([x, y, z]) => { grid[y * 256 + z * 16 + x] = 1; });
  setPlotWalls('0_0', grid);
};

describe('身体', () => {
  test('走、跑、蹲速度依次分明', () => {
    const distance = (set: Partial<ReturnType<typeof createBody>['controls']>) => {
      const { self, body } = makeBody();
      Object.assign(body.controls, set);
      body.input.z = -1;
      run(body, 0.5);
      return { gone: 26 - self.pos.z, pose: self.pose };
    };
    expect(distance({}).gone).toBeCloseTo(WALK_SPEED * 0.5, 0);
    expect(distance({ isRunning: true })).toMatchObject({ pose: 'run' });
    expect(distance({ isRunning: true }).gone).toBeCloseTo(RUN_SPEED * 0.5, 0);
    const slow = distance({ isCrouching: true, isRunning: true });
    expect(slow.pose).toBe('crouch');
    expect(slow.gone).toBeLessThan(1.5);
  });

  test('跳起一格多再落回地面，空中不能再跳', () => {
    const { self, body } = makeBody();
    body.jump();
    let top = 0;
    for (let i = 0; i < 60; i += 1) {
      body.step(STEP);
      if (i === 10) body.jump();
      top = Math.max(top, self.pos.y);
    }
    expect(top).toBeGreaterThan(1.1);
    expect(top).toBeLessThan(1.6);
    expect(self.pos.y).toBe(0);
    expect(body.isAirborne()).toBe(false);
  });

  test('方块挡路，跳上去能站住，走出边缘会落下', () => {
    blocks([4, 0, 4]);
    const { self, body } = makeBody(15.5, 16.5);
    body.input.z = -1;
    run(body, 0.5);
    expect(self.pos.z).toBeGreaterThan(15.4); // 被挡住
    body.jump();
    run(body, 0.3);
    body.input.z = 0;
    run(body, 0.5);
    expect(self.pos.y).toBe(1);
    body.input.z = -1;
    run(body, 0.6);
    expect(self.pos.y).toBe(0);
  });

  test('头顶有方块时跳不高', () => {
    blocks([4, 2, 4]);
    expect(isHeadBlocked(15.5, 14.5, 0.4)).toBe(true);
    const { self, body } = makeBody(15.5, 14.5);
    body.jump();
    let top = 0;
    for (let i = 0; i < 30; i += 1) { body.step(STEP); top = Math.max(top, self.pos.y); }
    expect(top).toBeLessThan(0.5);
  });

  test('摆姿势后一走动就结束；再选一次同样的也结束', () => {
    const { self, body } = makeBody();
    body.strike('lie');
    run(body, 0.1);
    expect(self.pose).toBe('lie');
    body.strike('lie');
    run(body, 0.1);
    expect(self.pose).toBe('none');
    body.strike('dance');
    body.input.x = 1;
    run(body, 0.1);
    expect(self.pose).toBe('none');
  });

  test('坐下贴在座位上，起身站到前面', () => {
    const { self, body } = makeBody();
    body.sitOn({ x: 3, z: 26, rotY: 0 });
    run(body, 0.2);
    expect(self).toMatchObject({ pose: 'sit', pos: { x: 3, z: 26 } });
    expect(body.isSeated()).toBe(true);
    body.rise();
    expect(self.pos.z).toBeCloseTo(26.7);
  });

  test('点地面走过去；传送后清空动作', () => {
    const { self, body } = makeBody();
    body.moveTo({ x: 0, z: 22 });
    run(body, 1.2);
    expect(self.pos.z).toBeCloseTo(22, 0);
    body.strike('spin');
    body.reset();
    expect(self.pose).toBe('none');
  });

  test('锁定朝向时身体始终面向镜头方向', () => {
    const { self, body } = makeBody();
    body.controls.facing = 1.2;
    body.input.z = 1;
    run(body, 0.2);
    expect(self.rotY).toBe(1.2);
  });
});

describe('座位', () => {
  test('屋里的凳子能坐，被占了就不给', () => {
    const [first] = layoutOf('0_0').seats;
    const { self } = makeBody(first!.x, first!.z);
    expect(seatNear(self)).toMatchObject({ x: first!.x, z: first!.z });
    const other = person(YOU, first!.x, first!.z, false);
    actors.set(other.id, other);
    expect(seatNear(self)?.x === first!.x && seatNear(self)?.z === first!.z).toBe(false);
    Object.assign(self.pos, { x: 0, z: 26 });
    expect(seatNear(self)).toBeNull();
  });

  test('房子可以从门口走进去，墙仍然挡人', () => {
    const room = layoutOf('0_0').rooms[0]!;
    expect(roomAt(room.x, room.z)).not.toBeNull();
    expect(roomAt(0, 26)).toBeNull();
    const wall = { x: room.x - room.hx, z: room.z };
    expect(resolveCollisions(wall.x, wall.z)).not.toEqual(wall);
  });
});

describe('切磋', () => {
  const setup = () => {
    const { self, body } = makeBody();
    const rival = person(YOU, 1.5, 26, false);
    actors.set(rival.id, rival);
    self.rotY = Math.PI / 2;
    const sent: unknown[] = [];
    const link = { peerId: YOU, device: DEVICE } as AuthedLink;
    const spar = createSpar({ self, body, links: () => [link], send: (_, p) => sent.push(p), isHidden: () => false, now: () => clock });
    const hit = { type: 'strike' as const, actorId: rival.id, targetActorId: self.id };
    return { self, body, rival, sent, spar, hit };
  };

  test('双方都亮出架势才打得到，且受出手间隔限制', () => {
    const { spar, rival, sent } = setup();
    expect(spar.swing()).toBe(false);
    spar.toggle();
    expect(useTownStore.getState().hearts).toBe(MAX_HEARTS);
    expect(spar.swing()).toBe(false);
    rival.hearts = MAX_HEARTS;
    clock += 500;
    expect(spar.swing()).toBe(true);
    expect(spar.swing()).toBe(false);
    expect(sent).toHaveLength(1);
    rival.pos.x = -1.5; // 身后
    clock += 500;
    expect(spar.swing()).toBe(false);
  });

  test('挨打由自己核对：没参加、太远、太快、冒名都不算', () => {
    const { self, spar, rival, hit } = setup();
    rival.hearts = MAX_HEARTS;
    expect(spar.onStrike(hit, YOU)).toBe(false);
    spar.toggle();
    expect(spar.onStrike(hit, ME)).toBe(false);
    expect(spar.onStrike({ ...hit, targetActorId: 'x' }, YOU)).toBe(false);
    rival.pos.x = 9;
    expect(spar.onStrike(hit, YOU)).toBe(false);
    rival.pos.x = 1.5;
    expect(spar.onStrike(hit, YOU)).toBe(true);
    expect(spar.onStrike(hit, YOU)).toBe(false);
    expect(self.hearts).toBe(MAX_HEARTS - 1);
  });

  test('体力打空会倒下，歇一会儿恢复；久不挨打慢慢回血', () => {
    const { self, body, spar, rival, hit } = setup();
    rival.hearts = MAX_HEARTS;
    spar.toggle();
    for (let i = 0; i < MAX_HEARTS; i += 1) {
      clock += 400;
      Object.assign(self.pos, { x: 0, z: 26 });
      expect(spar.onStrike(hit, YOU)).toBe(true);
      body.step(STEP);
    }
    expect(self).toMatchObject({ hearts: 0, pose: 'down' });
    clock += 3_500;
    spar.tick();
    expect(self.hearts).toBe(MAX_HEARTS);
    spar.onStrike(hit, YOU);
    clock += 7_000;
    spar.tick();
    expect(self.hearts).toBe(MAX_HEARTS);
    spar.stop();
    expect(self.hearts).toBeNull();
    expect(spar.challenger()).toBe('你');
  });
});

describe('同步', () => {
  const packet = () => toPacket(person(ME, 0, 0, true), 5);

  test('站着不多带字段；姿势只是一个小整数', () => {
    const self = person(ME, 0, 0, true);
    expect(packet()).not.toHaveProperty('pose');
    expect(packet()).not.toHaveProperty('hearts');
    Object.assign(self, { pose: 'dance', hearts: 7 });
    const sent = toPacket(self, 5);
    expect(sent).toMatchObject({ pose: POSES.indexOf('dance'), hearts: 7 });
    expect(JSON.stringify(sent).length - JSON.stringify(packet()).length).toBeLessThan(24);
    const seen = person(ME, 0, 0, false);
    applyTransform(seen, sent, 6);
    expect(seen).toMatchObject({ pose: 'dance', hearts: 7 });
  });

  test('超范围的姿势与体力被拒收，没见过的编号当作站姿', () => {
    expect(parseTransform({ ...packet(), pose: 3 }, ME)).not.toBeNull();
    for (const bad of [{ pose: -1 }, { pose: 1.5 }, { pose: 999 }, { hearts: 11 }, { hearts: '9' }]) expect(parseTransform({ ...packet(), ...bad }, ME)).toBeNull();
    expect(poseFrom(60)).toBe('none');
    expect(poseFrom(poseCode('lie'))).toBe('lie');
  });

  test('出拳事件只能以自己的角色发出；告示牌正文有长度上限', () => {
    const actorId = actorIdFor(ME, 'self', DEVICE);
    expect(isLinkPayload({ type: 'strike', actorId, targetActorId: 'x' }, ME)).toBe(true);
    expect(isLinkPayload({ type: 'strike', actorId, targetActorId: 'x' }, YOU)).toBe(false);
    const sign = { id: '1', prefabId: 'signpost', pos: { x: 0, y: 0, z: 0 }, rotY: 0, colorHex: '#ffffff', creatorPeerId: ME, createdAt: 1 };
    expect(isPlacedProp({ ...sign, text: '你好' })).toBe(true);
    expect(isPlacedProp({ ...sign, text: '长'.repeat(81) })).toBe(false);
  });

  test('MBTI 外观编在种子里，旧的随机种子不受影响', () => {
    for (const type of MBTI) expect(lookOf(lookSeed(type, 123))).toEqual({ type, variation: 123 });
    expect(lookOf(999_999)).toBeNull();
    expect(lookOf(lookSeed('ESFP', 999_999) + 1)).toBeNull();
    expect(lookSeed('ESFP', 999_999)).toBeLessThan(2 ** 32);
  });
});

describe('地域与地形', () => {
  test('人人算出同样的地域，中心永远是小镇，附近就有多种地貌', () => {
    expect(regionOf('0_0').biome).toBe(BIOMES.meadow);
    const near = new Set<string>();
    for (let x = -4; x <= 4; x += 1) for (let z = -4; z <= 4; z += 1) near.add(regionName(`${x}_${z}`, 'zh'));
    expect(near.size).toBeGreaterThan(6);
    expect(regionName('3_0', 'en')).toMatch(/^[ -~]+$/);
    const shares = sharesAt(40, 10);
    expect(shares.reduce((sum, s) => sum + s.weight, 0)).toBeCloseTo(1);
  });

  test('路面与广场平整，野外有起伏，视线能落在坡上', () => {
    expect(heightAt(0, 5)).toBe(0);
    const heights = Array.from({ length: 400 }, (_, i) => heightAt(-250 + (i % 20) * 9, 80 + Math.floor(i / 20) * 9));
    expect(Math.max(...heights)).toBeGreaterThan(0.3);
    const out = new THREE.Vector3();
    const hit = groundHit(new THREE.Vector3(20, 12, 90), new THREE.Vector3(0.1, -1, 0.1).normalize(), out);
    expect(hit!.y).toBeCloseTo(heightAt(hit!.x, hit!.z), 1);
    expect(groundHit(new THREE.Vector3(0, 5, 0), new THREE.Vector3(0, 1, 0), out)).toBeNull();
  });

  test('没有方块的地方踩在地面上', () => {
    expect(floorAt(15, 14, 3)).toBe(0);
    blocks([4, 0, 4], [4, 1, 4]);
    expect(floorAt(15.5, 14.5, 2)).toBe(2);
    expect(floorAt(15.5, 14.5, 1)).toBe(1);
  });
});

describe('设置', () => {
  test('画质与操作方式记在本机，读不到时用默认', () => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
    expect(loadQuality()).toBe('auto');
    saveQuality('ultra');
    expect(loadQuality()).toBe('ultra');
    kept.set('tabtown-quality', '乱写');
    expect(loadQuality()).toBe('auto');
    expect(loadControls()).toBe('drag');
    saveControls('mc');
    expect(loadControls()).toBe('mc');
    vi.unstubAllGlobals();
    expect(levelFor('auto', true)).toBe('low');
    expect(levelFor('auto', false)).toBe('normal');
    expect(levelFor('ultra', true)).toBe('ultra');
  });
});
