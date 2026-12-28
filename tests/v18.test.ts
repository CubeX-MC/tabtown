import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import * as THREE from 'three';
import { mixOf } from '../src/app/ambience';
import { createAutopilot, RESUME_MS } from '../src/app/autopilot';
import { createBody } from '../src/app/body';
import { residentProfile } from '../src/agent/residents';
import { createActor } from '../src/state/actors';
import { castsResident, castsSelf, cleanCasting, loadCasting, MAX_PERSONA_LENGTH, saveCasting } from '../src/state/cast';
import { loadFog, saveFog } from '../src/state/fog';
import { lookOf, lookSeed, MBTI } from '../src/state/looks';
import { MAX_NAME_LENGTH } from '../src/types/world';
import { animateActor, createGait, type Limbs } from '../src/world/actorPose';
import { buildAvatar, FRAME_SCALE } from '../src/world/avatar';
import { createJolt } from '../src/world/controls/jolt';
import { createDust, puffScale } from '../src/world/dust';
import { cut, frontOf, gem, loft, panel, shard, strip, type Ring } from '../src/world/facets';
import { GRAIN_SIZE, grainPixels, grainTexture } from '../src/world/noiseTexture';
import { mulberry32 } from '../src/world/random';
import { GLINT, MATTER, RICH_FOG, softShadow, TRANSLUCENT } from '../src/world/richShading';
import { createWater } from '../src/world/waterMaterial';

const STEP = 1 / 60;
const PEER = 'a'.repeat(64);
const person = () => createActor({ id: 'me', ownerPeerId: PEER, kind: 'human', name: '甲', avatarSeed: 1, pos: { x: 0, y: 0, z: 26 } }, true);
const triangles = (g: THREE.BufferGeometry) => (g.getAttribute('position')?.count ?? 0) / 3;
const memoryStorage = () => {
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
  return kept;
};
afterEach(() => vi.unstubAllGlobals());

describe('简约切面', () => {
  const rings: Ring[] = [[0, 1, 0.5], [1, 0.5, 0.25, 0.1], [2, 0.5, 0.25]];
  test('每个面都朝外，灯光才不会照反', () => {
    for (const chamfer of [0, 0.3]) {
      const at = loft(rings, '#ffffff', chamfer).getAttribute('position');
      const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
      for (let i = 0; i < at.count; i += 3) {
        [a, b, c].forEach((v, k) => v.fromBufferAttribute(at, i + k));
        const middle = a.clone().add(b).add(c).divideScalar(3);
        const normal = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
        expect(normal.dot(middle.clone().sub(new THREE.Vector3(0, 1, 0.03)))).toBeGreaterThan(0);
      }
    }
  });
  test('四棱柱比切角的面少；平片总朝正面，双面时翻倍', () => {
    expect(triangles(loft(rings, '#fff', 0))).toBeLessThan(triangles(loft(rings, '#fff')));
    const [clockwise, other] = [panel([[0, 0, 0], [0, 1, 0], [1, 1, 0]], '#fff'), panel([[0, 0, 0], [1, 1, 0], [0, 1, 0]], '#fff')];
    for (const g of [clockwise, other]) expect(g.getAttribute('normal').getZ(0)).toBeCloseTo(1);
    expect(triangles(panel([[0, 0, 0], [0, 1, 0], [1, 1, 0]], '#fff', { isDouble: true }))).toBe(2);
  });
  test('贴布跟着身体的折线走，始终浮在表面外一点点', () => {
    const front = frontOf(rings);
    expect(front(0.5)).toBeCloseTo(0.425);
    const at = strip([[1.8, -0.1, 0.1], [0.2, -0.1, 0.1]], rings, '#fff').getAttribute('position');
    for (let i = 0; i < at.count; i += 1) expect(at.getZ(i) - front(at.getY(i))).toBeGreaterThan(0);
  });
  test('明暗只看朝向：朝上比朝下亮', () => {
    const g = cut(gem(1, '#808080', [0, 0, 0]));
    const [at, colors] = [g.getAttribute('position'), g.getAttribute('color')];
    const levels = Array.from({ length: at.count / 3 }, (_, i) => ({ y: at.getY(i * 3) + at.getY(i * 3 + 1) + at.getY(i * 3 + 2), k: colors.getX(i * 3) }));
    const mean = (list: typeof levels) => list.reduce((sum, l) => sum + l.k, 0) / list.length;
    expect(mean(levels.filter((l) => l.y > 0))).toBeGreaterThan(mean(levels.filter((l) => l.y < 0)));
    expect(triangles(shard([0, 0, 0], [0, 1, 0], 0.1, '#fff'))).toBeGreaterThan(0);
  });
});

