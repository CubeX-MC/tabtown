import { afterEach, describe, expect, test, vi } from 'vitest';
import { createBridgeEngine } from '../src/agent/engines/bridgeEngine';
import { applyAffordance, buildAffordances, createMind, isConversationConverged } from '../src/agent/engines/fsmEngine';
import { formatSocialContext, loadSocialLedger, retrieveMemories, saveSocialLedger, touchSocialLedger } from '../src/agent/memory';
import { createComputeBudget } from '../src/agent/noiseBudget';
import { parseAffordanceOutput } from '../src/agent/prompt';
import { planResident } from '../src/agent/residents';
import type { FromWorker, ToWorker } from '../src/agent/types';
import { schedulerToServeMode, serveModeToScheduler } from '../src/net/policy';
import { isLinkPayload } from '../src/net/validator';
import { perception } from './helpers';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('v2.0 Step 1 核心能力', () => {
  test('零 Embedding 混合检索：BM25 + 实体重合 + 新近度 + 重要性', () => {
    const now = Date.now();
    const memories = [
      { at: now - 1000, kind: 'heard' as const, who: '甲', entities: [A], importance: 8, text: '灯塔需要三个人共鸣才能点亮' },
      { at: now - 3600_000 * 48, kind: 'read' as const, who: '乙', entities: [B], importance: 2, text: '今天天气真不错适合散步' },
      { at: now - 5000, kind: 'restored' as const, entities: [A], importance: 7, text: '铭记了广场边的旧长椅' },
    ];
    const ranked = retrieveMemories(memories, { text: '灯塔 共鸣', nearbyPeerIds: [A], now, limit: 2 });
    expect(ranked[0]!.episode.text).toContain('灯塔');
    expect(ranked).toHaveLength(2);
  });

  test('人物关系账本 Social Ledger 持久化与上下文格式化', async () => {
    let ledger = touchSocialLedger({}, A, { at: 100, note: '守信的木匠', fulfilledDelta: 2 });
    ledger = touchSocialLedger(ledger, A, { at: 200, defaultedDelta: 1 });
    await saveSocialLedger('citizen-1', ledger);
    const loaded = await loadSocialLedger('citizen-1');
    expect(loaded[A]).toMatchObject({ interactionCount: 2, fulfilledClaims: 2, defaultedClaims: 1, impressionSummary: '守信的木匠' });
    const text = formatSocialContext(loaded, [A], { [A]: '老榆' });
    expect(text).toContain('老榆');
    expect(text).toContain('守约2/失信1');
  });

  test('Affordance Menu 覆盖遗迹铭记、附议、共鸣与跨区探索，解析稳定', () => {
    const me = perception({
      citizenKind: 'sovereign_citizen',
      heard: [{ id: 'h1', fromId: 'p1', fromPeerId: B, seq: 42, fromName: '乙', fromKind: 'agent', text: '快看那座褪色的灯塔', isAddressed: true }],
      ruins: [{ id: 'r1', name: '旧长椅', x: 5, z: 5, chunk: '0_0', ageMs: 80_000_000 }],
      blueprints: [{ id: 'bp1', name: '传送门', x: 10, z: 10, chunk: '0_0', required: 3 }],
    });
    const options = buildAffordances(me, createMind(0), 10_000, () => 0);
    const kinds = options.map((o) => o.kind);
    expect(kinds).toContain('reply');
    expect(kinds).toContain('echo_chat');
    expect(kinds).toContain('restore_ruin');
    expect(kinds).toContain('join_ritual');

    const ruinOpt = options.find((o) => o.kind === 'restore_ruin')!;
    const appliedRuin = applyAffordance(me, createMind(0), ruinOpt, '我这就去看看', 10_000);
    expect(appliedRuin.actions[0]).toMatchObject({ type: 'restore_ruin', propId: 'r1' });

    const echoOpt = options.find((o) => o.kind === 'echo_chat')!;
    const appliedEcho = applyAffordance(me, createMind(0), echoOpt, '', 10_000);
    expect(appliedEcho.actions[0]).toMatchObject({ type: 'echo_chat', targetPeerId: B, targetSeq: 42 });

    expect(parseAffordanceOutput('<think>hmm</think>{"choiceIndex":2,"speech":"我来帮忙"}', 4)).toEqual({ choiceIndex: 2, speech: '我来帮忙' });
    expect(parseAffordanceOutput('选择 1', 4)).toEqual({ choiceIndex: 1, speech: '' });
    expect(isConversationConverged('好的再见', '拜拜回头聊')).toBe(true);
    expect(isConversationConverged('今天去修桥吗', '我同意先去修东边')).toBe(false);
  });

  test('独立主权 AI 公民不受 8 人退场限制，本地思考冷却按角色独立计数', () => {
    expect(planResident(20, true, true, true, 'sovereign_citizen')).toBe('keep');
    expect(planResident(20, true, false, true, 'sovereign_citizen')).toBe('spawn');
    expect(planResident(20, true, true, true, 'ephemeral_filler')).toBe('retire');
    const budget = createComputeBudget(() => 2);
    expect(budget.canThink('a', 0)).toBe(true);
    budget.noteThought('a', 0);
    budget.noteThought('a', 1_000);
    expect(budget.canThink('a', 2_000)).toBe(false);
    expect(budget.canThink('b', 2_000)).toBe(true);
    expect(budget.canThink('a', 61_000)).toBe(true);
  });

  test('Bridge SSE 流式接收与 json_schema 结构化输出', async () => {
    const encoder = new TextEncoder();
    const sseBody = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"你"}}]}\n\n'));
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"好"}}]}\n\n'));
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      },
    });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
      .mockResolvedValueOnce(new Response(sseBody, { status: 200, headers: { 'content-type': 'text/event-stream' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ message: { content: '{"choiceIndex":0}' } }] }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const engine = await createBridgeEngine('https://api.example.com/v1', 'gpt-x', 'sk-demo');
    expect(await engine.generate([{ role: 'user', content: 'hi' }], 64)).toBe('你好');
    expect(await engine.generate([{ role: 'user', content: 'pick' }], 64, { jsonSchema: { type: 'object' } })).toBe('{"choiceIndex":0}');
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toMatchObject({ authorization: 'Bearer sk-demo' });
    expect(String(fetchMock.mock.calls[2]?.[1]?.body)).toContain('json_schema');
  });

  test('TAP v2.0 协议校验与 ServeMode <-> SchedulerMode 映射', () => {
    expect(schedulerToServeMode(serveModeToScheduler('claims'))).toBe('claims');
    expect(schedulerToServeMode(serveModeToScheduler('mutual'))).toBe('mutual');
    expect(schedulerToServeMode(serveModeToScheduler('trusted'))).toBe('trusted');
    expect(schedulerToServeMode(serveModeToScheduler('fifo'))).toBe('fifo');
    const card = {
      type: 'agent_card',
      card: {
        peerId: A, actorId: `${A.slice(0, 24)}:self`, displayName: '阿灯', citizenKind: 'sovereign_citizen',
        runtime: 'headless_mcp', modelLabel: 'External-MCP', bio: '守护灯塔', capabilities: ['proxy_inference'],
        schedulerMode: 'claim_priority', transparency: 'open_mind', updatedAt: Date.now(),
      },
    };
    expect(isLinkPayload(card, A)).toBe(true);
    expect(isLinkPayload(card, B)).toBe(false);
    expect(isLinkPayload({ type: 'thought_trace', actorId: `${A.slice(0, 24)}:self`, summary: '决定修桥', activeGoal: 'build', ts: Date.now() }, A)).toBe(true);
    expect(isLinkPayload({ type: 'citizen_hello', from: 't1', to: 't2', hostPeerId: B, chunk: '0_0' }, A)).toBe(true);
  });

  test('Worker 统一互斥锁：2 个智能体并发 + 5 条 proxy 请求严格串行零重叠', async () => {
    const out: FromWorker[] = [];
    const scope = { postMessage: (m: FromWorker) => void out.push(m), onmessage: null as unknown as (e: { data: ToWorker }) => void };
    Object.assign(globalThis, { self: scope });
    if (!scope.onmessage) await import('../src/agent/agent.worker');
    let inflight = 0;
    let maxInflight = 0;
    const f = vi.fn(async (url: string) => {
      if (url.endsWith('/models')) return new Response('{}');
      inflight += 1;
      maxInflight = Math.max(maxInflight, inflight);
      await new Promise((r) => setTimeout(r, 20));
      inflight -= 1;
      return new Response(JSON.stringify({ choices: [{ message: { content: '收到' } }] }));
    });
    vi.stubGlobal('fetch', f);
    scope.onmessage({ data: { type: 'engine', config: { tier: 3, backend: 'bridge', baseUrl: 'http://localhost:9/v1', model: 'm' } } });
    await vi.waitFor(() => expect(out.some((m) => m.type === 'engine' && m.report.state === 'ready')).toBe(true));

    scope.onmessage({
      data: {
        type: 'perceive',
        perceptions: [
          perception({ agentId: 'c1', heard: [{ id: 'h1', fromId: 'u1', fromName: '人1', fromKind: 'human', text: '嗨1', isAddressed: true }] }),
          perception({ agentId: 'c2', heard: [{ id: 'h2', fromId: 'u2', fromName: '人2', fromKind: 'human', text: '嗨2', isAddressed: true }] }),
        ],
      },
    });
    for (let i = 0; i < 5; i += 1) {
      scope.onmessage({
        data: {
          type: 'proxy',
          perception: perception({ agentId: i % 2 === 0 ? 'c1' : 'c2' }),
          request: { requestId: `pr-${i}`, fromId: 'u', fromName: '客', prompt: `问${i}`, isSwarm: false, priority: i },
        },
      });
    }
    await vi.waitFor(() => expect(out.filter((m) => m.type === 'proxy_reply')).toHaveLength(5), { timeout: 12_000 });
    expect(maxInflight).toBe(1);
    scope.onmessage({ data: { type: 'retire', agentId: 'c1' } });
    scope.onmessage({ data: { type: 'retire', agentId: 'c2' } });
    scope.onmessage({ data: { type: 'engine', config: { tier: 0 } } });
  }, 15_000);
});
