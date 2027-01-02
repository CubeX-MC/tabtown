import { describe, expect, test } from 'vitest';
import { ConversationManager } from '../packages/core/src/agent/conversation';
import {
  applyAffordance,
  buildAffordances,
  buildRuntimeAffordances,
  createMind,
  type AffordanceOption,
  type Mind,
} from '../src/agent/engines/fsmEngine';
import type { Perception } from '../src/agent/types';
import { perception } from './helpers';

type Artifact = NonNullable<AffordanceOption['artifact']>;
type Ruin = NonNullable<AffordanceOption['ruin']>;
type Blueprint = NonNullable<AffordanceOption['blueprint']>;
type Note = NonNullable<AffordanceOption['note']>;
type Line = NonNullable<AffordanceOption['line']>;
type OptPatch = Partial<Omit<AffordanceOption, 'kind' | 'index' | 'label'>>;

const NOW = 20_000;
const PEER = 'a'.repeat(64);
const ORIGIN = { x: 0, y: 0, z: 0 };
const RNG = () => 0;

const meAt = (patch: Partial<Perception> = {}): Perception =>
  perception({ ownerPeerId: PEER, pos: ORIGIN, home: { x: 0, z: 0 }, ...patch });

const artifact = (id = 'stove', patch: Partial<Artifact> = {}): Artifact => ({
  artifactId: id,
  name: id,
  stateText: '',
  accessRule: 'public',
  x: 2,
  z: 0,
  dist: 2,
  durabilityRatio: 1,
  ...patch,
});

const option = (kind: AffordanceOption['kind'], patch: OptPatch = {}): AffordanceOption => ({
  index: 0,
  kind,
  label: kind,
  ...patch,
});

const apply = (
  opt: AffordanceOption,
  config: {
    me?: Perception;
    mind?: Mind;
    speech?: string;
    rng?: () => number;
    conversation?: ConversationManager;
  } = {},
) => {
  const initialMind = config.mind ?? createMind(0);
  const result = applyAffordance(
    config.me ?? meAt(),
    initialMind,
    opt,
    config.speech ?? '',
    NOW,
    config.rng ?? RNG,
    config.conversation,
  );
  return { initialMind, ...result };
};

const expectNoop = (result: ReturnType<typeof apply>): void => {
  expect(result.actions).toEqual([]);
  expect(result.mind).toBe(result.initialMind);
};

const hearLine = (patch: Partial<Line> = {}): Line => ({
  id: 'h1',
  fromId: 'p1',
  fromName: '甲',
  fromKind: 'agent',
  text: '0123456789abcdefXYZ',
  isAddressed: true,
  ...patch,
});

const note = (patch: Partial<Note> = {}): Note => ({
  id: 'n1',
  title: '公告',
  body: '正文',
  author: '镇长',
  isMine: false,
  ...patch,
});

const ruin = (patch: Partial<Ruin> = {}): Ruin => ({
  id: 'r1',
  name: '旧井',
  x: 5,
  z: 6,
  chunk: '0_0',
  ageMs: 10,
  ...patch,
});

const blueprint = (patch: Partial<Blueprint> = {}): Blueprint => ({
  id: 'bp1',
  name: '蓝图',
  x: 8,
  z: 9,
  chunk: '0_0',
  required: 3,
  ...patch,
});

const furniture = (id: string, prefabId: 'bench' | 'lamp', x: number, z: number): Perception['furniture'][number] => ({
  id,
  prefabId,
  x,
  z,
  rotY: 0,
  origin: { x, z },
  movedBy: null,
});

const TIMER_OPTS = { setTimeout: () => 0, clearTimeout: () => {} };
const conversationWith = (partnerId: string): ConversationManager => {
  const conversation = new ConversationManager(3, 1_000, TIMER_OPTS);
  conversation.invite(partnerId, 'agent', NOW);
  return conversation;
};

describe('v4.1A applyAffordance 全分支覆盖：基础动作', () => {
  test('approach_artifact：有效与缺 artifact', () => {
    const res = apply(option('approach_artifact', { artifact: artifact('statue', { x: 7, z: 8 }) }));
    expect(res.actions).toEqual([{ type: 'goto', x: 7, z: 8 }]);
    expect(res.mind.restUntil).toBe(NOW + 2_000);
    expectNoop(apply(option('approach_artifact')));
  });

  test('leave：完整坐标、缺参、仅一个坐标', () => {
    const moved = apply(option('leave', { x: 7, z: 8 }));
    expect(moved.actions).toEqual([{ type: 'goto', x: 7, z: 8 }]);
    expect(moved.mind.restUntil).toBe(NOW + 2_000);
    expectNoop(apply(option('leave')));
    expectNoop(apply(option('leave', { x: 7 })));
  });

  test('artifact_action 组：八种 kind 的有效近/远、available=false 与缺 artifact', () => {
    const kinds = [
      'bake_bread', 'warm_up', 'add_fuel', 'take_output',
      'store_item', 'take_item', 'read_sign', 'leave_message',
    ] as const;

    for (const kind of kinds) {
      const near = apply(option(kind, { artifact: artifact('stove', { x: 2, z: 0 }), available: true }), { speech: ' 你好 ' });
      expect(near.mind.restUntil, kind).toBe(NOW + 4_000);
      expect(near.actions, kind).toEqual([
        {
          type: 'artifact_action',
          artifactId: 'stove',
          action: kind,
          x: 2,
          z: 0,
          ...(kind === 'leave_message' ? { speech: '你好' } : {}),
        },
      ]);

      const far = apply(option(kind, { artifact: artifact('stove', { x: 4, z: 0 }) }));
      expect(far.actions, kind).toEqual([
        { type: 'goto', x: 4, z: 0 },
        { type: 'artifact_action', artifactId: 'stove', action: kind, x: 4, z: 0 },
      ]);

      expectNoop(apply(option(kind, { artifact: artifact('stove'), available: false })));
      expectNoop(apply(option(kind)));
    }
  });
});