describe('人物', () => {
  const sizeOf = (seed: number) => Object.values(buildAvatar(seed)).reduce((sum, g) => sum + triangles(g), 0);
  test('十六型与随机装扮都能建出来，而且足够简约', () => {
    const seeds = [...MBTI.map((type, i) => lookSeed(type, i * 77)), ...Array.from({ length: 24 }, (_, i) => i * 7919)];
    for (const seed of seeds) {
      expect(sizeOf(seed)).toBeLessThan(700);
      const { body } = buildAvatar(seed);
      body.computeBoundingBox();
      expect(body.boundingBox!.max.y).toBeGreaterThan(1.7);
      expect([...body.getAttribute('position').array].every(Number.isFinite)).toBe(true);
    }
  });
  test('同一个种子永远长一个样', () => {
    const [a, b] = [buildAvatar(10_000_123), buildAvatar(10_000_123)];
    expect([...a.body.getAttribute('color').array]).toEqual([...b.body.getAttribute('color').array]);
  });
  test('转弯时身体内倾，落地时压一下再弹回', () => {
    const part = () => new THREE.Object3D();
    const limbs: Limbs = { armL: part(), armR: part(), legL: part(), legR: part(), shinL: part(), shinR: part(), foreL: part(), foreR: part(), cape: part() };
    const [actor, torso, gait] = [person(), part(), createGait()];
    const step = (support = 0) => animateActor(actor, torso, limbs, gait, { t: 1, dt: STEP, support });
    actor.anim = 'walk';
    for (let i = 0; i < 20; i += 1) { actor.rotY += 0.08; step(); }
    expect(gait.lean).toBeLessThan(-0.05);
    actor.pos.y = 1; step(); expect(gait.isAirborne).toBe(true); expect(limbs.cape!.rotation.x).toBeGreaterThan(0);
    actor.pos.y = 0; step(); expect(torso.scale.y).toBeLessThan(FRAME_SCALE * 0.95);
    for (let i = 0; i < 60; i += 1) step();
    expect(torso.scale.y).toBeCloseTo(FRAME_SCALE, 2);
    animateActor(actor, torso, { ...limbs, cape: null }, gait, { t: 1, dt: STEP, support: 0 });
  });
});

