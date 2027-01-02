import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { ResourceNode } from '../packages/core/src/protocol/items';
import { applyAffordance, createMind, type AffordanceOption } from '../src/agent/engines/fsmEngine';
import { createSenses, forageNodeBriefs } from '../src/agent/senses';
import { actors, createActor } from '../src/state/actors';
import { useTownStore } from '../src/state/useTownStore';
import { perception } from './helpers';

const PEER = 'a'.repeat(64);
const NOW = 1_000_000;
const AT = 20_000;
const ORIGIN = { x: 0, y: 0, z: 0 };

const node = (nodeId: string, itemId: ResourceNode['itemId'], x: number, z: number): ResourceNode => ({
  nodeId,
  chunk: '0_0',
  itemId,
  pos: { x, y: 0, z },
  yieldQty: 1,
});

const resetTown = (): void => {
  useTownStore.setState({
    props: [],
    notes: [],
    knowledge: [],
    plots: {},
    artifacts: [],
    activeHauls: [],
    relics: [],
    soundEvents: [],
    crops: [],
    animals: [],
    mediaSeedersByCid: {},
    collisionBlockedAt: 0,
  });
};

const bootSenses = (pos = ORIGIN, nodeReadyAt?: ReadonlyMap<string, number>) => {
  const actor = createActor({
    id: `${PEER.slice(0, 24)}:self`,
    ownerPeerId: PEER,
    kind: 'agent',
    name: 'Forager',
    avatarSeed: 1,
    pos: { ...pos },
  }, false);
  actors.set(actor.id, actor);
  const senses = createSenses({
    peerId: PEER,
    zone: { clock: { seconds: () => 0, weather: () => 'sunny' } } as never,
    chunk: () => '0_0',
    isHidden: () => false,
    isHushed: () => false,
    ...(nodeReadyAt ? { nodeReadyAt } : {}),
  });
  return { actor, senses };
};

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(NOW);
  actors.clear();
  resetTown();
});

afterEach(() => {
  vi.restoreAllMocks();
  actors.clear();
});

describe('v4.1A forageNodeBriefs 纯 helper', () => {
  test('空节点返回空数组；缺失或空的 nodeReadyAt 视为全部就绪', () => {
    expect(forageNodeBriefs([], undefined, NOW, ORIGIN)).toEqual([]);
    expect(forageNodeBriefs([], new Map(), NOW, ORIGIN)).toEqual([]);

    const nodes = [
      node('n:berry', 'berry', 12, 0),
      node('n:egg', 'egg', 0, 12),
      node('n:raw', 'raw_meat', -12, 0),
      node('n:wheat', 'wheat', 0, -12),
      node('n:timber', 'timber', 6, 8),
    ];
    const out = forageNodeBriefs(nodes, undefined, NOW, ORIGIN);
    expect(out.map((n) => n.nodeId)).toEqual(['n:timber', 'n:berry', 'n:egg', 'n:raw', 'n:wheat']);
    expect(out.map((n) => n.dist)).toEqual([10, 12, 12, 12, 12]);
    expect(out.every((n) => n.ready)).toBe(true);
    expect(forageNodeBriefs(nodes, new Map(), NOW, ORIGIN).every((n) => n.ready)).toBe(true);
  });

  test('只保留 berry / egg / raw_meat / wheat / timber 五类节点', () => {
    const nodes = [
      node('n:stone', 'stone', 1, 0),
      node('n:berry', 'berry', 2, 0),
      node('n:clay', 'clay', 3, 0),
      node('n:egg', 'egg', 4, 0),
      node('n:raw', 'raw_meat', 5, 0),
      node('n:herb', 'herb', 6, 0),
      node('n:wheat', 'wheat', 7, 0),
      node('n:timber', 'timber', 8, 0),
      node('n:wool', 'wool', 9, 0),
      node('n:iron', 'iron_ore', 10, 0),
      node('n:prism', 'prism_shard', 11, 0),
    ];
    const out = forageNodeBriefs(nodes, undefined, NOW, ORIGIN);
    expect(out.map((n) => n.itemId)).toEqual(['berry', 'egg', 'raw_meat', 'wheat', 'timber']);
    expect(out.map((n) => n.nodeId)).toEqual(['n:berry', 'n:egg', 'n:raw', 'n:wheat', 'n:timber']);
  });

  test('就绪边界、冷却与缺失条目；按 (dist, nodeId) 排序并相对 actorPos 计算 dist', () => {
    const nodes = [
      node('b:egg', 'egg', 0, 10),
      node('a:berry', 'berry', 10, 0),
      node('d:timber', 'timber', 0, -10),
      node('c:wheat', 'wheat', -10, 0),
    ];
    const readyAt = new Map<string, number>([
      ['a:berry', NOW - 1],
      ['b:egg', NOW],
      ['c:wheat', NOW + 1],
    ]);
    const out = forageNodeBriefs(nodes, readyAt, NOW, { x: 10, z: 0 });

    // b:egg 与 d:timber 等距，nodeId 'b:egg' < 'd:timber'；d:timber 无冷却记录 → 就绪
    expect(out.map((n) => n.nodeId)).toEqual(['a:berry', 'b:egg', 'd:timber', 'c:wheat']);
    expect(out.map((n) => n.ready)).toEqual([true, true, true, false]);
    expect(out[0]?.dist).toBe(0);
    expect(out[1]?.dist).toBeCloseTo(Math.sqrt(200), 10);
    expect(out[2]?.dist).toBeCloseTo(Math.sqrt(200), 10);
    expect(out[3]?.dist).toBe(20);
  });
});