describe('v4.1A applyAffordance 全分支覆盖：社交与物件', () => {
  test('reply：无会话/有会话 IDLE/不同伙伴/同伙伴/冷却，clean 与空 id', () => {
    const base = hearLine();
    const solo = apply(option('reply', { line: base }), { speech: ' 好的 ' });
    expect(solo.actions).toEqual([{
      type: 'say', text: '好的', toId: 'p1', topic: '0123456789abcdef', replyTo: 'h1',
    }]);
    expect(solo.mind.spokeAt).toBe(NOW);
    expect(solo.mind.restUntil).toBe(NOW + 4_000);

    const emote = apply(option('reply', { line: hearLine({ id: '' }) }));
    expect(emote.actions).toEqual([{ type: 'emote', symbol: '？' }]);
    expectNoop(apply(option('reply')));

    const idle = new ConversationManager(3, 1_000, TIMER_OPTS);
    const idleRes = apply(option('reply', { line: base }), { conversation: idle, speech: '嗯' });
    expect(idleRes.actions[0]).toMatchObject({ type: 'say', text: '嗯', toId: 'p1' });
    idle.dispose();

    const busyOther = conversationWith('other');
    expectNoop(apply(option('reply', { line: base }), { conversation: busyOther }));
    busyOther.dispose();

    const samePartner = conversationWith('p1');
    const allowed = apply(option('reply', { line: base }), { conversation: samePartner, speech: '好' });
    expect(allowed.actions[0]).toMatchObject({ type: 'say', text: '好', toId: 'p1' });
    samePartner.dispose();

    const cooling = conversationWith('p1');
    cooling.end(NOW);
    expectNoop(apply(option('reply', { line: base }), { conversation: cooling }));
    cooling.dispose();
  });

  test('echo_chat：line 守卫、缺 fromPeerId/seq、mirror 追加与 say 附加', () => {
    const base = hearLine({ fromPeerId: 'peer-1', seq: 7 });
    const firstMind: Mind = { ...createMind(0), echoedIds: undefined };
    const first = apply(option('echo_chat', { line: base }), { mind: firstMind });
    expect(first.actions).toEqual([{ type: 'echo_chat', targetPeerId: 'peer-1', targetSeq: 7, lineId: 'h1' }]);
    expect(first.mind.echoedIds).toEqual(['h1']);
    expect(first.mind.restUntil).toBe(NOW + 4_000);

    const secondMind: Mind = { ...createMind(0), echoedIds: ['old'] };
    const second = apply(
      option('echo_chat', { line: hearLine({ id: 'h3', fromPeerId: 'peer-2', seq: 2 }) }),
      { mind: secondMind, speech: ' 回声 ' },
    );
    expect(second.actions).toEqual([
      { type: 'echo_chat', targetPeerId: 'peer-2', targetSeq: 2, lineId: 'h3' },
      { type: 'say', text: '回声', toId: 'p1' },
    ]);
    expect(second.mind.echoedIds).toEqual(['old', 'h3']);

    expectNoop(apply(option('echo_chat')));
    expectNoop(apply(option('echo_chat', { line: hearLine({ fromPeerId: undefined, seq: 7 }) })));
    expectNoop(apply(option('echo_chat', { line: hearLine({ fromPeerId: 'peer-1', seq: undefined }) })));
    expectNoop(apply(option('echo_chat', { line: hearLine({ fromPeerId: 'peer-1', seq: 0 }) })));
  });

  test('restore_ruin 与 join_ritual：缺参守卫、restoredIds 有无、冷却与休息时间', () => {
    const noRestored: Mind = { ...createMind(0), restoredIds: undefined };
    const first = apply(option('restore_ruin', { ruin: ruin() }), { mind: noRestored });
    expect(first.actions).toEqual([{ type: 'restore_ruin', propId: 'r1', x: 5, z: 6 }]);
    expect(first.mind.restoredIds).toEqual(['r1']);
    expect(first.mind.nextRestoreAt).toBe(NOW + 60_000);
    expect(first.mind.restUntil).toBe(NOW + 6_000);

    const second = apply(option('restore_ruin', { ruin: ruin({ id: 'r2' }) }), {
      mind: { ...createMind(0), restoredIds: ['old'] },
    });
    expect(second.mind.restoredIds).toEqual(['old', 'r2']);
    expectNoop(apply(option('restore_ruin')));

    const joined = apply(option('join_ritual', { blueprint: blueprint() }));
    expect(joined.actions).toEqual([{ type: 'join_ritual', blueprintPropId: 'bp1', x: 8, z: 9 }]);
    expect(joined.mind.restUntil).toBe(NOW + 8_000);
    expectNoop(apply(option('join_ritual')));
  });

  test('mutate_artifact：已知/未知模板、clean 回退、近/远与缺 artifact', () => {
    const nearKnown = apply(option('mutate_artifact', {
      artifact: artifact('stove', { catalogId: 'cooking_stove', x: 2, z: 0, dist: 2 }),
    }));
    expect(nearKnown.actions).toEqual([{
      type: 'mutate_artifact', artifactId: 'stove', actionVerb: 'cook', newStateText: 'Simmering pumpkin soup',
    }]);
    expect(nearKnown.mind.restUntil).toBe(NOW + 5_000);

    const farKnown = apply(option('mutate_artifact', {
      artifact: artifact('stove', { catalogId: 'cooking_stove', x: 5, z: 0, dist: 4 }),
    }), { speech: ' 新状态 ' });
    expect(farKnown.actions).toEqual([
      { type: 'goto', x: 5, z: 0 },
      { type: 'mutate_artifact', artifactId: 'stove', actionVerb: 'cook', newStateText: '新状态' },
    ]);

    const nearUnknown = apply(option('mutate_artifact', {
      artifact: artifact('plain', { x: 2, z: 0, dist: 2 }),
    }));
    expect(nearUnknown.actions).toEqual([{
      type: 'mutate_artifact', artifactId: 'plain', actionVerb: '互动', newStateText: '刚被驻足照看过',
    }]);

    const farUnknown = apply(option('mutate_artifact', {
      artifact: artifact('plain', { x: 5, z: 0, dist: 4 }),
    }));
    expect(farUnknown.actions).toEqual([
      { type: 'goto', x: 5, z: 0 },
      { type: 'mutate_artifact', artifactId: 'plain', actionVerb: '互动', newStateText: '刚被驻足照看过' },
    ]);
    expectNoop(apply(option('mutate_artifact')));
  });

  test('create_artifact / build_blueprint / place_voxel：clean 与随机回退分支', () => {
    const cleaned = apply(option('create_artifact'), { speech: ' 我的石头 ' });
    expect(cleaned.actions).toEqual([{
      type: 'create_artifact', name: '我的石头', stateText: '我的石头', accessRule: 'public', portable: false,
    }]);
    expect(cleaned.mind.restUntil).toBe(NOW + 6_000);

    const empty = apply(option('create_artifact'));
    expect(empty.actions).toEqual([{
      type: 'create_artifact', name: '路边记事石', stateText: '欢迎大家留言互动', accessRule: 'public', portable: false,
    }]);

    const built = apply(option('build_blueprint', { blueprintId: 'hut' }), { speech: ' 凉亭 ' });
    expect(built.actions).toEqual([{
      type: 'build_blueprint', blueprintId: 'hut', x: 6, z: 0, label: '凉亭',
    }]);
    expect(built.mind.restUntil).toBe(NOW + 8_000);
    expect(built.mind.nextBuildAt).toBe(NOW + 600_000);

    const builtFallback = apply(option('build_blueprint'));
    expect(builtFallback.actions).toEqual([{ type: 'build_blueprint', blueprintId: 'pavilion', x: 6, z: 0 }]);

    const placed = apply(option('place_voxel', { voxelPos: { x: 2, y: 3, z: 4, material: 5 } }));
    expect(placed.actions).toEqual([{ type: 'place_voxel', x: 2, y: 3, z: 4, material: 5 }]);
    expect(placed.mind.restUntil).toBe(NOW + 4_000);

    const placedFallback = apply(option('place_voxel'));
    expect(placedFallback.actions).toEqual([{ type: 'place_voxel', x: 0, y: 0, z: 0, material: 1 }]);
  });

  test('read_note / answer_question / greet / travel_chunk：成功、空答与缺参', () => {
    const read = apply(option('read_note', { note: note() }), {
      mind: { ...createMind(0), readIds: ['old'] },
    });
    expect(read.actions).toEqual([{ type: 'goto', x: 7.2, z: -6.4 }]);
    expect(read.mind.readIds).toEqual(['old', 'n1']);
    expect(read.mind.spokeAt).toBe(NOW);
    expect(read.mind.restUntil).toBe(NOW + 5_000);
    expectNoop(apply(option('read_note')));

    const answered = apply(option('answer_question', { note: note() }), { speech: ' 回答 ' });
    expect(answered.actions).toEqual([{ type: 'answer', questionId: 'n1', title: '公告', body: '回答' }]);
    expect(answered.mind.answeredIds).toEqual(['n1']);
    expect(answered.mind.spokeAt).toBe(NOW);

    const answeredEmpty = apply(option('answer_question', { note: note() }));
    expect(answeredEmpty.actions).toEqual([]);
    expect(answeredEmpty.mind.answeredIds).toEqual(['n1']);
    expect(answeredEmpty.mind.restUntil).toBe(NOW + 5_000);
    expectNoop(apply(option('answer_question')));

    const greeted = apply(option('greet', { targetId: 't1' }), { speech: ' 你好 ' });
    expect(greeted.actions).toEqual([
      { type: 'wave' },
      { type: 'say', text: '你好', toId: 't1', topic: '问候' },
    ]);
    expect(greeted.mind.greeted).toEqual({ t1: NOW });
    expect(greeted.mind.spokeAt).toBe(NOW);
    expect(greeted.mind.restUntil).toBe(NOW + 4_000);

    const waved = apply(option('greet', { targetId: 't1' }));
    expect(waved.actions).toEqual([{ type: 'wave' }]);
    expectNoop(apply(option('greet')));

    const traveled = apply(option('travel_chunk', { chunkTarget: { cx: 1, cz: -2 } }));
    expect(traveled.actions).toEqual([{ type: 'travel_chunk', cx: 1, cz: -2 }]);
    expect(traveled.mind.restUntil).toBe(NOW + 10_000);
    expectNoop(apply(option('travel_chunk')));
  });

  test('sit：artifact 近/远，家具凳子的跳过/远/近与找不到', () => {
    const nearArt = apply(option('sit', { artifact: artifact('bench', { x: 2, z: 0, dist: 2 }) }));
    expect(nearArt.actions).toEqual([{ type: 'sit_artifact', artifactId: 'bench', x: 2, z: 0 }]);
    expect(nearArt.mind.restUntil).toBe(NOW + 9_000);

    const farArt = apply(option('sit', { artifact: artifact('bench', { x: 5, z: 0, dist: 5 }) }));
    expect(farArt.actions).toEqual([
      { type: 'goto', x: 5, z: 0 },
      { type: 'sit_artifact', artifactId: 'bench', x: 5, z: 0 },
    ]);

    const found = apply(option('sit'), {
      me: meAt({
        furniture: [
          furniture('f-lamp', 'lamp', 1, 0),
          furniture('f-far', 'bench', 20, 0),
          furniture('f-near', 'bench', 3, 0),
        ],
      }),
    });
    expect(found.actions).toEqual([
      { type: 'goto', x: 3, z: 0 },
      { type: 'gesture', anim: 'sit', ms: 8_000 },
    ]);
    expect(found.mind.restUntil).toBe(NOW + 9_000);

    expectNoop(apply(option('sit'), {
      me: meAt({ furniture: [furniture('f-lamp', 'lamp', 1, 0), furniture('f-far', 'bench', 20, 0)] }),
    }));
  });

  test('distress_call / consume_item', () => {
    const distress = apply(option('distress_call'));
    expect(distress.actions).toEqual([{ type: 'distress_call' }]);
    expect(distress.mind.restUntil).toBe(NOW + 6_000);

    const ate = apply(option('consume_item', { itemId: 'cooked_meat' }));
    expect(ate.actions).toEqual([{ type: 'consume_item', itemId: 'cooked_meat' }]);
    expect(ate.mind.restUntil).toBe(NOW + 2_000);
    expectNoop(apply(option('consume_item')));
  });
});

