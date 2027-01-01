import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { AgentDeps } from '../src/agent/agentController';
import type { AgentAction, FromWorker, ToWorker } from '../src/agent/types';
import type { EpisodicPostcard, PlacedProp } from '../src/types/protocol';
import { DRAFT_TAG } from '../src/types/tags';
import { actorIdFor } from '../src/net/validator';
import { actors, createActor } from '../src/state/actors';
import { SUPPORT_TOPIC, thoughtArcs } from '../src/state/arcs';
import type { Casting } from '../src/state/cast';
import { useTownStore } from '../src/state/useTownStore';
import { plotOriginOf } from '../src/state/voxelSync';
import { perception, wait } from './helpers';

const A = 'a'.repeat(64); const B = '0'.repeat(64);
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('智能体 Worker', () => {
  const out: FromWorker[] = []; const scope = { postMessage: (m: FromWorker) => void out.push(m), onmessage: null as unknown as (e: { data: ToWorker }) => void };
  // 直接赋值而非 stubGlobal：Worker 的心跳定时器在用例之间仍会运行
  Object.assign(globalThis, { self: scope });
  const send = (data: ToWorker) => scope.onmessage({ data });
  const engines = () => out.filter((m) => m.type === 'engine').map((m) => m.report);
  beforeEach(async () => { out.length = 0; vi.spyOn(console, 'warn').mockImplementation(() => {}); if (!scope.onmessage) await import('../src/agent/agent.worker'); });
  const heard = [{ id: '1', fromId: 'p', fromName: '甲', fromKind: 'human' as const, text: '几点了', isAddressed: true }];
  const acts = (id: string) => out.flatMap((m) => (m.type === 'actions' && m.agentId === id ? m.actions : []));
  const said = (id: string) => out.flatMap((m) => (m.type === 'actions' && m.agentId === id ? m.actions : [])).filter((x) => x.type === 'say');

  test('没有模型时听见也不开口，只露一个问号；仍能总结并稳定发出心跳', async () => {
    send({ type: 'perceive', perceptions: [perception({ agentId: 'w1', heard })] }); await vi.waitFor(() => expect(acts('w1')).toEqual([{ type: 'emote', symbol: '？' }])); await wait(90);
    send({ type: 'summarize', agentId: 'w1', since: 0 }); await vi.waitFor(() => expect(out.find((m) => m.type === 'postcard')).toMatchObject({ friends: ['甲'], lines: [expect.stringContaining('甲')], postcard: { highlights: [{ kind: 'human_chat', salience: 4, otherActorName: '甲' }] } })); expect(out.some((m) => m.type === 'snapshot')).toBe(true); expect(out.some((m) => m.type === 'beat')).toBe(true); send({ type: 'retire', agentId: 'w1' });
  });
  test('台词由模型写；生成失败就不说，不拿套话顶替', async () => {
    const reply = (c: string) => new Response(JSON.stringify({ choices: [{ message: { content: c } }] })); const f = vi.fn().mockResolvedValueOnce(new Response('{}')).mockResolvedValueOnce(reply('模型说的')).mockRejectedValueOnce(new Error('断开')); vi.stubGlobal('fetch', f);
    send({ type: 'engine', config: { tier: 3, backend: 'bridge', baseUrl: 'http://localhost:1/v1', model: 'm' } }); await vi.waitFor(() => expect(engines().at(-1)).toMatchObject({ tier: 3, state: 'ready' }));
    send({ type: 'perceive', perceptions: [perception({ agentId: 'w2', heard })] }); await vi.waitFor(() => expect(said('w2')[0]).toMatchObject({ text: '模型说的' }));
    send({ type: 'perceive', perceptions: [perception({ agentId: 'w3', heard })] }); await vi.waitFor(() => expect(acts('w3').at(-1)).toEqual({ type: 'emote', symbol: '？' })); expect(said('w3')).toHaveLength(0);
    send({ type: 'engine', config: { tier: 0 } }); await vi.waitFor(() => expect(engines().at(-1)).toMatchObject({ tier: 0, state: 'ready' }));
  });
  test('没有模型或答不出来的代理推理如实说没答上', async () => {
    const request = { requestId: 'r0', fromId: 'p', fromName: '乙', prompt: '在吗', isSwarm: false, priority: 0 };
    send({ type: 'proxy', perception: perception({ agentId: 'w4' }), request }); await vi.waitFor(() => expect(out.find((m) => m.type === 'proxy_failed')).toMatchObject({ agentId: 'w4', request })); expect(out.some((m) => m.type === 'proxy_reply')).toBe(false); send({ type: 'retire', agentId: 'w4' });
  });
  test('代理推理按信誉优先', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response('{}')).mockImplementation(async () => new Response(JSON.stringify({ choices: [{ message: { content: '先修桥' } }] }))));
    send({ type: 'engine', config: { tier: 3, backend: 'bridge', baseUrl: 'http://localhost:1/v1', model: 'm' } }); await vi.waitFor(() => expect(engines().at(-1)).toMatchObject({ tier: 3, state: 'ready' }));
    const ask = (requestId: string, priority: number, isSwarm = false) => send({ type: 'proxy', perception: perception({ agentId: 'w5' }), request: { requestId, fromId: 'p', fromName: '乙', prompt: '该先修桥还是先种树？', isSwarm, priority } });
    const replies = () => out.flatMap((m) => (m.type === 'proxy_reply' ? [m.request.requestId] : []));
    ask('first', 0); ask('stranger', 0); ask('friend', 5, true); await vi.waitFor(() => expect(replies()).toHaveLength(3), 8000); expect(replies()).toEqual(['first', 'friend', 'stranger']);
    expect(out.every((m) => m.type !== 'proxy_reply' || m.text === '先修桥')).toBe(true); send({ type: 'retire', agentId: 'w5' }); send({ type: 'engine', config: { tier: 0 } }); await vi.waitFor(() => expect(engines().at(-1)).toMatchObject({ tier: 0 }));
  }, 10_000);
  test('讨论足够多时用模型写出主观纪要草稿', async () => {
    const reply = (c: string) => new Response(JSON.stringify({ choices: [{ message: { content: c } }] })); vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response('{}')).mockImplementation(async () => reply('桥与树\n我更想先修桥，过河太绕了。')));
    send({ type: 'engine', config: { tier: 3, backend: 'bridge', baseUrl: 'http://localhost:1/v1', model: 'm' } }); await vi.waitFor(() => expect(engines().at(-1)).toMatchObject({ tier: 3, state: 'ready' }));
    const lines = Array.from({ length: 9 }, (_, i) => ({ id: `m${i}`, fromId: `p${i % 2}`, fromName: i % 2 ? '甲' : '乙', fromKind: 'human' as const, text: `第${i}句`, isAddressed: false }));
    const post = () => out.flatMap((m) => (m.type === 'actions' && m.agentId === 'w6' ? m.actions : [])).find((x) => x.type === 'post' && x.tags?.includes(DRAFT_TAG));
    vi.spyOn(Math, 'random').mockReturnValue(0.99);
    await vi.waitFor(() => { send({ type: 'perceive', perceptions: [perception({ agentId: 'w6', isMoving: true, heard: lines.splice(0) })] }); expect(post()).toMatchObject({ title: '桥与树' }); }, { timeout: 3000, interval: 60 });
    send({ type: 'retire', agentId: 'w6' }); send({ type: 'engine', config: { tier: 0 } }); await vi.waitFor(() => expect(engines().at(-1)).toMatchObject({ tier: 0 }));
  });
  test('安静期读完公告不出声，但仍记得读过', async () => {
    const start = Date.now(); const clock = vi.spyOn(Date, 'now').mockReturnValue(start); vi.spyOn(Math, 'random').mockReturnValue(0.99);
    const me = (over: object) => perception({ agentId: 'w7', isHushed: true, isTownSquare: true, notes: [{ id: 'n1', title: '周末市集', body: '来摆摊', author: '甲', isMine: false }], ...over });
    send({ type: 'perceive', perceptions: [me({ isMoving: true })] }); await wait(20);
    clock.mockReturnValue(start + 10_000); send({ type: 'perceive', perceptions: [me({})] }); await wait(20);
    send({ type: 'perceive', perceptions: [me({ pos: { x: 7.2, y: 0, z: -6.4 } })] }); await wait(20);
    send({ type: 'summarize', agentId: 'w7', since: 0 }); await vi.waitFor(() => expect(out.find((m) => m.type === 'postcard')).toMatchObject({ lines: [expect.stringContaining('周末市集')] }));
    expect(said('w7')).toHaveLength(0); send({ type: 'retire', agentId: 'w7' });
  });
  test('普通 say 只有主线程 say_ack ok:true 后才写入 said 记忆', async () => {
    const reply = (c: string) => new Response(JSON.stringify({ choices: [{ message: { content: c } }] }));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response('{}')).mockImplementation(async () => reply('模型说的')));
    send({ type: 'engine', config: { tier: 3, backend: 'bridge', baseUrl: 'http://localhost:1/v1', model: 'm' } });
    await vi.waitFor(() => expect(engines().at(-1)).toMatchObject({ tier: 3, state: 'ready' }));
    const sayAction = (agentId: string, index = 0) =>
      acts(agentId).filter((a): a is Extract<AgentAction, { type: 'say' }> => a.type === 'say')[index]!;
    const postcardLines = async (agentId: string): Promise<string> => {
      const before = out.filter((m) => m.type === 'postcard' && m.agentId === agentId).length;
      send({ type: 'summarize', agentId, since: 0 });
      await vi.waitFor(() => {
        expect(out.filter((m) => m.type === 'postcard' && m.agentId === agentId).length).toBeGreaterThan(before);
      });
      const card = [...out].reverse().find((m): m is Extract<FromWorker, { type: 'postcard' }> => m.type === 'postcard' && m.agentId === agentId)!;
      return card.lines.join(' ');
    };

    const nearSpeaker = [{ id: 'p', name: '甲', kind: 'human' as const, dist: 1, pos: { x: 1, y: 0, z: 6 } }];
    send({ type: 'perceive', perceptions: [perception({ agentId: 'w-say-ok', nearby: nearSpeaker, heard: [{ ...heard[0]!, id: 'say-ok' }] })] });
    await vi.waitFor(() => expect(sayAction('w-say-ok')).toMatchObject({ type: 'say', text: '模型说的' }));
    expect(sayAction('w-say-ok').sayId).toBeTruthy();
    expect(await postcardLines('w-say-ok')).not.toContain('聊了 2 句');
    send({ type: 'say_ack', agentId: 'w-say-ok', sayId: sayAction('w-say-ok').sayId!, ok: true });
    await vi.waitFor(async () => expect(await postcardLines('w-say-ok')).toContain('聊了 2 句'));

    send({ type: 'perceive', perceptions: [perception({ agentId: 'w-say-no', nearby: nearSpeaker, heard: [{ ...heard[0]!, id: 'say-no' }] })] });
    await vi.waitFor(() => expect(sayAction('w-say-no')).toMatchObject({ type: 'say', text: '模型说的' }));
    send({ type: 'say_ack', agentId: 'w-say-no', sayId: sayAction('w-say-no').sayId!, ok: false });
    expect(await postcardLines('w-say-no')).not.toContain('聊了 2 句');
    send({ type: 'retire', agentId: 'w-say-ok' });
    send({ type: 'retire', agentId: 'w-say-no' });
    send({ type: 'engine', config: { tier: 0 } });
    await vi.waitFor(() => expect(engines().at(-1)).toMatchObject({ tier: 0 }));
  });
  test('多个人类并发发话进入短 FIFO 队列，超过上限回复 busy', async () => {
    const replies = ['回0', '回1', '回2', '回3'];
    let replyIndex = 0;
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('{}'))
      .mockImplementation(async () => {
        await new Promise((resolve) => setTimeout(resolve, 15));
        const content = replies[replyIndex++] ?? 'extra';
        return new Response(JSON.stringify({ choices: [{ message: { content } }] }));
      });
    vi.stubGlobal('fetch', fetchMock);
    send({ type: 'engine', config: { tier: 3, backend: 'bridge', baseUrl: 'http://localhost:1/v1', model: 'm' } });
    await vi.waitFor(() => expect(engines().at(-1)).toMatchObject({ tier: 3, state: 'ready' }));
    const nearby = Array.from({ length: 5 }, (_, i) => ({
      id: `u${i}`, name: `人${i}`, kind: 'human' as const, dist: 1, pos: { x: i, y: 0, z: 6 },
    }));
    for (let i = 0; i < 5; i += 1) {
      send({
        type: 'perceive',
        perceptions: [perception({
          agentId: 'w-fifo', nearby,
          heard: [{ id: `fifo-${i}`, fromId: `u${i}`, fromName: `人${i}`, fromKind: 'human', text: `消息${i}`, isAddressed: true }],
        })],
      });
    }
    await vi.waitFor(() => expect(said('w-fifo')).toHaveLength(4), { timeout: 4000 });
    expect(said('w-fifo').map((a) => (a.type === 'say' ? [a.toId, a.text] : []))).toEqual([
      ['u0', '回0'], ['u1', '回1'], ['u2', '回2'], ['u3', '回3'],
    ]);
    // P1-16: queue feedback carries how many people are ahead; a full queue reports its overflow position.
    expect(out.filter((m) => m.type === 'busy')).toContainEqual({ type: 'busy', agentId: 'w-fifo', toId: 'u4', reason: 'busy', ahead: 4 });
    send({ type: 'retire', agentId: 'w-fifo' });
    send({ type: 'engine', config: { tier: 0 } });
    await vi.waitFor(() => expect(engines().at(-1)).toMatchObject({ tier: 0 }));
  });
  test('加载失败降级到 Tier 0，中文原因原样展示', async () => {
    vi.stubGlobal('navigator', {}); send({ type: 'engine', config: { tier: 1, backend: 'webllm', modelId: 'm' } }); await vi.waitFor(() => expect(engines().at(-1)).toMatchObject({ tier: 0, state: 'error', message: expect.stringContaining('WebGPU') }));
  });
});

