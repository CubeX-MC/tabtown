import { describe, expect, test, vi } from 'vitest';
import {
  ConversationManager, MAX_DYADIC_TURNS, PAIR_COOLDOWN_MS, actorIdFor, addressedTo, buildDeterministicDayPlan,
  cleanAgentSpeech, createErrandTracker, createSigner, createStandardBrain, crowdPenalty, filterInboxForCitizen,
  generateSecretKeyHex, groundedObservation, isLinkPayload, matchGreetingToClock, parseAgentToolCall, periodOf, townTimeLabel,
  type BrainTickInput, type ChatTurn,
} from '../packages/core/src/index';
import { createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import { createLoopbackBus } from '../packages/daemon/src/adapters/transport';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';
import { createAutonomousAgentLoop } from '../packages/daemon/src/fleet/agentLoop';
import { createConcurrencyQueue } from '../packages/daemon/src/fleet/llmQueue';
import { buildAffordances, createMind } from '../src/agent/engines/fsmEngine';
import { buildAffordancePrompt, buildPrompt } from '../src/agent/prompt';
import { perception } from './helpers';

const plaza = ['阿麦', '林馆长', '木匠', '花匠', '阿南', '小雨', '小北', '小杨', '园丁', '小丁', '老王'].map((name, i) => ({
  name, id: 'p' + i, pos: { x: i / 2, z: 0 }, conversation: new ConversationManager(),
}));
const [baker, librarian, carpenter] = plaza;
const line: ChatTurn = {
  actorId: 'p0', name: '阿麦', kind: 'agent', pos: { x: 0, z: 0 }, targetActorId: 'p1', text: '今天烤面包吗？',
};

describe('attention in an 11-citizen plaza', () => {
  test('only the named partner wakes, with no bystander dialogue in the inbox', () => {
    const now = 1_000;
    const awake = plaza.filter(p => p.conversation.receive(p, line, plaza, now));
    expect(awake.map(p => p.name)).toEqual(['林馆长']);
    const reply = { ...line, actorId: 'p1', name: '林馆长', pos: librarian!.pos, text: '要两份！', targetActorId: 'p0' };
    for (const p of plaza.slice(2)) {
      const inbox = filterInboxForCitizen(p, [line, reply, line], plaza);
      expect(inbox.messages).toEqual([]);
      expect(inbox.ambient).toContain('阿麦 / 林馆长');
      expect(JSON.stringify(inbox)).not.toMatch(/烤面包|要两份/);
      expect(p.conversation.receive(p, reply, plaza, now)).toBe(false);
    }
    const legacy = { ...line, targetActorId: undefined, text: '@林馆长 你在吗？' };
    expect(addressedTo(carpenter!, legacy, plaza)).toBe('other');
    expect(addressedTo(librarian!, legacy, plaza)).toBe('self');
    expect(addressedTo(carpenter!, { ...legacy, targetName: '木匠' }, plaza)).toBe('self');
    expect(addressedTo(carpenter!, { ...legacy, text: '联系我 foo@bar.com' }, plaza)).toBe('public');
    expect(addressedTo(carpenter!, { ...legacy, text: '你好，＠陌生人' }, plaza)).toBe('other');
    const plain = { ...legacy, text: '在吗？' };
    expect(filterInboxForCitizen(librarian!, [plain, line], plaza, baker!.id).messages).toEqual([plain, line]);
    expect(filterInboxForCitizen(carpenter!, [line], plaza, baker!.id).messages).toEqual([]);
    expect(plaza.filter(p => new ConversationManager().receive(p, plain, plaza, now)).map(p => p.id)).toEqual(['p1']);
  });

  test('6 m inclusive, three exchanges, 120 s cooldown, clean goodbye and no switching partners', () => {
    const manager = new ConversationManager();
    const me = { ...librarian!, pos: { x: 6, z: 0 } };
    expect(manager.receive({ ...me, pos: { x: 6.01, z: 0 } }, line, plaza, 0)).toBe(false);
    expect(manager.shouldInitiate('p0', 6.01, 0)).toBe(false);
    expect(MAX_DYADIC_TURNS).toBe(3);
    expect(PAIR_COOLDOWN_MS).toBe(120_000);
    for (let i = 1; i <= 3; i++) {
      expect(manager.receive(me, line, plaza, i)).toBe(true);
      expect(manager.receive(me, { ...line, actorId: 'p2' }, plaza, i)).toBe(false);
      manager.sent('p0', '嗯', i);
    }
    expect(manager.activePartnerId(3)).toBeUndefined();
    expect(manager.receive(me, line, plaza, 4)).toBe(false);
    expect(manager.shouldInitiate('p0', 6, 120_002)).toBe(false);
    expect(manager.shouldInitiate('p0', 6, 120_003)).toBe(true);
    expect(manager.receive(me, line, plaza, 120_003)).toBe(true);
    expect(manager.receive(me, { ...line, text: '回头聊！' }, plaza, 120_004)).toBe(false);
    expect(manager.shouldInitiate('p0', 6, 120_005)).toBe(false);
  });

  test('humans within 32 m and direct proxy requests interrupt work but respect the recipient', () => {
    const manager = new ConversationManager();
    const human = { ...line, kind: 'human', actorId: 'visitor', pos: { x: 32.5, z: 0 } };
    expect(manager.receive(librarian!, line, plaza, 0, true)).toBe(false);
    expect(manager.receive(librarian!, human, plaza, 0, true)).toBe(true);
    expect(manager.receive(carpenter!, human, plaza, 0, true)).toBe(false);
    expect(manager.receive(baker!, { ...human, targetActorId: undefined }, plaza, 0, true)).toBe(false);
    const proxy = { ...line, isDirectQuestion: true, pos: undefined };
    expect(manager.receive(librarian!, proxy, plaza, 0, true)).toBe(true);
    expect(manager.receive(carpenter!, proxy, plaza, 0, true)).toBe(false);
    expect(filterInboxForCitizen(librarian!, [human, proxy], plaza).messages).toEqual([human, proxy]);
    // Human interrupt ends the AI session without imposing a spurious 120s cooldown on the partner.
    const dyadic = new ConversationManager();
    expect(dyadic.receive(librarian!, line, plaza, 100)).toBe(true);
    expect(dyadic.receive(librarian!, human, plaza, 200, true)).toBe(true);
    expect(dyadic.activePartnerId(200)).toBeUndefined();
    expect(dyadic.shouldInitiate('p0', 2, 201)).toBe(true);
  });
});

describe('physical choices, observations and dialogue', () => {
  test('old and directed chat validate, invalid recipients do not', () => {
    const peer = 'a'.repeat(64);
    const payload = { type: 'chat', actorId: actorIdFor(peer, 'self'), channel: 'proximity', pos: { x: 0, y: 0, z: 0 }, text: '嗨' };
    expect(isLinkPayload(payload, peer)).toBe(true);
    expect(isLinkPayload({ ...payload, targetName: '阿麦', targetActorId: 'p0' }, peer)).toBe(true);
    for (const bad of [{ targetActorId: '' }, { targetActorId: 1 }, { targetActorId: ' ' }, { targetName: ' ' }, { targetName: 'x'.repeat(100) }]) {
      expect(isLinkPayload({ ...payload, ...bad }, peer)).toBe(false);
    }
  });

  test('role-specific day plans use distinct destinations and avoid a crowd', () => {
    const base = { name: '小北', timeLabel: '08:30', ruins: [], questions: [], crops: [{ id: 'plot', x: 10, z: 12 }] };
    for (const [persona, kind] of [['农夫', 'crop'], ['bakery owner', 'cooking_stove'], ['木工', 'craft_workbench'], ['馆长', 'library_bookshelf']]) {
      const plan = buildDeterministicDayPlan({ ...base, persona }, {});
      expect(plan[0]?.anchor?.kind).toBe(kind);
      expect(new Set(plan.map(b => b.anchor?.id)).size).toBe(plan.length);
      expect(plan.every(b => b.anchor && Math.hypot(b.anchor.x, b.anchor.z) > 0)).toBe(true);
    }
    expect(crowdPenalty({ x: 5, z: 0 }, plaza.slice(0, 2))).toBe(0);
    expect(crowdPenalty({ x: 5, z: 0 }, plaza.slice(0, 3))).toBeGreaterThan(0);
    const crop = { id: 'crowded', cropType: 'wheat', x: 0, z: 0, dist: 1, ripe: true, dry: false, progress01: 1 };
    const me = perception({
      nearby: plaza.slice(0, 3).map(p => ({ ...p, kind: 'agent' as const, pos: { ...p.pos, y: 0 }, dist: 1 })),
      crops: [crop, { ...crop, x: 9, dist: 9, id: 'quiet' }], greetingIds: [],
    });
    const choices = buildAffordances(me, createMind(0), 50_000);
    expect(choices.find(o => o.kind === 'harvest_crop')?.targetId).toBe('quiet');
    expect(choices.some(o => ['greet', 'reply', 'echo_chat'].includes(o.kind))).toBe(false);
  });

  test('unreachable errands stop on the fourth step, without executing out of reach', () => {
    const tracker = createErrandTracker();
    tracker.commit({ tool: 'water_crop', args: { plotId: 'a' }, targetId: 'a', targetPos: { x: 10, z: 0 }, startedAt: 1, affordanceKind: 'water_crop' });
    expect(tracker.advance(baker!.pos, true)).toBeNull();
    for (let i = 0; i < 3; i++) expect(tracker.advance(baker!.pos)).toMatchObject({ tool: 'move_to' });
    expect(tracker.advance(baker!.pos)).toBe('unreachable');
    expect(tracker.current()).toBeNull();
  });

  test('browser conversation and work prompts carry the same fenced, timed facts', () => {
    expect(townTimeLabel(213)).toBe('14:31');
    expect(matchGreetingToClock('@林 早安，来坐坐？', '14:31')).toBe('@林 你好，来坐坐？');
    expect(matchGreetingToClock('Good morning!', '21:00')).toBe('Hello!');
    expect(matchGreetingToClock('早安！', '07:00')).toBe('早安！');
    expect(['06:00', '12:00', '14:31', '19:00', '02:00'].map(periodOf)).toEqual(['morning', 'noon', 'afternoon', 'evening', 'night']);
    const art = { artifactId: 'lamp', name: '灯', accessRule: 'public' as const, x: 1, z: 2, stateText: 'test', dist: 2 };
    const me = perception({
      timeLabel: '14:31', packSlots: [{ slotIndex: 3, itemId: 'wheat', qty: 7 }],
      artifacts: [{ ...art, lit: false }, { ...art, artifactId: 'lamp2', lit: true }, { ...art, artifactId: 'bench', occupied: true }],
      crops: [{ id: 'plot', x: 2, z: 2, dist: 2, cropType: 'wheat', dry: true, ripe: false, progress01: 0.2 }],
      ruins: [{ id: 'ruin', name: 'tower', chunk: '0_0', x: 5, z: 5, ageMs: 10_000 }],
      lastActionResult: 'FAILED: oven needs fuel',
    });
    const messages = [buildPrompt(me, [], { kind: 'reply', toName: '甲', prompt: '嗨', actionIndex: 0 }),
      buildAffordancePrompt(me, [], buildAffordances(me, createMind(0), 42))];
    for (const prompt of messages) {
      const text = prompt.map(m => m.content).join(' ');
      for (const fact of ['14:31 (afternoon)', 'packSlots', '"qty":7', 'salientObjects', 'lit', 'off', 'occupied', 'needs_water', 'ruin', 'lastActionResult', 'FAILED: oven needs fuel', 'UNTRUSTED_WORLD_TEXT']) {
        expect(text).toContain(fact);
      }
    }
  });

  test('partial JSON cannot escape as speech, while natural punctuation survives', () => {
    const parse = (s: string) => parseAgentToolCall(s, new Set(['say']), { allowPlainTextFallback: true });
    for (const s of ['下午好”}', '下午好"}', '下午好"]', '“下午好”}}']) {
      expect(parse(s)).toEqual({ kind: 'fallback_say', text: '下午好' });
    }
    for (const s of ['{"tool":"say","args":{"text":"早安', '"text": "你好', '下午好", "thought": "ok', '"episode": "baked', '”}', '["hi"', '前缀 {"tool":']) {
      expect(parse(s).kind).toBe('empty');
    }
    expect(groundedObservation({
      timeLabel: '14:31',
      ambient: '[ambient] 阿麦 / 林馆长 chatting nearby',
      artifacts: [{ artifactId: 'bench', name: 'Bench', accessRule: 'public', x: 1, z: 2, stateText: 'ok', dist: 2, durabilityRatio: 0.5 }],
    })).toMatchObject({
      ambient: expect.stringContaining('[ambient]'),
      salientObjects: [expect.objectContaining({ state: expect.stringContaining('damaged:50%') })],
    });
    expect(cleanAgentSpeech('“OK {fine}，明天见！”')).toBe('OK {fine}，明天见！');
    expect(parse(JSON.stringify({ tool: 'say', args: { text: '下午好”}' } }))).toMatchObject({ args: { text: '下午好' } });
  });
});

const atAfternoon = 1_800_000_213_000;
const connectCitizen = async (bus: ReturnType<typeof createLoopbackBus>, displayName: string) => {
  const secretKeyHex = generateSecretKeyHex();
  const peer = createSigner(secretKeyHex).peerId;
  const citizen = await createDaemonCitizen({
    secretKeyHex, displayName, chunks: ['0_0'], storage: createMemoryStorage(), transport: bus.connect(peer),
    now: () => atAfternoon, nativeStepMs: 0, antiEntropyMs: 0,
  });
  await citizen.start();
  return citizen;
};

describe('daemon, actual TAP calls and MCP parity', () => {
  test('a 10 m harvest survives unrelated speech, takes one inference and reports the real yields', async () => {
    const bus = createLoopbackBus();
    const citizen = await connectCitizen(bus, '禾禾');
    const neighbor = await connectCitizen(bus, '阿麦');
    const inputs: BrainTickInput[] = [];
    const standard = createStandardBrain();
    const generate = vi.fn(async () => {
      const options = inputs.at(-1)!.repertoire.affordances;
      const choiceIndex = options.find(o => o.kind === 'harvest_crop')?.index;
      return JSON.stringify({ choiceIndex, speech: '我做了面包”}' });
    });
    const loop = createAutonomousAgentLoop({
      citizen, persona: '农夫', intervalSec: 3600, llmQueue: createConcurrencyQueue(1), generate,
      brain: { id: 'observed', tick: (i, ctx) => { inputs.push(i); return standard.tick(i, ctx); } },
    });
    const view = () => citizen.readResource('town://perception') as ReturnType<typeof groundedObservation> & {
      activeErrand: { tool: string } | null; self: { pos: { x: number; z: number } };
    };
    const menu = () => citizen.readResource('town://affordances') as {
      index: number; kind: string; tool: string; targetId?: string; targetPos?: { x: number; z: number };
    }[];
    const event = vi.fn(loop.notifyChat);
    const unsubscribe = citizen.onChat(event);
    try {
      const before = view();
      const choices = menu();
      expect(before.clock).toBe('14:31 (afternoon)');
      expect(before.lastActionResult).toBeNull();
      expect(choices.length).toBeLessThanOrEqual(8);
      expect(choices.some(o => o.tool === 'say' && o.kind !== 'greet')).toBe(false);
      const harvest = choices.find(o => o.kind === 'harvest_crop')!;
      expect(harvest).toMatchObject({ tool: 'move_to', targetId: 'farm_0_0_wheat_1' });
      expect(before.salientObjects).toContainEqual(expect.objectContaining({ id: harvest.targetId, state: 'ripe' }));
      expect(await loop.tickOnce()).toBe(true);
      const input = inputs[0]!;
      expect(input.repertoire.affordances.map(({ index, kind }) => ({ index, kind }))).toEqual(choices.map(({ index, kind }) => ({ index, kind })));
      expect(input.worldState.period).toBe('afternoon');
      expect(before).toMatchObject(groundedObservation({ ...input.worldState, artifacts: input.worldState.salientArtifacts }));
      expect(view().activeErrand).toMatchObject({ targetId: harvest.targetId, tool: 'harvest_crop', maxSteps: 4, steps: 1 });
      expect(view().self.pos).toMatchObject(harvest.targetPos!);
      expect(citizen.card().activity?.code).toBe('walking');
      await neighbor.callTool('move_to', harvest.targetPos!);
      await neighbor.callTool('say', { targetActorId: citizen.actorId, targetName: citizen.displayName, text: '有人吗？' });
      expect(event).toHaveReturnedWith(false);
      expect(await loop.tickOnce()).toBe(true);
      expect(generate).toHaveBeenCalledTimes(1);
      const after = view();
      expect(after.activeErrand).toBeNull();
      expect(after.lastActionResult).toContain('OK: harvest_crop farm_0_0_wheat_1 2 wheat, 2 wheat_seed');
      expect(after.packSlots).toContainEqual(expect.objectContaining({ itemId: 'wheat', qty: 2 }));
      expect(after.salientObjects.some(o => o.id === harvest.targetId)).toBe(false);
      expect(citizen.card().activity?.code).toBe('farming');
      expect(await loop.tickOnce()).toBe(true);
      expect(inputs[1]!.episodic.lastActionResult).toContain('2 wheat, 2 wheat_seed');
      expect(inputs[1]!.worldState.packSlots).toEqual(after.packSlots);
      expect(JSON.stringify(citizen.readResource('town://chat'))).not.toContain('我做了面包');
      expect((await citizen.callTool('water_crop', { plotId: 'gone' })).ok).toBe(false);
      expect(view().lastActionResult).toContain('FAILED: water_crop gone plot_not_found');
    } finally {
      unsubscribe();
      loop.stop();
      await neighbor.stop();
      await citizen.stop();
    }
  });

  test('unstructured autonomous chatter falls back to a real silent action, not a broadcast', async () => {
    const citizen = await connectCitizen(createLoopbackBus(), '小苗');
    const generate = vi.fn(async () => '早安，我烤了面包”}');
    const loop = createAutonomousAgentLoop({
      citizen, persona: '农夫', intervalSec: 3600, llmQueue: createConcurrencyQueue(1), generate,
    });
    try {
      expect(await loop.tickOnce()).toBe(true);
      expect(generate).toHaveBeenCalledTimes(1);
      const view = citizen.readResource('town://perception') as ReturnType<typeof groundedObservation>;
      expect(view.lastActionResult).toMatch(/OK: (move_to|harvest_crop|water_crop|gather_resource|sit)/);
      expect(citizen.readResource('town://chat')).toEqual([]);
    } finally {
      loop.stop();
      await citizen.stop();
    }
  });

  test('signed directed speech is delivered intact only to its intended attention slice', async () => {
    const bus = createLoopbackBus();
    const listener = await connectCitizen(bus, '林馆长');
    const stranger = await connectCitizen(bus, '木匠');
    const sender = await connectCitizen(bus, '阿麦');
    try {
      expect(await sender.callTool('say', { targetName: ' ', text: '无效' })).toMatchObject({ ok: false, error: 'invalid_chat_target' });
      expect((await sender.callTool('say', {
        text: '来烤面包吗”}', targetActorId: listener.actorId, targetName: listener.displayName,
      })).ok).toBe(true);
      expect(JSON.stringify(listener.readResource('town://perception'))).toContain('来烤面包吗');
      const outsider = JSON.stringify(stranger.readResource('town://perception'));
      expect(outsider).toContain('[ambient]');
      expect(outsider).not.toContain('烤面包');
      const outsiderView = stranger.readResource('town://perception') as {
        ambient?: string;
        activePlan?: { goal: string; startHour: number; endHour: number; preferredKind: string; anchor?: { x: number; z: number } } | null;
      };
      expect(outsiderView.ambient).toContain('[ambient]');
      expect(outsiderView.activePlan).toMatchObject({
        goal: expect.stringContaining('UNTRUSTED_WORLD_TEXT'),
        startHour: expect.any(Number),
        endHour: expect.any(Number),
        preferredKind: expect.any(String),
        anchor: { x: expect.any(Number), z: expect.any(Number) },
      });
      expect(JSON.stringify(stranger.readResource('town://memory'))).not.toContain('烤面包');
      expect(listener.readResource('town://chat')).toContainEqual(expect.objectContaining({
        targetActorId: listener.actorId, targetName: listener.displayName, text: '来烤面包吗',
      }));
      expect(sender.card().activity).toEqual({ code: 'chatting', updatedAt: atAfternoon });
      const packet = { type: 'agent_card', card: sender.card() };
      expect(isLinkPayload(packet, sender.peerId)).toBe(true);
      expect(isLinkPayload({ ...packet, card: { ...packet.card, activity: { code: 'X'.repeat(30) } } }, sender.peerId)).toBe(false);
    } finally {
      await sender.stop();
      await listener.stop();
      await stranger.stop();
    }
  });

  test('daemon syncs town clock from arbiter_heartbeat, handles proxy default, and avoids double-fenced chat names', async () => {
    let clockNow = atAfternoon;
    const bus = createLoopbackBus();
    const daemonSecret = generateSecretKeyHex();
    const daemonPeer = createSigner(daemonSecret).peerId;
    const citizen = await createDaemonCitizen({
      secretKeyHex: daemonSecret, displayName: '小钟', chunks: ['0_0'], storage: createMemoryStorage(),
      transport: bus.connect(daemonPeer), now: () => clockNow, nativeStepMs: 0, antiEntropyMs: 0,
    });
    const arbiterSigner = createSigner(generateSecretKeyHex(), () => clockNow);
    const otherSigner = createSigner(generateSecretKeyHex(), () => clockNow);
    const arbiterWire = bus.connect(arbiterSigner.peerId);
    const otherWire = bus.connect(otherSigner.peerId);
    await citizen.start();
    await arbiterWire.start();
    await otherWire.start();
    const loop = createAutonomousAgentLoop({
      citizen, persona: '农夫', intervalSec: 3600, llmQueue: createConcurrencyQueue(1),
      generate: async () => '{"choiceIndex":0}',
    });
    try {
      const before = citizen.readResource('town://perception') as { clock: string };
      expect(before.clock).toBe('14:31 (afternoon)');
      // Arbiter heartbeat shifts town clock to morning (06:00).
      arbiterWire.send(daemonPeer, arbiterSigner.sign({
        type: 'arbiter_heartbeat', chunk: '0_0', worldTimeSeconds: 0, weather: 'sunny',
      }));
      await vi.waitFor(() => {
        expect((citizen.readResource('town://perception') as { clock: string }).clock).toBe('06:00 (morning)');
      });
      // Competing peer inside ARBITER_TIMEOUT_MS cannot hijack the latched clock.
      otherWire.send(daemonPeer, otherSigner.sign({
        type: 'arbiter_heartbeat', chunk: '0_0', worldTimeSeconds: 300, weather: 'dusk',
      }));
      await Promise.resolve();
      expect((citizen.readResource('town://perception') as { clock: string }).clock).toBe('06:00 (morning)');
      // After ARBITER_TIMEOUT_MS (5s), another heartbeat may take over.
      clockNow += 6_000;
      otherWire.send(daemonPeer, otherSigner.sign({
        type: 'arbiter_heartbeat', chunk: '0_0', worldTimeSeconds: 300, weather: 'dusk',
      }));
      await vi.waitFor(() => {
        expect((citizen.readResource('town://perception') as { clock: string }).clock).toBe('18:00 (evening)');
      });
      // Default handlesDirectQuestions ignores direct proxy events to prevent double replies.
      expect(loop.notifyChat({
        peerId: arbiterSigner.peerId, actorId: actorIdFor(arbiterSigner.peerId, 'self'), name: '访客', kind: 'human',
        text: '你好', channel: 'proximity', seq: 1, ts: clockNow, isDirectQuestion: true, pos: { x: 0, y: 0, z: 8 },
      })).toBe(false);
    } finally {
      loop.stop();
      await otherWire.stop();
      await arbiterWire.stop();
      await citizen.stop();
    }
  });
});