describe('v4.1A applyAffordance 全分支覆盖：合作、救援与建材', () => {
  test('revive_actor：缺参、近/远、缺坐标与仅一个坐标', () => {
    const far = apply(option('revive_actor', {
      targetId: 'downed', itemId: 'cooked_meat', x: 3, z: 0,
    }));
    expect(far.actions).toEqual([
      { type: 'goto', x: 3, z: 0 },
      { type: 'revive_actor', targetId: 'downed', itemId: 'cooked_meat' },
    ]);
    expect(far.mind.restUntil).toBe(NOW + 3_000);

    const near = apply(option('revive_actor', { targetId: 'downed', itemId: 'bandage', x: 1, z: 1 }));
    expect(near.actions).toEqual([{ type: 'revive_actor', targetId: 'downed', itemId: 'bandage' }]);

    const noCoords = apply(option('revive_actor', { targetId: 'downed', itemId: 'bread' }));
    expect(noCoords.actions).toEqual([{ type: 'revive_actor', targetId: 'downed', itemId: 'bread' }]);

    const onlyX = apply(option('revive_actor', { targetId: 'downed', itemId: 'bread', x: 1 }));
    expect(onlyX.actions).toEqual([{ type: 'revive_actor', targetId: 'downed', itemId: 'bread' }]);

    expectNoop(apply(option('revive_actor', { itemId: 'bread', x: 3, z: 0 })));
    expectNoop(apply(option('revive_actor', { targetId: 'downed', x: 3, z: 0 })));
  });

  test('assist_haul：缺 targetId/x/z、近/远', () => {
    const near = apply(option('assist_haul', { targetId: 'haul1', x: 1, z: 0 }));
    expect(near.actions).toEqual([{ type: 'assist_haul', artifactId: 'haul1', x: 1, z: 0 }]);
    expect(near.mind.restUntil).toBe(NOW + 8_000);

    const far = apply(option('assist_haul', { targetId: 'haul1', x: 3, z: 0 }));
    expect(far.actions).toEqual([
      { type: 'goto', x: 3, z: 0 },
      { type: 'assist_haul', artifactId: 'haul1', x: 3, z: 0 },
    ]);

    expectNoop(apply(option('assist_haul', { x: 3, z: 0 })));
    expectNoop(apply(option('assist_haul', { targetId: 'haul1', z: 0 })));
    expectNoop(apply(option('assist_haul', { targetId: 'haul1', x: 3 })));
  });

  test('start_haul / finish_haul / repair_artifact：缺参、近/远', () => {
    const nearStart = apply(option('start_haul', { artifact: artifact('crate', { x: 2, z: 0, dist: 2 }) }));
    expect(nearStart.actions).toEqual([{ type: 'start_haul', artifactId: 'crate', x: 2, z: 0 }]);
    expect(nearStart.mind.restUntil).toBe(NOW + 6_000);

    const farStart = apply(option('start_haul', { artifact: artifact('crate', { x: 5, z: 0, dist: 5 }) }));
    expect(farStart.actions).toEqual([
      { type: 'goto', x: 5, z: 0 },
      { type: 'start_haul', artifactId: 'crate', x: 5, z: 0 },
    ]);
    expectNoop(apply(option('start_haul')));

    const finished = apply(option('finish_haul', { targetId: 'haul1', x: 3, z: 4 }));
    expect(finished.actions).toEqual([{ type: 'finish_haul', artifactId: 'haul1', x: 3, z: 4 }]);
    expect(finished.mind.restUntil).toBe(NOW + 3_000);
    expectNoop(apply(option('finish_haul', { x: 3, z: 4 })));
    expectNoop(apply(option('finish_haul', { targetId: 'haul1', z: 4 })));
    expectNoop(apply(option('finish_haul', { targetId: 'haul1', x: 3 })));

    const nearRepair = apply(option('repair_artifact', {
      artifact: artifact('bench', { x: 2, z: 0, dist: 2 }), itemId: 'timber',
    }));
    expect(nearRepair.actions).toEqual([
      { type: 'repair_artifact', artifactId: 'bench', itemId: 'timber', x: 2, z: 0 },
    ]);
    expect(nearRepair.mind.restUntil).toBe(NOW + 6_000);

    const farRepair = apply(option('repair_artifact', {
      artifact: artifact('bench', { x: 5, z: 0, dist: 5 }), itemId: 'timber',
    }));
    expect(farRepair.actions).toEqual([
      { type: 'goto', x: 5, z: 0 },
      { type: 'repair_artifact', artifactId: 'bench', itemId: 'timber', x: 5, z: 0 },
    ]);
    expectNoop(apply(option('repair_artifact', { itemId: 'timber' })));
    expectNoop(apply(option('repair_artifact', { artifact: artifact('bench') })));
  });

  test('restore_relic：缺参、restoredIds 有无、近/远', () => {
    const noRestored: Mind = { ...createMind(0), restoredIds: undefined };
    const near = apply(option('restore_relic', { relicId: 'relic1', x: 2, z: 0 }), { mind: noRestored });
    expect(near.actions).toEqual([{ type: 'restore_relic', relicId: 'relic1', x: 2, z: 0 }]);
    expect(near.mind.restoredIds).toEqual(['relic1']);
    expect(near.mind.nextRestoreAt).toBe(NOW + 60_000);
    expect(near.mind.restUntil).toBe(NOW + 4_000);

    const far = apply(option('restore_relic', { relicId: 'relic2', x: 3, z: 0 }), {
      mind: { ...createMind(0), restoredIds: ['old'] },
    });
    expect(far.actions).toEqual([
      { type: 'goto', x: 3, z: 0 },
      { type: 'restore_relic', relicId: 'relic2', x: 3, z: 0 },
    ]);
    expect(far.mind.restoredIds).toEqual(['old', 'relic2']);

    expectNoop(apply(option('restore_relic', { x: 1, z: 0 })));
    expectNoop(apply(option('restore_relic', { relicId: 'r', z: 0 })));
    expectNoop(apply(option('restore_relic', { relicId: 'r', x: 1 })));
  });

  test('gramophone_* 与 shelf_*：缺参、近/远、slotIndex 默认值', () => {
    const nearInsert = apply(option('gramophone_insert', {
      artifact: artifact('gram', { x: 2, z: 0, dist: 2 }), slotIndex: 0,
    }));
    expect(nearInsert.actions).toEqual([
      { type: 'gramophone_insert', artifactId: 'gram', slotIndex: 0, x: 2, z: 0 },
    ]);
    expect(nearInsert.mind.restUntil).toBe(NOW + 4_000);
    const farInsert = apply(option('gramophone_insert', {
      artifact: artifact('gram', { x: 5, z: 0, dist: 5 }), slotIndex: 2,
    }));
    expect(farInsert.actions).toEqual([
      { type: 'goto', x: 5, z: 0 },
      { type: 'gramophone_insert', artifactId: 'gram', slotIndex: 2, x: 5, z: 0 },
    ]);
    expectNoop(apply(option('gramophone_insert', { slotIndex: 0 })));
    expectNoop(apply(option('gramophone_insert', { artifact: artifact('gram') })));

    const nearEject = apply(option('gramophone_eject', { artifact: artifact('gram', { x: 2, z: 0, dist: 2 }) }));
    expect(nearEject.actions).toEqual([{ type: 'gramophone_eject', artifactId: 'gram', x: 2, z: 0 }]);
    expect(nearEject.mind.restUntil).toBe(NOW + 3_000);
    const farEject = apply(option('gramophone_eject', { artifact: artifact('gram', { x: 5, z: 0, dist: 5 }) }));
    expect(farEject.actions).toEqual([
      { type: 'goto', x: 5, z: 0 },
      { type: 'gramophone_eject', artifactId: 'gram', x: 5, z: 0 },
    ]);
    expectNoop(apply(option('gramophone_eject')));

    const nearToggle = apply(option('gramophone_toggle', { artifact: artifact('gram', { x: 2, z: 0, dist: 2 }) }));
    expect(nearToggle.actions).toEqual([{ type: 'gramophone_toggle', artifactId: 'gram', x: 2, z: 0 }]);
    expect(nearToggle.mind.restUntil).toBe(NOW + 3_000);
    const farToggle = apply(option('gramophone_toggle', { artifact: artifact('gram', { x: 5, z: 0, dist: 5 }) }));
    expect(farToggle.actions).toEqual([
      { type: 'goto', x: 5, z: 0 },
      { type: 'gramophone_toggle', artifactId: 'gram', x: 5, z: 0 },
    ]);
    expectNoop(apply(option('gramophone_toggle')));

    const nearShelfInsert = apply(option('shelf_insert', {
      artifact: artifact('shelf', { x: 2, z: 0, dist: 2 }), slotIndex: 1,
    }));
    expect(nearShelfInsert.actions).toEqual([
      { type: 'shelf_insert', artifactId: 'shelf', backpackSlotIndex: 1, x: 2, z: 0 },
    ]);
    expect(nearShelfInsert.mind.restUntil).toBe(NOW + 3_000);
    const farShelfInsert = apply(option('shelf_insert', {
      artifact: artifact('shelf', { x: 5, z: 0, dist: 5 }), slotIndex: 1,
    }));
    expect(farShelfInsert.actions).toEqual([
      { type: 'goto', x: 5, z: 0 },
      { type: 'shelf_insert', artifactId: 'shelf', backpackSlotIndex: 1, x: 5, z: 0 },
    ]);
    expectNoop(apply(option('shelf_insert', { slotIndex: 0 })));
    expectNoop(apply(option('shelf_insert', { artifact: artifact('shelf') })));

    const nearShelfTake = apply(option('shelf_take', {
      artifact: artifact('shelf', { x: 2, z: 0, dist: 2 }), slotIndex: 2,
    }));
    expect(nearShelfTake.actions).toEqual([
      { type: 'shelf_take', artifactId: 'shelf', sourceSlotIndex: 2, x: 2, z: 0 },
    ]);
    expect(nearShelfTake.mind.restUntil).toBe(NOW + 3_000);
    const farShelfTakeDefault = apply(option('shelf_take', {
      artifact: artifact('shelf', { x: 5, z: 0, dist: 5 }),
    }));
    expect(farShelfTakeDefault.actions).toEqual([
      { type: 'goto', x: 5, z: 0 },
      { type: 'shelf_take', artifactId: 'shelf', sourceSlotIndex: 0, x: 5, z: 0 },
    ]);
    expectNoop(apply(option('shelf_take')));
  });

  test('gather_resource：缺 targetId/x/z 与成功', () => {
    const gathered = apply(option('gather_resource', { targetId: 'node1', x: 4, z: 5 }));
    expect(gathered.actions).toEqual([{ type: 'gather_node', nodeId: 'node1', x: 4, z: 5 }]);
    expect(gathered.mind.restUntil).toBe(NOW + 4_000);
    expectNoop(apply(option('gather_resource', { x: 4, z: 5 })));
    expectNoop(apply(option('gather_resource', { targetId: 'node1', z: 5 })));
    expectNoop(apply(option('gather_resource', { targetId: 'node1', x: 4 })));
  });
});

