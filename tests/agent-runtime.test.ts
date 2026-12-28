import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { AgentDeps } from '../src/agent/agentController';
import type { FromWorker, ToWorker } from '../src/agent/types';
import type { EpisodicPostcard, PlacedProp } from '../src/types/protocol';
import { DRAFT_TAG } from '../src/types/tags';
import { actorIdFor } from '../src/net/validator';
import { actors, createActor } from '../src/state/actors';
import { SUPPORT_TOPIC, thoughtArcs } from '../src/state/arcs';
import { useTownStore } from '../src/state/useTownStore';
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
  const said = (id: string) => out.flatMap((m) => (m.type === 'actions' && m.agentId === id ? m.actions : [])).filter((x) => x.type === 'say');

  test('感知后发言并能总结，稳定发出心跳', async () => {
    send({ type: 'perceive', perceptions: [perception({ agentId: 'w1', heard })] }); await vi.waitFor(() => expect(said('w1')).toHaveLength(1)); await wait(90);
    send({ type: 'summarize', agentId: 'w1', since: 0 }); await vi.waitFor(() => expect(out.find((m) => m.type === 'postcard')).toMatchObject({ friends: ['甲'], lines: [expect.stringContaining('甲')], postcard: { highlights: [{ kind: 'human_chat', salience: 4, otherActorName: '甲' }] } })); expect(out.some((m) => m.type === 'snapshot')).toBe(true); expect(out.some((m) => m.type === 'beat')).toBe(true); send({ type: 'retire', agentId: 'w1' });
  });
  test('模型改写台词；生成失败回落规则文本', async () => {
    const reply = (c: string) => new Response(JSON.stringify({ choices: [{ message: { content: c } }] })); const f = vi.fn().mockResolvedValueOnce(new Response('{}')).mockResolvedValueOnce(reply('模型说的')).mockRejectedValueOnce(new Error('断开')); vi.stubGlobal('fetch', f);
    send({ type: 'engine', config: { tier: 3, backend: 'bridge', baseUrl: 'http://localhost:1/v1', model: 'm' } }); await vi.waitFor(() => expect(engines().at(-1)).toMatchObject({ tier: 3, state: 'ready' }));
    send({ type: 'perceive', perceptions: [perception({ agentId: 'w2', heard })] }); await vi.waitFor(() => expect(said('w2')[0]).toMatchObject({ text: '模型说的' }));
    send({ type: 'perceive', perceptions: [perception({ agentId: 'w3', heard })] }); await vi.waitFor(() => expect(said('w3')[0]).toMatchObject({ text: expect.stringContaining('08:00') }));
    send({ type: 'engine', config: { tier: 0 } }); await vi.waitFor(() => expect(engines().at(-1)).toMatchObject({ tier: 0, state: 'ready' }));
  });
  test('代理推理按信誉优先，群议给出立场', async () => {
    const ask = (requestId: string, priority: number, isSwarm = false) => send({ type: 'proxy', perception: perception({ agentId: 'w5' }), request: { requestId, fromId: 'p', fromName: '乙', prompt: '该先修桥还是先种树？', isSwarm, priority } });
    const replies = () => out.flatMap((m) => (m.type === 'proxy_reply' ? [m.request.requestId] : []));
    ask('first', 0); ask('stranger', 0); ask('friend', 5, true); await vi.waitFor(() => expect(replies()).toHaveLength(3), 8000); expect(replies()).toEqual(['first', 'friend', 'stranger']);
    expect(out.every((m) => m.type !== 'proxy_reply' || m.text.length > 0)).toBe(true); send({ type: 'retire', agentId: 'w5' });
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
  test('加载失败降级到 Tier 0，中文原因原样展示', async () => {
    vi.stubGlobal('navigator', {}); send({ type: 'engine', config: { tier: 1, backend: 'webllm', modelId: 'm' } }); await vi.waitFor(() => expect(engines().at(-1)).toMatchObject({ tier: 0, state: 'error', message: expect.stringContaining('WebGPU') }));
  });
});