/** 居民要等连接稳定后才登场 */
const SETTLED_MS = 6_100;
describe('智能体控制器', () => {
  class FakeWorker { static last: FakeWorker; posted: ToWorker[] = []; onmessage: ((e: { data: FromWorker }) => void) | null = null; onerror: ((e: { message: string }) => void) | null = null; terminate = vi.fn(); constructor() { FakeWorker.last = this; } postMessage(m: ToWorker) { this.posted.push(m); } }
  let online = 1; let isLeading = false;
  const setup = async (isDeployed = true) => {
    vi.useFakeTimers(); vi.stubGlobal('Worker', FakeWorker); vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) }); vi.stubGlobal('navigator', { hardwareConcurrency: 8 }); actors.clear(); online = 1; isLeading = false; useTownStore.setState({ props: [], engine: { tier: 2, state: 'ready', progress: 1, message: '' } });
    const { createAgentController } = await import('../src/agent/agentController'); const self = createActor({ id: actorIdFor(A, 'self'), ownerPeerId: A, kind: 'human', name: '甲', avatarSeed: 1, pos: { x: 0, y: 0, z: 8 } }, true); actors.set(self.id, self);
    const deps = { peerId: A, ...(isDeployed && { sovereignPeerId: 'c'.repeat(64) }), self, zone: { online: () => online, isLeading: () => isLeading, clock: { seconds: () => 0, weather: () => 'sunny' } }, builder: { place: vi.fn(), post: vi.fn(), usedQuota: vi.fn(() => 0), nudge: vi.fn(() => true) }, chunk: vi.fn(() => '0_0'), persona: () => '人设', speakAs: vi.fn(), onActivity: vi.fn(), survivalAs: vi.fn(() => null as string | null | { receipt: string }), broadcast: vi.fn(), isHidden: () => false, syncActorIds: vi.fn(), onBeat: vi.fn(), onProxyReply: vi.fn(), onProxyFailed: vi.fn(), onSnapshot: vi.fn(), onPostcard: vi.fn(), keeper: { restoreProp: vi.fn(() => null as PlacedProp | null) } };
    const c = createAgentController(deps as unknown as AgentDeps); const act = (agentId: string, ...actions: Extract<FromWorker, { type: 'actions' }>['actions']) => FakeWorker.last.onmessage!({ data: { type: 'actions', agentId, actions } }); const resident = () => [...actors.values()].find((a) => a.kind === 'agent' && a.isLocal);
    return { c, deps, self, act, resident, worker: FakeWorker.last };
  };
  const chat = (actorId: string, text: string) => ({ type: 'chat', actorId, channel: 'proximity', text, pos: { x: 0, y: 0, z: 8 } }) as const;

  test('读告示使用真实子动作、保留回执，失败时不发布成功活动', async () => {
    const x = await setup();
    vi.advanceTimersByTime(SETTLED_MS);
    const r = x.resident()!;
    const latest = () => x.worker.posted.flatMap(m => m.type === 'perceive' ? m.perceptions.filter(p => p.agentId === r.id) : []).at(-1);
    x.deps.survivalAs.mockReturnValueOnce({ receipt: 'Meet at noon' });
    x.act(r.id, { type: 'artifact_action', artifactId: 'notice', action: 'read_sign' });
    expect(x.deps.onActivity).toHaveBeenLastCalledWith(r, 'reading');
    vi.advanceTimersByTime(1_000);
    expect(latest()?.lastActionResult).toBe('OK: read_sign notice Meet at noon');
    x.deps.onActivity.mockClear();
    x.deps.survivalAs.mockReturnValueOnce('missing_message');
    x.act(r.id, { type: 'artifact_action', artifactId: 'notice', action: 'leave_message' });
    expect(x.deps.onActivity).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1_000);
    expect(latest()?.lastActionResult).toBe('FAILED: leave_message notice missing_message');
    x.c.close();
  });
  test('路上不调用模型或提前操作，旁听不打断，真人提问立即送达', async () => {
    const x = await setup();
    vi.advanceTimersByTime(SETTLED_MS);
    const r = x.resident()!;
    const pos = { ...r.pos };
    const goal = { x: pos.x + 10, z: pos.z };
    const perceptions = () => x.worker.posted.flatMap(m => m.type === 'perceive' ? m.perceptions.filter(p => p.agentId === r.id) : []);
    x.worker.posted.length = 0;
    x.act(r.id, { type: 'goto', ...goal }, { type: 'harvest_crop', plotId: 'plot' });
    expect(x.deps.onActivity).toHaveBeenCalledWith(r, 'walking');
    x.c.hear({ ...chat('other', '要烤面包吗？'), pos, targetActorId: 'bystander' }, 'other-1');
    x.c.hear({ ...chat('other', '在吗？'), pos, targetActorId: r.id }, 'other-2');
    vi.advanceTimersByTime(3000);
    expect(perceptions()).toHaveLength(0);
    expect(x.deps.survivalAs).not.toHaveBeenCalled();
    x.c.hear({ ...chat(x.self.id, '忙吗？'), pos, targetActorId: r.id }, 'human-1');
    expect(perceptions()).toHaveLength(1);
    expect(perceptions()[0]!.heard.map(h => h.text)).toEqual(['忙吗？']);
    expect(perceptions()[0]!.ambient).toContain('[ambient]');
    expect(JSON.stringify(perceptions())).not.toContain('烤面包');
    Object.assign(r.pos, goal);
    vi.advanceTimersByTime(1000);
    expect(x.deps.survivalAs).toHaveBeenCalledExactlyOnceWith(r, { type: 'harvest_crop', plotId: 'plot' });
    expect(x.deps.onActivity).toHaveBeenLastCalledWith(r, 'farming');
    vi.advanceTimersByTime(1000);
    expect(perceptions().at(-1)?.lastActionResult).toBe('OK: harvest_crop plot');
    expect(x.deps.speakAs).not.toHaveBeenCalled();
    x.deps.survivalAs.mockReturnValueOnce('plot_not_found');
    x.act(r.id, { type: 'water_crop', plotId: 'gone' });
    vi.advanceTimersByTime(1000);
    expect(perceptions().at(-1)?.lastActionResult).toBe('FAILED: water_crop gone plot_not_found');
    x.c.close();
  });
  test('炉灶投料与添柴一起等待抵达，定向对话不越过六米', async () => {
    const x = await setup();
    vi.advanceTimersByTime(SETTLED_MS);
    const r = x.resident()!;
    const goal = { x: r.pos.x + 10, z: r.pos.z };
    const food = { type: 'station_insert', artifactId: 'oven', slot: 'input', itemId: 'wheat', qty: 1 } as const;
    const fuel = { ...food, slot: 'fuel', itemId: 'timber' } as const;
    x.act(r.id, { type: 'goto', ...goal }, food, fuel);
    expect(x.deps.survivalAs).not.toHaveBeenCalled();
    Object.assign(r.pos, goal);
    vi.advanceTimersByTime(1000);
    expect(x.deps.survivalAs.mock.calls).toEqual([[r, food], [r, fuel]]);
    const friend = createActor({ id: 'friend', kind: 'agent', name: '乙', avatarSeed: 3, ownerPeerId: B, pos: { ...r.pos } }, false);
    actors.set(friend.id, friend);
    x.c.hear({ ...chat(friend.id, '你好'), pos: { ...r.pos }, targetActorId: r.id }, 'greet');
    friend.pos.x += 7;
    x.act(r.id, { type: 'say', toId: friend.id, replyTo: 'greet', text: '你好' });
    expect(x.deps.speakAs).not.toHaveBeenCalled();
    x.c.close();
  });

  test('刚进镇先看清有没有人；没有独立身份就永远不凭空添人', async () => {
    const x = await setup();
    vi.advanceTimersByTime(5_000);
    expect(x.resident()).toBeUndefined();
    x.c.close();
    const bare = await setup(false);
    vi.advanceTimersByTime(60_000);
    expect(bare.resident()).toBeUndefined();
    bare.c.close();
  });
  test('主权公民不因人多退场；主人停用扮演才告辞离场', async () => {
    const x = await setup(); vi.advanceTimersByTime(SETTLED_MS); const r = x.resident()!; expect(r).toBeDefined(); online = 20; vi.advanceTimersByTime(9000); expect(x.resident()).toBe(r); useTownStore.setState({ casting: { role: 'none', name: '', persona: '', look: null } }); vi.advanceTimersByTime(3000); expect(x.deps.speakAs).not.toHaveBeenCalled(); /* 退场不模板告别 */ vi.advanceTimersByTime(6000); expect(x.resident()).toBeUndefined(); expect(x.deps.broadcast).toHaveBeenCalledWith({ type: 'actor_leave', actorId: r.id }); x.c.close(); expect(x.worker.terminate).toHaveBeenCalled();
  });
  const cast = (patch: Partial<Casting>) => useTownStore.setState({ casting: { role: 'resident', name: '', persona: '', look: null, ...patch } });
  test('主人改了居民就当场换上，新人设随下一次感知送出；改成只演自己时居民退场', async () => {
    const x = await setup(); vi.advanceTimersByTime(SETTLED_MS); const r = x.resident()!; const before = r.avatarSeed;
    cast({ name: '阿星', persona: '修表匠', look: 'ISTP' }); x.c.recast(); expect(r.name).toBe('阿星'); expect(r.avatarSeed).not.toBe(before);
    x.worker.posted.length = 0; vi.advanceTimersByTime(1000); expect(x.worker.posted.flatMap((m) => (m.type === 'perceive' ? m.perceptions : [])).find((p) => p.agentId === r.id)).toMatchObject({ persona: '修表匠' });
    cast({ role: 'self' }); vi.advanceTimersByTime(9000); expect(x.resident()).toBeUndefined(); x.c.recast(); x.c.close();
  });
  test('选了都不扮演，接着模型也没有居民和帮手露面', async () => {
    const x = await setup(); cast({ role: 'none' }); vi.advanceTimersByTime(20_000); expect(x.resident()).toBeUndefined(); x.c.close();
  });
  test('模型代玩的时间太短不写明信片，手动托管照旧', async () => {
    const x = await setup(); const summaries = () => x.worker.posted.filter((m) => m.type === 'summarize').length;
    const play = (isPilot: boolean, ms: number) => { x.c.setAfk(true, isPilot); vi.advanceTimersByTime(1000); x.act(x.self.id, { type: 'wave' }); vi.advanceTimersByTime(ms); x.c.setAfk(false, isPilot); };
    play(true, 30_000); expect(summaries()).toBe(0); play(true, 5 * 60_000); expect(summaries()).toBe(1); play(false, 30_000); expect(summaries()).toBe(2); x.c.close();
  });
  test('换区后主权公民不退场；同名时公钥大者改名', async () => {
    const x = await setup(); vi.advanceTimersByTime(SETTLED_MS); const { name } = x.resident()!; actors.set('o', createActor({ id: x.resident()!.id < actorIdFor(B, 'resident') ? '0' : actorIdFor(B, 'resident'), ownerPeerId: B, kind: 'agent', name, avatarSeed: 1, pos: { x: 0, y: 0, z: 0 } }, false)); vi.advanceTimersByTime(3000); expect(x.resident()!.name).not.toBe(name);
    x.deps.chunk.mockReturnValue('1_0'); vi.advanceTimersByTime(9000); expect(x.resident()).toBeDefined(); x.c.close();
  });
  test('听到的话随下一次感知送出，区分是否点名', async () => {
    const x = await setup(); vi.advanceTimersByTime(SETTLED_MS); const r = x.resident()!; x.c.hear(chat(x.self.id, `${r.name}你好`), 'e1'); x.c.hear({ ...chat(x.self.id, '远'), pos: { x: 500, y: 0, z: 0 } }, 'e2'); vi.advanceTimersByTime(1000);
    const seen = x.worker.posted.filter((m) => m.type === 'perceive').flatMap((m) => m.perceptions).flatMap((p) => p.heard); expect(seen).toHaveLength(1); expect(seen[0]).toMatchObject({ id: 'e1', isAddressed: true, fromName: '甲' }); x.c.close();
  });
  test('say 仅在主线程实际广播成功后返回 say_ack ok:true', async () => {
    const x = await setup(); vi.advanceTimersByTime(SETTLED_MS); const r = x.resident()!;
    x.worker.posted.length = 0;
    x.act(r.id, { type: 'say', text: '你好', toId: x.self.id, sayId: 'say-ok' });
    expect(x.deps.speakAs).toHaveBeenCalled();
    expect(x.worker.posted.filter((m) => m.type === 'say_ack')).toContainEqual({ type: 'say_ack', agentId: r.id, sayId: 'say-ok', ok: true });
    x.deps.speakAs.mockReturnValueOnce(false);
    x.act(r.id, { type: 'say', text: '你好', toId: x.self.id, sayId: 'say-blocked' });
    expect(x.worker.posted.filter((m) => m.type === 'say_ack' && m.sayId === 'say-blocked')).toContainEqual({
      type: 'say_ack', agentId: r.id, sayId: 'say-blocked', ok: false, reason: 'blocked',
    });
    x.c.close();
  });
  test('执行各类动作', async () => {
    const x = await setup(); vi.advanceTimersByTime(SETTLED_MS); const r = x.resident()!; const friend = createActor({ id: 'f', ownerPeerId: B, kind: 'hybrid_afk', name: '乙', avatarSeed: 1, pos: { x: 3, y: 0, z: 8 } }, false); actors.set('f', friend);
    x.act(r.id, { type: 'wave' }, { type: 'think' }); x.c.step(0.1, Date.now()); expect(r.anim).toBe('wave'); vi.advanceTimersByTime(1900); x.c.step(0.1, Date.now()); expect(r.anim).toBe('think');
    friend.pos = { ...r.pos };
    x.act(r.id, { type: 'say', text: '嗨', toId: 'f', topic: '话' }); expect(x.deps.broadcast).toHaveBeenCalledWith(expect.objectContaining({ type: 'agent_thought_arc' })); x.c.step(0.1, Date.now()); expect(r.anim).toBe('idle');
    x.act(r.id, { type: 'goto', x: r.pos.x + 3, z: r.pos.z + 3 }); x.c.step(0.1, Date.now()); expect(r.anim).toBe('walk');
    // 固定朝东建造，随机方向有时恰好落在体素地块内。
    vi.spyOn(Math, 'random').mockReturnValue(0);
    x.act(r.id, { type: 'post', title: 't', body: 'b' }, { type: 'answer', questionId: 'q', title: 't', body: 'b' }, { type: 'build', prefabId: 'tree' });
    expect(x.deps.builder.post).toHaveBeenCalledTimes(2);
    expect(x.deps.builder.place).toHaveBeenCalledOnce();
    x.act('不存在', { type: 'wave' });
    x.c.close();
  });
  test('替邻居推理：转交 Worker、回复带请求编号、显示支援脉冲；可被召唤', async () => {
    const x = await setup(); vi.advanceTimersByTime(SETTLED_MS); const r = x.resident()!; const asker = createActor({ id: `${B.slice(0, 24)}:self`, ownerPeerId: B, kind: 'human', name: '乙', avatarSeed: 1, pos: { x: 3, y: 0, z: 8 } }, false); actors.set(asker.id, asker);
    const request = { requestId: 'q1', fromId: asker.id, fromName: '乙', prompt: '你好', isSwarm: false, priority: 1 };
    expect(x.c.serve('不存在', request)).toBe(false); expect(x.c.hosts(r.id)).toBe(true); expect(x.c.serve(r.id, request)).toBe(true); expect(x.worker.posted.at(-1)).toMatchObject({ type: 'proxy', request });
    x.worker.onmessage!({ data: { type: 'proxy_reply', agentId: r.id, request, text: '你好呀' } }); expect(x.deps.speakAs).toHaveBeenLastCalledWith(r, '你好呀', 'q1', asker.id); expect(x.deps.onProxyReply).toHaveBeenCalledWith(request);
    expect(x.deps.broadcast).toHaveBeenCalledWith(expect.objectContaining({ type: 'agent_thought_arc', topic: SUPPORT_TOPIC, toActorId: asker.id })); expect(thoughtArcs.list.at(-1)?.kind).toBe('support');
    x.c.summon(r.id, asker.id); x.c.step(0.1, Date.now()); expect(r.anim).toBe('walk');
    x.worker.onmessage!({ data: { type: 'inferring', isActive: true } }); expect(useTownStore.getState().isInferring).toBe(true); x.worker.onmessage!({ data: { type: 'inferring', isActive: false } }); x.c.close();
  });
  test('智能体与人类共享同一建造配额（不再设 AGENT_BUILD_SHARE = 2 限制）', async () => {
    const x = await setup();
    vi.advanceTimersByTime(SETTLED_MS);
    x.deps.builder.usedQuota.mockReturnValue(2);
    const resident = x.resident()!;
    const plot = plotOriginOf('0_0');
    vi.spyOn(Math, 'random').mockReturnValue(0);
    // 向东 10 米落入地块内，配额充足也应拒绝。退到地块外再试。
    Object.assign(resident.pos, { x: plot.x - 9, z: plot.z + 1 });
    x.act(resident.id, { type: 'build', prefabId: 'tree' });
    expect(x.deps.builder.place).not.toHaveBeenCalled();
    resident.pos.z = plot.z - 1;
    x.act(resident.id, { type: 'build', prefabId: 'tree' });
    expect(x.deps.builder.place).toHaveBeenCalledExactlyOnceWith(resident, expect.objectContaining({ prefabId: 'tree' }), plot.x + 1, plot.z - 1);
    x.c.close();
  });
  test('没有模型：不出现人形居民，也没人能替人作答', async () => {
    const x = await setup(); useTownStore.setState({ engine: { tier: 0, state: 'ready', progress: 1, message: '' } }); vi.advanceTimersByTime(10_000); expect(x.resident()).toBeUndefined(); expect(x.c.speaker()).toBeNull(); x.c.close();
  });
  test('凭函作答的人选：居民优先；答不上来露个问号并转告', async () => {
    const x = await setup(); vi.advanceTimersByTime(SETTLED_MS); const r = x.resident()!; expect(x.c.speaker()).toBe(r.id); const request = { requestId: 'q', fromId: x.self.id, fromName: '甲', prompt: 'x', isSwarm: false, priority: 1 };
    x.worker.onmessage!({ data: { type: 'proxy_failed', agentId: r.id, request } }); expect(r.emote).toBe('？'); expect(x.deps.onProxyFailed).toHaveBeenCalledWith(request); expect(x.deps.speakAs).not.toHaveBeenCalled(); x.c.close();
  });
  test('没有模型的托管：走去坐下，不说话，回来也不编明信片；模型就绪后由分身接手', async () => {
    const x = await setup(); useTownStore.setState({ engine: { tier: 0, state: 'ready', progress: 1, message: '' } }); x.c.setAfk(true); expect(x.self).toMatchObject({ kind: 'hybrid_afk', restingSince: expect.any(Number) });
    for (let i = 0; i < 400 && x.self.anim !== 'sit'; i += 1) x.c.step(0.1, Date.now()); expect(x.self.anim).toBe('sit'); const at = { ...x.self.pos }; vi.advanceTimersByTime(60_000); x.c.step(0.1, Date.now()); expect(x.self.pos).toEqual(at); expect(x.deps.speakAs).not.toHaveBeenCalled(); expect(x.c.hosts(x.self.id)).toBe(false);
    x.c.setAfk(false); expect(x.self).toMatchObject({ kind: 'human', restingSince: null, anim: 'idle' }); expect(x.worker.posted.some((m) => m.type === 'summarize')).toBe(false);
    x.c.setAfk(true); x.worker.onmessage!({ data: { type: 'engine', report: { tier: 2, state: 'ready', progress: 1, message: '' } } }); expect(x.c.hosts(x.self.id)).toBe(true); expect(x.self.restingSince).toBeNull(); x.c.close();
  });
  test('小精灵只由报时人带，换人即交接，不算居民', async () => {
    const x = await setup(); const sprites = () => [...actors.values()].filter((a) => a.kind === 'sprite'); vi.advanceTimersByTime(2000); expect(sprites()).toHaveLength(0);
    isLeading = true; vi.advanceTimersByTime(1000); expect(sprites().map((a) => a.name)).toEqual(['整理机', '记忆灯']); expect(x.deps.syncActorIds).toHaveBeenCalled(); vi.advanceTimersByTime(3000); const [tidier] = sprites(); const from = { ...tidier!.pos }; for (let i = 0; i < 10; i += 1) x.c.step(0.1, Date.now()); expect(tidier!.pos).not.toEqual(from);
    x.self.anim = 'wave'; x.self.pos = { ...tidier!.pos }; vi.advanceTimersByTime(1000); expect(tidier!.emote).toBe('♪'); x.c.step(0.1, Date.now()); expect(tidier!.anim).toBe('clap'); expect(x.deps.speakAs).not.toHaveBeenCalled();
    isLeading = false; vi.advanceTimersByTime(1000); expect(sprites()).toHaveLength(0); expect(x.deps.broadcast).toHaveBeenCalledWith({ type: 'actor_leave', actorId: tidier!.id }); x.c.close();
  });
  test('托管切换身份标记并请求摘要', async () => {
    const x = await setup(); x.c.setAfk(true); x.c.setAfk(true); expect(x.self.kind).toBe('hybrid_afk'); expect(x.c.isAfk()).toBe(true); x.c.setAfk(false); expect(x.self.kind).toBe('human'); expect(x.worker.posted.map((m) => m.type)).toEqual(['summarize', 'retire']);
    x.worker.onmessage!({ data: { type: 'postcard', agentId: 'a', postcard: {} as EpisodicPostcard, friends: ['乙'], lines: ['做了事'] } }); expect(x.deps.onPostcard).toHaveBeenCalledWith({ postcard: {}, friends: ['乙'], lines: ['做了事'] }); x.worker.onmessage!({ data: { type: 'beat' } }); expect(x.deps.onBeat).toHaveBeenCalled(); x.c.setEngine({ tier: 0 });
    vi.spyOn(console, 'error').mockImplementation(() => {}); x.worker.onerror!({ message: 'x' }); expect(useTownStore.getState().engine.state).toBe('error'); x.worker.onmessage!({ data: { type: 'engine', report: { tier: 0, state: 'ready', progress: 1, message: '' } } }); expect(useTownStore.getState().engine.state).toBe('ready'); x.c.close();
  });
});