describe('v4.1A applyAffordance 全分支覆盖：制作、生态与公共物件', () => {
  test('harvest_crop / water_crop：缺参、近/远', () => {
    for (const kind of ['harvest_crop', 'water_crop'] as const) {
      const near = apply(option(kind, { targetId: 'plot1', x: 2, z: 0 }));
      expect(near.actions, kind).toEqual([{ type: kind, plotId: 'plot1' }]);
      expect(near.mind.restUntil, kind).toBe(NOW + 4_000);

      const far = apply(option(kind, { targetId: 'plot1', x: 3, z: 0 }));
      expect(far.actions, kind).toEqual([
        { type: 'goto', x: 3, z: 0 },
        { type: kind, plotId: 'plot1' },
      ]);

      expectNoop(apply(option(kind, { x: 2, z: 0 })));
      expectNoop(apply(option(kind, { targetId: 'plot1', z: 0 })));
      expectNoop(apply(option(kind, { targetId: 'plot1', x: 2 })));
    }
  });

  test('feed_animal：缺 targetId/itemId/x/z、近/远', () => {
    const near = apply(option('feed_animal', { targetId: 'a1', itemId: 'wheat', x: 2, z: 0 }));
    expect(near.actions).toEqual([{ type: 'feed_animal', animalId: 'a1', itemId: 'wheat' }]);
    expect(near.mind.restUntil).toBe(NOW + 4_000);

    const far = apply(option('feed_animal', { targetId: 'a1', itemId: 'wheat', x: 3, z: 0 }));
    expect(far.actions).toEqual([
      { type: 'goto', x: 3, z: 0 },
      { type: 'feed_animal', animalId: 'a1', itemId: 'wheat' },
    ]);

    expectNoop(apply(option('feed_animal', { itemId: 'wheat', x: 2, z: 0 })));
    expectNoop(apply(option('feed_animal', { targetId: 'a1', x: 2, z: 0 })));
    expectNoop(apply(option('feed_animal', { targetId: 'a1', itemId: 'wheat', z: 0 })));
    expectNoop(apply(option('feed_animal', { targetId: 'a1', itemId: 'wheat', x: 2 })));
  });

  test('collect_animal_yield：缺参、近/远', () => {
    const near = apply(option('collect_animal_yield', { targetId: 'a1', x: 2, z: 0 }));
    expect(near.actions).toEqual([{ type: 'collect_animal', animalId: 'a1' }]);
    expect(near.mind.restUntil).toBe(NOW + 4_000);

    const far = apply(option('collect_animal_yield', { targetId: 'a1', x: 3, z: 0 }));
    expect(far.actions).toEqual([
      { type: 'goto', x: 3, z: 0 },
      { type: 'collect_animal', animalId: 'a1' },
    ]);

    expectNoop(apply(option('collect_animal_yield', { x: 2, z: 0 })));
    expectNoop(apply(option('collect_animal_yield', { targetId: 'a1', z: 0 })));
    expectNoop(apply(option('collect_animal_yield', { targetId: 'a1', x: 2 })));
  });

  test('station_insert / station_take / craft_recipe：缺参、近/远、slots', () => {
    const nearFuel = apply(option('station_insert', {
      artifact: artifact('stove', { x: 5, z: 0, dist: 2 }), itemId: 'timber', stationSlot: 'fuel',
    }));
    expect(nearFuel.actions).toEqual([
      { type: 'station_insert', artifactId: 'stove', slot: 'fuel', itemId: 'timber', qty: 1 },
    ]);
    expect(nearFuel.mind.restUntil).toBe(NOW + 4_000);

    const farInput = apply(option('station_insert', {
      artifact: artifact('stove', { x: 5, z: 0, dist: 5 }), itemId: 'raw_meat', stationSlot: 'input',
    }));
    expect(farInput.actions).toEqual([
      { type: 'goto', x: 5, z: 0 },
      { type: 'station_insert', artifactId: 'stove', slot: 'input', itemId: 'raw_meat', qty: 1 },
    ]);

    const defaultSlot = apply(option('station_insert', {
      artifact: artifact('stove', { x: 2, z: 0, dist: 2 }), itemId: 'raw_meat',
    }));
    expect(defaultSlot.actions).toEqual([
      { type: 'station_insert', artifactId: 'stove', slot: 'input', itemId: 'raw_meat', qty: 1 },
    ]);
    expectNoop(apply(option('station_insert', { itemId: 'timber' })));
    expectNoop(apply(option('station_insert', { artifact: artifact('stove') })));

    const nearTake = apply(option('station_take', { artifact: artifact('stove', { x: 5, z: 0, dist: 2 }) }));
    expect(nearTake.actions).toEqual([{ type: 'station_take', artifactId: 'stove', slot: 'output' }]);
    expect(nearTake.mind.restUntil).toBe(NOW + 4_000);

    const farTake = apply(option('station_take', {
      artifact: artifact('stove', { x: 5, z: 0, dist: 5 }), stationSlot: 'fuel',
    }));
    expect(farTake.actions).toEqual([
      { type: 'goto', x: 5, z: 0 },
      { type: 'station_take', artifactId: 'stove', slot: 'fuel' },
    ]);
    expectNoop(apply(option('station_take')));

    const nearCraft = apply(option('craft_recipe', {
      artifact: artifact('wb', { x: 2, z: 0, dist: 2 }), recipeId: 'bandage_herbs',
    }));
    expect(nearCraft.actions).toEqual([
      { type: 'craft_recipe', artifactId: 'wb', recipeId: 'bandage_herbs', count: 1 },
    ]);
    expect(nearCraft.mind.restUntil).toBe(NOW + 4_000);

    const farCraft = apply(option('craft_recipe', {
      artifact: artifact('wb', { x: 5, z: 0, dist: 5 }), recipeId: 'bandage_herbs',
    }));
    expect(farCraft.actions).toEqual([
      { type: 'goto', x: 5, z: 0 },
      { type: 'craft_recipe', artifactId: 'wb', recipeId: 'bandage_herbs', count: 1 },
    ]);
    expectNoop(apply(option('craft_recipe', { recipeId: 'bandage_herbs' })));
    expectNoop(apply(option('craft_recipe', { artifact: artifact('wb') })));
  });

  test('toggle_lamp / wish_fountain / play_piano：缺参、阈值近/远、phrase', () => {
    const nearLamp = apply(option('toggle_lamp', { artifact: artifact('lamp', { x: 3, z: 0, dist: 2.8 }) }));
    expect(nearLamp.actions).toEqual([{ type: 'toggle_lamp', artifactId: 'lamp', x: 3, z: 0 }]);
    expect(nearLamp.mind.restUntil).toBe(NOW + 4_000);
    const farLamp = apply(option('toggle_lamp', { artifact: artifact('lamp', { x: 3, z: 0, dist: 2.9 }) }));
    expect(farLamp.actions).toEqual([
      { type: 'goto', x: 3, z: 0 },
      { type: 'toggle_lamp', artifactId: 'lamp', x: 3, z: 0 },
    ]);
    expectNoop(apply(option('toggle_lamp')));

    const nearWish = apply(option('wish_fountain', { artifact: artifact('fountain', { x: 4, z: 0, dist: 4.2 }) }));
    expect(nearWish.actions).toEqual([{ type: 'wish_fountain', artifactId: 'fountain', x: 4, z: 0 }]);
    expect(nearWish.mind.restUntil).toBe(NOW + 5_000);
    const farWish = apply(option('wish_fountain', { artifact: artifact('fountain', { x: 4, z: 0, dist: 4.3 }) }));
    expect(farWish.actions).toEqual([
      { type: 'goto', x: 4, z: 0 },
      { type: 'wish_fountain', artifactId: 'fountain', x: 4, z: 0 },
    ]);
    expectNoop(apply(option('wish_fountain')));

    const nearPiano = apply(option('play_piano', {
      artifact: artifact('piano', { x: 2, z: 0, dist: 2.6 }),
    }), { speech: ' 曲子 ' });
    expect(nearPiano.actions).toEqual([
      { type: 'play_piano', artifactId: 'piano', x: 2, z: 0, phrase: '曲子' },
    ]);
    expect(nearPiano.mind.restUntil).toBe(NOW + 5_000);

    const farPiano = apply(option('play_piano', { artifact: artifact('piano', { x: 3, z: 0, dist: 2.7 }) }));
    expect(farPiano.actions).toEqual([
      { type: 'goto', x: 3, z: 0 },
      { type: 'play_piano', artifactId: 'piano', x: 3, z: 0 },
    ]);
    expectNoop(apply(option('play_piano')));
  });

  test('default 分支：带坐标 goto、仅一个坐标与 rng 漫游', () => {
    const withCoords = apply(option('wander', { x: 7, z: 8 }));
    expect(withCoords.actions).toEqual([{ type: 'goto', x: 7, z: 8 }]);
    expect(withCoords.mind.restUntil).toBe(NOW + 4_000);

    const onlyX = apply(option('wander', { x: 7 }));
    expect(onlyX.actions).toEqual([{ type: 'goto', x: 5, z: 0 }]);

    const wandered = apply(option('wander'));
    expect(wandered.actions).toEqual([{ type: 'goto', x: 5, z: 0 }]);
    expect(wandered.mind.restUntil).toBe(NOW + 4_000);
  });

  test('drop_item：不产生动作且 mind 引用不变', () => {
    const mind = createMind(0);
    for (const opt of [
      option('drop_item', { slotIndex: 0, x: 9, z: 9 }),
      option('drop_item'),
    ]) {
      const res = apply(opt, { mind });
      expect(res.actions).toEqual([]);
      expect(res.mind).toBe(mind);
    }
  });
});