describe('智能体控制器', () => {
  class FakeWorker { static last: FakeWorker; posted: ToWorker[] = []; onmessage: ((e: { data: FromWorker }) => void) | null = null; onerror: ((e: { message: string }) => void) | null = null; terminate = vi.fn(); constructor() { FakeWorker.last = this; } postMessage(m: ToWorker) { this.posted.push(m); } }
  let online = 1;
  const setup = async () => {
    vi.useFakeTimers(); vi.stubGlobal('Worker', FakeWorker); vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) }); vi.stubGlobal('navigator', { hardwareConcurrency: 8 }); actors.clear(); online = 1; useTownStore.setState({ engine: { tier: 2, state: 'ready', progress: 1, message: '' } });
    const { createAgentController } = await import('../src/agent/agentController'); const self = createActor({ id: actorIdFor(A, 'self'), ownerPeerId: A, kind: 'human', name: '甲', avatarSeed: 1, pos: { x: 0, y: 0, z: 8 } }, true); actors.set(self.id, self);
    const deps = { peerId: A, self, zone: { online: () => online, clock: { seconds: () => 0, weather: () => 'sunny' } }, builder: { place: vi.fn(), post: vi.fn(), usedQuota: vi.fn(() => 0), nudge: vi.fn(() => true) }, chunk: vi.fn(() => '0_0'), persona: () => '人设', speakAs: vi.fn(), broadcast: vi.fn(), isHidden: () => false, syncActorIds: vi.fn(), onBeat: vi.fn(), onProxyReply: vi.fn(), onSnapshot: vi.fn(), onPostcard: vi.fn(), keeper: { restoreProp: vi.fn(() => null as PlacedProp | null) } };
    const c = createAgentController(deps as unknown as AgentDeps); const act = (agentId: string, ...actions: Extract<FromWorker, { type: 'actions' }>['actions']) => FakeWorker.last.onmessage!({ data: { type: 'actions', agentId, actions } }); const resident = () => [...actors.values()].find((a) => a.kind === 'agent' && a.isLocal);
    return { c, deps, self, act, resident, worker: FakeWorker.last };
  };
  const chat = (actorId: string, text: string) => ({ type: 'chat', actorId, channel: 'proximity', text, pos: { x: 0, y: 0, z: 8 } }) as const;

  test('独处时居民出现，人多后告辞离场', async () => {
    const x = await setup(); vi.advanceTimersByTime(900); const r = x.resident()!; expect(r).toBeDefined(); online = 9; vi.advanceTimersByTime(3000); expect(x.deps.speakAs).not.toHaveBeenCalled(); // 退场不模板告别 vi.advanceTimersByTime(6000); expect(x.resident()).toBeUndefined(); expect(x.deps.broadcast).toHaveBeenCalledWith({ type: 'actor_leave', actorId: r.id }); x.c.close(); expect(x.worker.terminate).toHaveBeenCalled();
  });
  test('换区后居民留在原地退场；同名时公钥大者改名', async () => {
    const x = await setup(); vi.advanceTimersByTime(900); const { name } = x.resident()!; actors.set('o', createActor({ id: x.resident()!.id < actorIdFor(B, 'resident') ? '0' : actorIdFor(B, 'resident'), ownerPeerId: B, kind: 'agent', name, avatarSeed: 1, pos: { x: 0, y: 0, z: 0 } }, false)); vi.advanceTimersByTime(3000); expect(x.resident()!.name).not.toBe(name);
    x.deps.chunk.mockReturnValue('1_0'); vi.advanceTimersByTime(3000); expect(x.resident()).toBeUndefined(); x.c.close();
  });
  test('听到的话随下一次感知送出，区分是否点名', async () => {
    const x = await setup(); vi.advanceTimersByTime(900); const r = x.resident()!; x.c.hear(chat(x.self.id, `${r.name}你好`), 'e1'); x.c.hear({ ...chat(x.self.id, '远'), pos: { x: 500, y: 0, z: 0 } }, 'e2'); vi.advanceTimersByTime(1000);
    const seen = x.worker.posted.filter((m) => m.type === 'perceive').flatMap((m) => m.perceptions).flatMap((p) => p.heard); expect(seen).toHaveLength(1); expect(seen[0]).toMatchObject({ id: 'e1', isAddressed: true, fromName: '甲' }); x.c.close();
  });
  test('执行各类动作', async () => {
    const x = await setup(); vi.advanceTimersByTime(900); const r = x.resident()!; const friend = createActor({ id: 'f', ownerPeerId: B, kind: 'hybrid_afk', name: '乙', avatarSeed: 1, pos: { x: 3, y: 0, z: 8 } }, false); actors.set('f', friend);
    x.act(r.id, { type: 'wave' }, { type: 'think' }); x.c.step(0.1, Date.now()); expect(r.anim).toBe('wave'); vi.advanceTimersByTime(1900); x.c.step(0.1, Date.now()); expect(r.anim).toBe('think');
    x.act(r.id, { type: 'say', text: '嗨', toId: 'f', topic: '话' }); expect(x.deps.broadcast).toHaveBeenCalledWith(expect.objectContaining({ type: 'agent_thought_arc' })); x.c.step(0.1, Date.now()); expect(r.anim).toBe('idle');
    x.act(r.id, { type: 'goto', x: r.pos.x + 3, z: r.pos.z + 3 }); x.c.step(0.1, Date.now()); expect(r.anim).toBe('walk');
    x.act(r.id, { type: 'post', title: 't', body: 'b' }, { type: 'answer', questionId: 'q', title: 't', body: 'b' }, { type: 'build', prefabId: 'tree' }); expect(x.deps.builder.post).toHaveBeenCalledTimes(2); expect(x.deps.builder.place).toHaveBeenCalledOnce(); x.act('不存在', { type: 'wave' }); x.c.close();
  });
  test('替邻居推理：转交 Worker、回复带请求编号、显示支援脉冲；可被召唤', async () => {
    const x = await setup(); vi.advanceTimersByTime(900); const r = x.resident()!; const asker = createActor({ id: `${B.slice(0, 24)}:self`, ownerPeerId: B, kind: 'human', name: '乙', avatarSeed: 1, pos: { x: 3, y: 0, z: 8 } }, false); actors.set(asker.id, asker);
    const request = { requestId: 'q1', fromId: asker.id, fromName: '乙', prompt: '你好', isSwarm: false, priority: 1 };
    expect(x.c.serve('不存在', request)).toBe(false); expect(x.c.hosts(r.id)).toBe(true); expect(x.c.serve(r.id, request)).toBe(true); expect(x.worker.posted.at(-1)).toMatchObject({ type: 'proxy', request });
    x.worker.onmessage!({ data: { type: 'proxy_reply', agentId: r.id, request, text: '你好呀' } }); expect(x.deps.speakAs).toHaveBeenLastCalledWith(r, '你好呀', 'q1'); expect(x.deps.onProxyReply).toHaveBeenCalledWith(request);
    expect(x.deps.broadcast).toHaveBeenCalledWith(expect.objectContaining({ type: 'agent_thought_arc', topic: SUPPORT_TOPIC, toActorId: asker.id })); expect(thoughtArcs.list.at(-1)?.kind).toBe('support');
    x.c.summon(r.id, asker.id); x.c.step(0.1, Date.now()); expect(r.anim).toBe('walk');
    x.worker.onmessage!({ data: { type: 'inferring', isActive: true } }); expect(useTownStore.getState().isInferring).toBe(true); x.worker.onmessage!({ data: { type: 'inferring', isActive: false } }); x.c.close();
  });
  test('智能体最多占用主人两个建造配额', async () => {
    const x = await setup(); vi.advanceTimersByTime(900); x.deps.builder.usedQuota.mockReturnValue(2); x.act(x.resident()!.id, { type: 'build', prefabId: 'tree' }); expect(x.deps.builder.place).not.toHaveBeenCalled(); x.c.close();
  });
  test('托管切换身份标记并请求摘要', async () => {
    const x = await setup(); x.c.setAfk(true); x.c.setAfk(true); expect(x.self.kind).toBe('hybrid_afk'); expect(x.c.isAfk()).toBe(true); x.c.setAfk(false); expect(x.self.kind).toBe('human'); expect(x.worker.posted.map((m) => m.type)).toEqual(['summarize', 'retire']);
    x.worker.onmessage!({ data: { type: 'postcard', agentId: 'a', postcard: {} as EpisodicPostcard, friends: ['乙'], lines: ['做了事'] } }); expect(x.deps.onPostcard).toHaveBeenCalledWith({ postcard: {}, friends: ['乙'], lines: ['做了事'] }); x.worker.onmessage!({ data: { type: 'beat' } }); expect(x.deps.onBeat).toHaveBeenCalled(); x.c.setEngine({ tier: 0 });
    vi.spyOn(console, 'error').mockImplementation(() => {}); x.worker.onerror!({ message: 'x' }); expect(useTownStore.getState().engine.state).toBe('error'); x.worker.onmessage!({ data: { type: 'engine', report: { tier: 0, state: 'ready', progress: 1, message: '' } } }); expect(useTownStore.getState().engine.state).toBe('ready'); x.c.close();
  });
});