describe('v4.1A senses.perceive forageNodes 接线', () => {
  test('0_0 返回全量五类目标节点，合并就绪状态，保留 resources 的 14m 过滤', () => {
    const eggId = '0_0:forage:4:egg';
    const cooldown = new Map<string, number>([[eggId, NOW + 60_000]]);
    const { actor, senses } = bootSenses(ORIGIN, cooldown);
    const seen = senses.perceive(
      { actor, persona: 'p', home: { x: 0, z: 0 }, isMoving: false, activity: '' },
      senses.survey(),
    );

    // resources 原样保留 14m 过滤与只按 dist 排序：以 (0,0) 为起点只剩 stone
    expect(seen.resources?.map((n) => n.nodeId)).toEqual(['0_0:node:7:stone']);
    expect(seen.resources?.every((n) => n.dist <= 14)).toBe(true);
    expect(seen.resources?.some((n) => n.itemId === 'egg')).toBe(false);

    // forageNodes 与 Daemon 同口径：全量五类、附 ready/dist、按 (dist, nodeId) 排序
    const nodes = seen.forageNodes ?? [];
    expect(nodes.map((n) => n.nodeId)).toEqual([
      '0_0:forage:4:egg',
      '0_0:node:4:timber',
      '0_0:forage:2:wheat',
      '0_0:node:10:timber',
      '0_0:forage:3:raw_meat',
      '0_0:forage:0:berry',
    ]);
    expect(nodes.map((n) => n.itemId)).toEqual(['egg', 'timber', 'wheat', 'timber', 'raw_meat', 'berry']);
    expect(nodes.filter((n) => n.ready)).toHaveLength(5);
    expect(nodes.find((n) => n.nodeId === eggId)?.ready).toBe(false);
    expect(nodes.every((n) => ['berry', 'egg', 'raw_meat', 'wheat', 'timber'].includes(n.itemId))).toBe(true);
    expect(nodes.some((n) => n.dist > 14 && n.dist <= 25)).toBe(true);
    expect(nodes[0]?.dist).toBeCloseTo(Math.hypot(11.5, 8.4), 6);
    expect(nodes.at(-1)?.dist).toBeCloseTo(Math.hypot(24, -2.2), 6);
  });

  test('未提供 nodeReadyAt 时所有 forageNodes 就绪，且只来自当前 actor 所在 chunk', () => {
    const { actor, senses } = bootSenses(ORIGIN);
    const seen = senses.perceive(
      { actor, persona: 'p', home: { x: 0, z: 0 }, isMoving: false, activity: '' },
      senses.survey(),
    );
    expect(seen.forageNodes).toHaveLength(6);
    expect(seen.forageNodes.every((n) => n.ready)).toBe(true);
    expect(seen.forageNodes.every((n) => n.nodeId.startsWith('0_0:'))).toBe(true);
  });
});