describe('手感', () => {
  const makeBody = () => { const self = person(); return { self, body: createBody(self) }; };
  const airtime = (isGliding: boolean) => {
    const { body } = makeBody();
    body.controls.isGliding = isGliding;
    body.jump();
    let steps = 0;
    do { body.step(STEP); steps += 1; } while (body.isAirborne() && steps < 300);
    return { seconds: steps * STEP, landing: body.landingSpeed() };
  };
  test('按住跳能滑翔更久，落地也更轻', () => {
    const [plain, glide] = [airtime(false), airtime(true)];
    expect(glide.seconds).toBeGreaterThan(plain.seconds * 1.25);
    expect(glide.landing).toBeLessThan(plain.landing);
  });
  test('快落地时按跳会接上，太早按则不算', () => {
    const again = (early: number) => {
      const { body } = makeBody();
      body.jump();
      for (let i = 0; i < 39 - early; i += 1) body.step(STEP);
      body.jump();
      for (let i = 0; i < early + 6; i += 1) body.step(STEP);
      return body.isAirborne();
    };
    expect(again(3)).toBe(true);
    expect(again(25)).toBe(false);
  });
  test('起步渐快，松手后滑出一点点就停', () => {
    const { self, body } = makeBody();
    body.input.z = -1;
    body.step(STEP);
    const first = 26 - self.pos.z;
    for (let i = 0; i < 30; i += 1) body.step(STEP);
    const before = self.pos.z;
    body.step(STEP);
    const full = before - self.pos.z;
    expect(first).toBeLessThan(full * 0.7);
    body.input.z = 0;
    const stop = self.pos.z;
    for (let i = 0; i < 30; i += 1) body.step(STEP);
    expect(stop - self.pos.z).toBeGreaterThan(0.02);
    expect(stop - self.pos.z).toBeLessThan(0.4);
  });
  test('镜头：落地下沉后回正，挨打晃几下；系统要求减少动态时不动', () => {
    const jolt = createJolt();
    jolt.land(2);
    expect(jolt.step(STEP).dip).toBeCloseTo(0);
    jolt.land(9);
    const dips = Array.from({ length: 60 }, () => jolt.step(STEP).dip);
    expect(Math.min(...dips)).toBeLessThan(-0.02);
    expect(Math.abs(dips.at(-1)!)).toBeLessThan(0.005);
    jolt.hit(1);
    expect(Array.from({ length: 10 }, () => jolt.step(STEP).sway).some((s) => Math.abs(s) > 0.1)).toBe(true);
    const calm = createJolt(true);
    calm.land(9); calm.hit(1);
    expect(calm.step(STEP)).toMatchObject({ dip: 0, sway: 0 });
  });
  test('尘土：颗粒循环使用，先变大再消失；雨天的水珠会落回来', () => {
    const dust = createDust(8, mulberry32(1));
    dust.kick({ x: 0, y: 0, z: 0, count: 20, force: 1, isWet: false });
    expect(dust.puffs).toHaveLength(8);
    const start = puffScale(dust.puffs[0]!);
    dust.step(0.08);
    expect(puffScale(dust.puffs[0]!)).toBeGreaterThan(start);
    dust.step(2);
    expect(dust.puffs.every((p) => puffScale(p) === 0)).toBe(true);
    dust.kick({ x: 0, y: 0, z: 0, count: 1, force: 1, isWet: true });
    const drop = dust.puffs.find((p) => p.life > 0)!;
    dust.step(0.02); const up = drop.vy; dust.step(0.2);
    expect(drop.vy).toBeLessThan(up);
  });
  test('环境声随昼夜、天气、室内与水边变化', () => {
    const day = { night: 0, isRaining: false, isIndoors: false, waterM: 100, green: 1 };
    expect(mixOf(day)).toMatchObject({ rain: 0, water: 0, crickets: 0 });
    expect(mixOf(day).birds).toBeGreaterThan(0.5);
    expect(mixOf({ ...day, night: 1 })).toMatchObject({ birds: 0 });
    expect(mixOf({ ...day, night: 1 }).crickets).toBeGreaterThan(0);
    expect(mixOf({ ...day, isRaining: true })).toMatchObject({ birds: 0 });
    expect(mixOf({ ...day, waterM: 2 }).water).toBeGreaterThan(mixOf({ ...day, waterM: 15 }).water);
    expect(mixOf({ ...day, isIndoors: true }).wind).toBeLessThan(mixOf(day).wind);
  });
});