describe('v4.1A buildRuntimeAffordances / buildAffordances 入口分支', () => {
  const nearby = [{ id: 'n1', name: '邻居', kind: 'agent' as const, dist: 2, pos: { x: 1, y: 0, z: 2 } }];
  const heard = [hearLine({ id: 'h1', fromId: 'n1', fromName: '邻居' })];

  test('buildRuntimeAffordances：默认参数、显式 planning、arrived 有无 arrivalReason', () => {
    const mind = createMind(0);
    const defaults = buildRuntimeAffordances(meAt(), mind, NOW, {});
    expect(defaults.length).toBeGreaterThan(0);
    expect(defaults.map((o) => o.index)).toEqual(defaults.map((_, index) => index));
    expect(defaults.at(-1)?.kind).toBe('wander');

    const planningOn = buildRuntimeAffordances(meAt({ greetingIds: ['n1'], nearby }), mind, NOW, {
      planning: true, rng: RNG,
    });
    expect(planningOn.length).toBeGreaterThan(0);
    expect(planningOn.map((o) => o.index)).toEqual(planningOn.map((_, index) => index));

    const planningOff = buildRuntimeAffordances(meAt({ greetingIds: ['n1'], nearby }), mind, NOW, {
      planning: false, rng: RNG,
    });
    expect(planningOff.length).toBeGreaterThan(0);
    expect(planningOff.map((o) => o.index)).toEqual(planningOff.map((_, index) => index));

    const arrived = buildRuntimeAffordances(meAt(), mind, NOW, {
      arrivedArtifact: artifact('pebble', { x: 3, z: 0, dist: 3 }),
      rng: RNG,
    });
    expect(arrived.length).toBeGreaterThan(0);
    expect(arrived.at(-1)?.kind).toBe('leave');
    expect(arrived.map((o) => o.index)).toEqual(arrived.map((_, index) => index));

    const arrivedWithReason = buildRuntimeAffordances(meAt(), mind, NOW, {
      arrivedArtifact: artifact('pebble', { x: 3, z: 0, dist: 3 }),
      arrivalReason: 'entered',
      rng: RNG,
    });
    expect(arrivedWithReason.length).toBeGreaterThan(0);
    expect(arrivedWithReason.at(-1)?.kind).toBe('leave');
  });

  test('buildAffordances：autonomous/shouldInitiate 回调与 heard 分支', () => {
    const noGreetingIds = buildAffordances(meAt({ nearby }), createMind(0), NOW, RNG);
    expect(noGreetingIds.length).toBeGreaterThan(0);
    expect(noGreetingIds.map((o) => o.index)).toEqual(noGreetingIds.map((_, index) => index));

    const autonomous = buildAffordances(meAt({ greetingIds: ['n1'], nearby }), createMind(0), NOW, RNG);
    expect(autonomous.some((o) => o.kind === 'greet')).toBe(true);

    const withHeard = buildAffordances(meAt({ greetingIds: ['n1'], nearby, heard }), createMind(0), NOW, RNG);
    expect(withHeard.length).toBeGreaterThan(0);
    expect(withHeard.map((o) => o.index)).toEqual(withHeard.map((_, index) => index));

    const notInList = buildAffordances(meAt({ greetingIds: [], nearby }), createMind(0), NOW, RNG);
    expect(notInList.length).toBeGreaterThan(0);
  });
});