describe('v4.1A 浏览器 applyAffordance：station_* 与 drop_item', () => {
  const ME = () => perception({ ownerPeerId: PEER, pos: ORIGIN, home: { x: 0, z: 0 } });
  const stove = (dist: number) => ({
    artifactId: 'stove', name: 'Stove', stateText: '', accessRule: 'public' as const, x: 5, z: 0, dist, durabilityRatio: 1,
  });
  const run = (option: AffordanceOption, mind = createMind(0)) =>
    applyAffordance(ME(), mind, option, '', AT, () => 0);

  test('station_insert：fuel 与 input 的近处/远处分支，默认 slot 归 input', () => {
    const nearFuel = run({
      index: 0, kind: 'station_insert', label: 'fuel', artifact: stove(2), itemId: 'timber', stationSlot: 'fuel',
    });
    expect(nearFuel.actions).toEqual([
      { type: 'station_insert', artifactId: 'stove', slot: 'fuel', itemId: 'timber', qty: 1 },
    ]);
    expect(nearFuel.mind.restUntil).toBe(AT + 4_000);

    const farInput = run({
      index: 0, kind: 'station_insert', label: 'input', artifact: stove(5), itemId: 'raw_meat', stationSlot: 'input',
    });
    expect(farInput.actions).toEqual([
      { type: 'goto', x: 5, z: 0 },
      { type: 'station_insert', artifactId: 'stove', slot: 'input', itemId: 'raw_meat', qty: 1 },
    ]);

    const nearInput = run({
      index: 0, kind: 'station_insert', label: 'input', artifact: stove(2), itemId: 'raw_meat', stationSlot: 'input',
    });
    expect(nearInput.actions).toEqual([
      { type: 'station_insert', artifactId: 'stove', slot: 'input', itemId: 'raw_meat', qty: 1 },
    ]);

    const defaultSlot = run({
      index: 0, kind: 'station_insert', label: 'default', artifact: stove(2), itemId: 'timber',
    });
    expect(defaultSlot.actions).toEqual([
      { type: 'station_insert', artifactId: 'stove', slot: 'input', itemId: 'timber', qty: 1 },
    ]);
  });

  test('station_take：近处/远处与显式槽位，缺参返回空动作且不改 mind', () => {
    const near = run({ index: 0, kind: 'station_take', label: 'take', artifact: stove(2) });
    expect(near.actions).toEqual([{ type: 'station_take', artifactId: 'stove', slot: 'output' }]);
    expect(near.mind.restUntil).toBe(AT + 4_000);

    const far = run({
      index: 0, kind: 'station_take', label: 'take', artifact: stove(5), stationSlot: 'input',
    });
    expect(far.actions).toEqual([
      { type: 'goto', x: 5, z: 0 },
      { type: 'station_take', artifactId: 'stove', slot: 'input' },
    ]);

    const mind = createMind(0);
    for (const option of [
      { index: 0, kind: 'station_insert', label: 'no-artifact', itemId: 'timber' },
      { index: 0, kind: 'station_insert', label: 'no-item', artifact: stove(2) },
      { index: 0, kind: 'station_take', label: 'no-artifact' },
    ] as AffordanceOption[]) {
      const res = run(option, mind);
      expect(res.actions).toEqual([]);
      expect(res.mind).toBe(mind);
    }
  });

  test('drop_item 不产生任何动作，即使带坐标也不落 default，且 mind 引用不变', () => {
    const mind = createMind(0);
    for (const option of [
      { index: 0, kind: 'drop_item', label: '丢一格', slotIndex: 0, x: 9, z: 9 },
      { index: 0, kind: 'drop_item', label: '丢一格', slotIndex: 3 },
    ] as AffordanceOption[]) {
      const res = run(option, mind);
      expect(res.actions).toEqual([]);
      expect(res.mind).toBe(mind);
    }
  });
});