describe('模型来扮演谁', () => {
  test('四种选择各管一边；坏数据回到默认并截断过长的文字', () => {
    expect(['resident', 'self', 'both', 'none'].map((role) => [castsResident({ role: role as 'self' }), castsSelf({ role: role as 'self' })])).toEqual([[true, false], [false, true], [true, true], [false, false]]);
    expect(cleanCasting({ role: 'boss', name: 5, persona: 'x'.repeat(999), look: 'ABCD' }, 'none')).toEqual({ role: 'none', name: '', persona: 'x'.repeat(MAX_PERSONA_LENGTH), look: null });
    expect(cleanCasting({ role: 'self', name: ` 阿\n\u200b星 ${'长'.repeat(99)}`, look: 'INFP' }, 'none')).toMatchObject({ role: 'self', look: 'INFP', name: expect.stringMatching(/^阿 星/) });
    expect(cleanCasting({ name: '长'.repeat(99) }, 'none').name).toHaveLength(MAX_NAME_LENGTH);
  });
  test('只存在本机；存储不可用时照常工作', () => {
    const kept = memoryStorage();
    const casting = { role: 'both' as const, name: '阿星', persona: '修表匠', look: 'ISTP' as const };
    saveCasting(casting);
    expect(loadCasting('none')).toEqual(casting);
    kept.set('tabtown-cast', '{坏');
    expect(loadCasting('resident').role).toBe('resident');
    expect(loadFog()).toBe(false); saveFog(true); expect(loadFog()).toBe(true);
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('禁用'); }, setItem: () => { throw new Error('禁用'); } });
    expect(() => { saveCasting(casting); saveFog(true); }).not.toThrow();
    expect(loadCasting('none').role).toBe('none'); expect(loadFog()).toBe(false);
  });
  test('居民照主人定的样子来；名字被占用就换现成的，不顶替别人', () => {
    const wish = { name: '阿星', persona: '修表匠', look: 'ISTP' as const };
    const mine = residentProfile(PEER, new Set(), wish);
    expect(mine).toMatchObject({ name: '阿星', persona: '修表匠' });
    expect(lookOf(mine.avatarSeed)?.type).toBe('ISTP');
    expect(residentProfile(PEER, new Set(['阿星']), wish).name).not.toBe('阿星');
    expect(lookOf(residentProfile(PEER).avatarSeed)).toBeNull();
  });

  describe('代玩', () => {
    let clock = 0;
    let state = { isWanted: true, isBusy: false, isAfk: false };
    const setup = () => {
      const [start, stop] = [vi.fn(() => { state = { ...state, isAfk: true }; }), vi.fn(() => { state = { ...state, isAfk: false }; })];
      return { start, stop, pilot: createAutopilot({ isWanted: () => state.isWanted, isBusy: () => state.isBusy, isAfk: () => state.isAfk, start, stop, now: () => clock }) };
    };
    beforeEach(() => { clock = 1_000_000; state = { isWanted: true, isBusy: false, isAfk: false }; });

    test('停手够久才接手，一动就收回，再停手又接着来', () => {
      const { pilot, start, stop } = setup();
      pilot.tick(); expect(start).not.toHaveBeenCalled();
      clock += RESUME_MS; pilot.tick(); expect(pilot.isPiloting()).toBe(true);
      pilot.touch(); expect(stop).toHaveBeenCalledExactlyOnceWith(true); pilot.touch(); expect(stop).toHaveBeenCalledOnce();
      clock += RESUME_MS - 1; pilot.tick(); expect(start).toHaveBeenCalledOnce();
      clock += 1; pilot.tick(); expect(start).toHaveBeenCalledTimes(2);
    });
    test('刚选好就立刻开始；正在打字或搭建时不抢', () => {
      const { pilot, start } = setup();
      state = { ...state, isBusy: true }; pilot.engage(); pilot.tick(); expect(start).not.toHaveBeenCalled();
      state = { ...state, isBusy: false }; pilot.engage(); pilot.tick(); expect(start).toHaveBeenCalledOnce();
      state = { ...state, isBusy: true }; pilot.tick(); expect(pilot.isPiloting()).toBe(false);
    });
    test('模型停用或改了主意就交还；手动托管时不插手', () => {
      const { pilot, start, stop } = setup();
      pilot.engage(); pilot.tick(); state = { ...state, isWanted: false }; pilot.tick();
      expect(stop).toHaveBeenCalledExactlyOnceWith(false); expect(pilot.isPiloting()).toBe(false);
      state = { isWanted: true, isBusy: false, isAfk: true }; pilot.engage(); pilot.tick(); expect(start).toHaveBeenCalledOnce();
    });
  });
});

describe('画面材质', () => {
  test('噪声图首尾相接、四个通道都有起伏，全程共用一张', () => {
    const size = 32;
    const pixels = grainPixels(size);
    expect(pixels).toHaveLength(size * size * 4);
    for (const channel of [0, 1, 2, 3]) {
      const values = Array.from({ length: size * size }, (_, i) => pixels[i * 4 + channel]!);
      expect(Math.max(...values) - Math.min(...values)).toBeGreaterThan(40);
    }
    const row = (y: number, x: number) => pixels[(y * size + x) * 4]!;
    const [seam, inside] = [0, 1].map((from) => Array.from({ length: size }, (_, y) => Math.abs(row(y, from === 0 ? size - 1 : 10) - row(y, from === 0 ? 0 : 11))).reduce((a, b) => a + b, 0) / size);
    expect(seam!).toBeLessThan(inside! * 3 + 6);
    expect(grainTexture()).toBe(grainTexture());
    expect(grainTexture().image.width).toBe(GRAIN_SIZE);
  });
  test('着色片段花括号成对，水面按档位生成', () => {
    for (const code of [MATTER, GLINT('vec3(0.0)'), RICH_FOG, softShadow(true), softShadow(false), TRANSLUCENT('0.5')]) expect(code.split('{').length).toBe(code.split('}').length);
    expect(softShadow(true)).not.toBe(softShadow(false));
    const water = createWater({ floor: '#ccaa88', deep: '#336699', depth: 0.6, ripple: 0.1 }, 3);
    const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.lambert.vertexShader, fragmentShader: THREE.ShaderLib.lambert.fragmentShader };
    water.onBeforeCompile(shader as never, null as never);
    expect(shader.fragmentShader).not.toBe(THREE.ShaderLib.lambert.fragmentShader);
  });
});
