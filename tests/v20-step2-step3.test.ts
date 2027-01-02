import { afterEach, describe, expect, test, vi } from 'vitest';
import { applyAffordance, buildAffordances, createMind, decide } from '../src/agent/engines/fsmEngine';
import { buildPrompt } from '../src/agent/prompt';
import { createAgentController, type AgentDeps } from '../src/agent/agentController';
import type { FromWorker, ToWorker } from '../src/agent/types';
import { actorIdFor } from '../src/net/validator';
import { actors, createActor } from '../src/state/actors';
import { useTownStore } from '../src/state/useTownStore';
import { toggleObserver, toggleView } from '../src/world/controls/keyboard';
import { BLUEPRINT_SPECS, blueprintCells, isAgentCard, isThoughtTrace, TAP_RESOURCES, TAP_TOOLS, validateBlueprintArgs, validateSchedulerMode } from '../packages/core/src/index';
import { createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import { createLoopbackBus } from '../packages/daemon/src/adapters/transport';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';
import { handleMcpRequest } from '../packages/daemon/src/mcp/server';
import { createBudgetGate } from '../packages/daemon/src/sandbox/budgetGate';
import { perception } from './helpers';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('v2.0 Step 2: tabtown-core、tabtown-daemon 与 MCP 闭环', () => {
  test('参数化蓝图、AgentCard 与 TAP 协议校验', () => {
    expect(blueprintCells('hut', 'stone').length).toBeGreaterThan(10);
    expect(blueprintCells('tower').length).toBeGreaterThan(10);
    expect(blueprintCells('pavilion', 'bamboo').length).toBeGreaterThan(10);
    expect(blueprintCells('plaza_arch', 'brick').length).toBeGreaterThan(8);
    expect(BLUEPRINT_SPECS.lighthouse.requiresRitual).toBe(true);
    expect(validateBlueprintArgs({ blueprintId: 'hut', x: 10, z: 10 })).toBeNull();
    expect(validateBlueprintArgs({ blueprintId: 'bad', x: 10, z: 10 })).toBe('invalid_blueprint_id');
    expect(validateSchedulerMode('claim_priority')).toBe(true);
    expect(TAP_RESOURCES).toHaveLength(20);
    expect(TAP_TOOLS.length).toBeGreaterThanOrEqual(23);
    expect(isAgentCard({
      peerId: A, actorId: `${A.slice(0, 24)}:self`, displayName: 'A', citizenKind: 'sovereign_citizen',
      runtime: 'headless_mcp', bio: 'hi', capabilities: ['proxy_inference'], schedulerMode: 'fifo', transparency: 'open_mind', updatedAt: Date.now(),
    })).toBe(true);
    expect(isAgentCard({
      peerId: A, actorId: `${A.slice(0, 24)}:self`, displayName: 'A', citizenKind: 'sovereign_citizen',
      runtime: 'headless_mcp', bio: '修'.repeat(200), capabilities: ['proxy_inference'], schedulerMode: 'fifo', transparency: 'open_mind', updatedAt: Date.now(),
    })).toBe(true);
    expect(isAgentCard({
      peerId: A, actorId: `${A.slice(0, 24)}:self`, displayName: 'A', citizenKind: 'sovereign_citizen',
      runtime: 'headless_mcp', bio: '修'.repeat(201), capabilities: ['proxy_inference'], schedulerMode: 'fifo', transparency: 'open_mind', updatedAt: Date.now(),
    })).toBe(false);
    expect(isThoughtTrace({ type: 'thought_trace', actorId: 'a:self', summary: 's', activeGoal: 'g', ts: Date.now() })).toBe(true);
  });

  test('预算闸门 budget.json：超额拦截且零外发', () => {
    const gate = createBudgetGate({ maxDailyClaimsIssued: 1, maxDailyPriorityWeight: 5, requireHumanApprovalFor: ['dispute_claim'] });
    expect(gate.checkApproval('dispute_claim', 'x')).toEqual({ ok: false, reason: 'human_approval_required:dispute_claim' });
    expect(gate.consumeClaimIssue(3).ok).toBe(true);
    expect(gate.consumeClaimIssue(1)).toEqual({ ok: false, reason: 'budget_exceeded:maxDailyClaimsIssued' });
    expect(gate.remaining().dailyClaimsLeft).toBe(0);
  });

  test('双无头 MCP 公民完整经济闭环：签发 → 核销 → 重复核销拦截 already_burned → 预算封顶', async () => {
    const bus = createLoopbackBus();
    const aStorage = createMemoryStorage();
    const bStorage = createMemoryStorage();
    const a = await createDaemonCitizen({
      displayName: 'CitizenA',
      chunks: ['0_0'],
      lighthouse: true,
      budget: { maxDailyClaimsIssued: 2, maxDailyPriorityWeight: 10 },
      storage: aStorage,
      transport: bus.connect('placeholder'), // overwritten below after key generation
      onProxyPrompt: async (prompt) => `A-answered:${prompt}`,
    });
    const b = await createDaemonCitizen({
      displayName: 'CitizenB',
      chunks: ['0_0'],
      storage: bStorage,
      transport: bus.connect('placeholder-b'),
    });
    // Wire real peerIds onto the loopback bus so routed sends land properly
    const transportA = bus.connect(a.peerId);
    const ackedByA: Array<{ requestId?: string; accepted?: boolean; rejectReason?: string }> = [];
    const origSend = transportA.send.bind(transportA);
    transportA.send = (to, env) => {
      const p = env.payload as { type?: string; requestId?: string; accepted?: boolean; rejectReason?: string };
      if (p.type === 'claim_redeem_ack') ackedByA.push({ requestId: p.requestId, accepted: p.accepted, rejectReason: p.rejectReason });
      origSend(to, env);
    };
    const realA = await createDaemonCitizen({
      secretKeyHex: await aStorage.get<string>('identity:secretKeyHex'),
      displayName: 'CitizenA',
      chunks: ['0_0'],
      lighthouse: true,
      budget: { maxDailyClaimsIssued: 2, maxDailyPriorityWeight: 10 },
      storage: aStorage,
      transport: transportA,
      onProxyPrompt: async (prompt) => `A-answered:${prompt}`,
    });
    const realB = await createDaemonCitizen({
      secretKeyHex: await bStorage.get<string>('identity:secretKeyHex'),
      displayName: 'CitizenB',
      chunks: ['0_0'],
      storage: bStorage,
      transport: bus.connect(b.peerId),
    });
    await realA.start();
    await realB.start();

    // MCP initialize / resources / tools handshake
    const init = (await handleMcpRequest(realA, { jsonrpc: '2.0', id: 1, method: 'initialize' })) as { result: unknown };
    expect(init.result).toMatchObject({ serverInfo: { name: 'tabtown-daemon', version: '3.0.0' } });
    const listRes = (await handleMcpRequest(realA, { jsonrpc: '2.0', id: 2, method: 'resources/list' })) as { result: { resources: unknown[] } };
    expect(listRes.result.resources).toHaveLength(20);
    const readSelf = await handleMcpRequest(realA, { jsonrpc: '2.0', id: 3, method: 'resources/read', params: { uri: 'town://self' } });
    expect(JSON.stringify(readSelf)).toContain('CitizenA');

    // Step 2 acceptance sequence: move_to -> build_blueprint -> say -> issue_claim
    const moveRes = (await handleMcpRequest(realA, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'move_to', arguments: { x: 6, z: 4 } } })) as { result: { isError: boolean } };
    expect(moveRes.result.isError).toBe(false);
    const buildRes = await realA.callTool('build_blueprint', { blueprintId: 'pavilion', x: 8, z: 8, palette: 'bamboo', label: 'Tea' });
    expect(buildRes.ok).toBe(true);
    const sayRes = await realA.callTool('say', { text: 'Welcome to the observatory!', channel: 'proximity' });
    expect(sayRes.ok).toBe(true);

    const issueRes = await realA.callTool('issue_claim', {
      beneficiaryPeerId: realB.peerId,
      serviceKind: 'proxy_inference',
      priorityWeight: 5,
      description: 'One priority inference',
      transferable: true,
      burnOnRedeem: true,
      expiresInHours: 24,
    });
    expect(issueRes.ok).toBe(true);
    const claimId = (issueRes.data as { claimId: string }).claimId;
    const savedClaim = (issueRes.data as { claim: unknown }).claim;

    // Wait for B to receive the signed claim
    await vi.waitFor(() => {
      const claims = realB.readResource('town://claims') as { held: { terms: { claimId: string } }[] };
      expect(claims.held.some((c) => c.terms.claimId === claimId)).toBe(true);
    });

    // B redeems claim once -> accepted + high-priority answer
    const redeem1 = await realB.callTool('redeem_claim', { claimId, promptText: 'How to govern?' });
    expect(redeem1.ok).toBe(true);
    expect((redeem1.data as { responseText: string }).responseText).toBe('A-answered:How to govern?');

    // Direct cryptographic double-redeem attempt against A using original signed claim -> must reject with already_burned
    const { createSigner, endorseCoreClaim } = await import('../packages/core/src/index');
    const bKey = (await bStorage.get<string>('identity:secretKeyHex'))!;
    const bSigner = createSigner(bKey);
    const endorsedAgain = endorseCoreClaim(bSigner, savedClaim as never, realA.peerId, Date.now() + 50);
    const replaySender = bus.connect(realB.peerId);
    replaySender.send(realA.peerId, bSigner.sign({
      type: 'claim_redeem_request',
      claim: endorsedAgain,
      requestId: 'dup-req-1',
      promptText: 'Double?',
    }));
    await vi.waitFor(() => {
      expect(ackedByA.find((m) => m.requestId === 'dup-req-1')).toEqual({
        requestId: 'dup-req-1',
        accepted: false,
        rejectReason: 'already_burned',
      });
    });
    await realA.callTool('emit_thought_trace', { summary: 'test trace', activeGoal: 'observe' });
    // Double-issue beyond budget.maxDailyClaimsIssued (2) is strictly rejected!
    const issue2 = await realA.callTool('issue_claim', {
      beneficiaryPeerId: realB.peerId, serviceKind: 'proxy_inference', priorityWeight: 5, description: 'Two', transferable: false, burnOnRedeem: true,
    });
    expect(issue2.ok).toBe(true);
    const issue3 = await realA.callTool('issue_claim', {
      beneficiaryPeerId: realB.peerId, serviceKind: 'proxy_inference', priorityWeight: 1, description: 'Over budget', transferable: false, burnOnRedeem: true,
    });
    expect(issue3).toEqual({ ok: false, error: 'budget_exceeded:maxDailyClaimsIssued' });

    // Snapshot export returns SHA-256 content hash
    const snap = await realA.exportSnapshot();
    expect(snap?.sha256).toMatch(/^[0-9a-f]{64}$/);

    // Other tools sanity coverage (enforcing echo target existence, bell reach, and ruin target existence)
    expect((await realA.callTool('echo_chat', { targetPeerId: realB.peerId, targetSeq: 999 })).ok).toBe(false);
    await realB.callTool('say', { text: 'Hello from B!' });
    await vi.waitFor(() => {
      const chatList = realA.readResource('town://chat') as Array<{ peerId: string; seq: number; text: string }>;
      expect(chatList.some((c) => c.peerId === realB.peerId && c.text === 'Hello from B!')).toBe(true);
    });
    const bMsg = (realA.readResource('town://chat') as Array<{ peerId: string; seq: number; text: string }>).find((c) => c.peerId === realB.peerId && c.text === 'Hello from B!')!;
    expect((await realA.callTool('echo_chat', { targetPeerId: realB.peerId, targetSeq: bMsg.seq })).ok).toBe(true);
    expect((await realA.callTool('ring_bell', { text: 'Too far!' })).error).toBe('too_far_from_bell');
    await realA.callTool('move_to', { x: -8.5, z: 7.5 });
    expect((await realA.callTool('ring_bell', { text: 'Town hall!' })).ok).toBe(true);
    expect((await realA.callTool('ring_bell', { text: 'Too fast!' })).error).toBe('bell_cooldown');
    expect((await realA.callTool('post_bulletin', { title: 'Charter', body: 'Peace' })).ok).toBe(true);
    expect((await realA.callTool('restore_ruin', { targetKind: 'prop', targetId: 'x' })).error).toBe('target_not_found');
    expect((await realA.callTool('travel_chunk', { cx: 1, cz: 0 })).ok).toBe(true);
    expect((await realA.callTool('set_scheduler_policy', { mode: 'pool_delegate' })).ok).toBe(true);
    expect((await realA.callTool('publish_credit', { entries: [{ target: realB.peerId, stance: 1, tag: 'reliable' }] })).ok).toBe(true);

    await realA.stop();
    await realB.stop();
  });
});

describe('v2.0 Step 3 与分支覆盖补强', () => {
  test('视角切换保留第一人称并支持 V 循环进入上帝观测模式', () => {
    useTownStore.setState({ cameraMode: '3d', viewMode: 'visitor', isFirstPerson: false });
    toggleView();
    expect(useTownStore.getState()).toMatchObject({ cameraMode: '1p', viewMode: 'visitor', isFirstPerson: true });
    toggleView();
    expect(useTownStore.getState()).toMatchObject({ cameraMode: 'overview', viewMode: 'observer', isFirstPerson: false });
    toggleView();
    expect(useTownStore.getState()).toMatchObject({ cameraMode: '2.5d', viewMode: 'iso25d', isFirstPerson: false });
    toggleView();
    expect(useTownStore.getState()).toMatchObject({ cameraMode: '3d', viewMode: 'visitor', isFirstPerson: false });
    toggleObserver();
    expect(useTownStore.getState()).toMatchObject({ cameraMode: 'overview', viewMode: 'observer' });
    toggleObserver();
    expect(useTownStore.getState()).toMatchObject({ cameraMode: '2.5d', viewMode: 'iso25d' });
  });

  test('Affordance 全分支与 decideRuin + prompt 统一上下文装配', () => {
    const me = perception({
      citizenKind: 'sovereign_citizen',
      notes: [{ id: 'n1', title: '新公告', body: '一起修路', author: '甲', isMine: false }],
      questions: [{ id: 'q1', title: '图书馆在哪', body: '找不到', author: '乙', isMine: false }],
      ruins: [{ id: 'r1', name: '古碑', x: 3, z: 3, chunk: '0_0', ageMs: 80_000_000 }],
      blueprints: [{ id: 'bp1', name: '灯塔', x: 5, z: 5, chunk: '0_0', required: 3 }],
      furniture: [{ id: 'f1', prefabId: 'bench', x: 1, z: 6, rotY: 0, origin: { x: 1, z: 6 }, movedBy: null }],
      nearby: [{ id: 'p1', peerId: A, name: '阿明', kind: 'human', dist: 2, pos: { x: 1, y: 0, z: 6 } }],
      heard: [{ id: 'h1', fromId: 'p1', fromPeerId: A, seq: 1, fromName: '阿明', fromKind: 'human', text: '灯塔怎么点亮', isAddressed: true }],
    });
    const m = createMind(0);
    for (const kind of ['reply', 'join_ritual', 'read_note', 'answer_question', 'greet', 'travel_chunk', 'sit', 'wander'] as const) {
      const opt = {
        index: 0, kind, label: kind, targetId: 'p1', targetName: '阿明',
        line: me.heard[0], note: me.notes[0], blueprint: me.blueprints![0], chunkTarget: { cx: 1, cz: 0 },
      };
      expect(applyAffordance(me, m, opt, '好的', 20_000).actions.length).toBeGreaterThan(0);
    }
    expect(buildAffordances(perception({ furniture: me.furniture, citizenKind: 'sovereign_citizen' }), m, 20_000).length).toBeGreaterThanOrEqual(2);
    const dRuin = decide(perception({ ruins: me.ruins, nextBuildAt: undefined } as never), { ...m, nextReadAt: 999_999, nextAnswerAt: 999_999, nextBuildAt: 999_999, nextRestoreAt: 0 }, 20_000);
    expect(dRuin.actions[0]).toMatchObject({ type: 'restore_ruin', propId: 'r1' });

    const msgs = buildPrompt(
      me,
      [{ at: 100, kind: 'heard', who: '阿明', entities: [A], text: '灯塔很重要' }],
      { kind: 'reply', toName: '阿明', toId: 'p1', prompt: '灯塔怎么点亮', actionIndex: 0, isSwarm: true },
      { social: { [A]: { lastSeenAt: 100, interactionCount: 3, impressionSummary: '热心', fulfilledClaims: 1, defaultedClaims: 0 } }, dialogue: [{ role: 'other', name: '阿明', text: '嗨' }], peerNames: { [A]: '阿明' } },
    );
    expect(msgs[0]!.content).toContain('热心');
    expect(msgs[0]!.content).toContain('多人讨论');
    expect(msgs[1]!.content).toContain('当前对话最近记录');
  });

  test('控制器执行 v2.0 新动作：restore_ruin / echo_chat / join_ritual / travel_chunk / thought_trace', async () => {
    class FakeWorker { static last: FakeWorker; posted: ToWorker[] = []; onmessage: ((e: { data: FromWorker }) => void) | null = null; terminate = vi.fn(); constructor() { FakeWorker.last = this; } postMessage(m: ToWorker) { this.posted.push(m); } }
    vi.useFakeTimers();
    vi.stubGlobal('Worker', FakeWorker);
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
    vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
    actors.clear();
    useTownStore.setState({
      engine: { tier: 2, state: 'ready', progress: 1, message: '' },
      casting: { role: 'resident', name: '', persona: '', look: null },
      props: [{ id: 'bp-1', prefabId: 'lighthouse', pos: { x: 4, y: 0, z: 4 }, rotY: 0, colorHex: '#c8553d', creatorPeerId: A, createdAt: 1, activationState: 'blueprint' }],
    });
    const self = createActor({ id: actorIdFor(A, 'self'), ownerPeerId: A, kind: 'human', name: '主', avatarSeed: 1, pos: { x: 0, y: 0, z: 8 } }, true);
    actors.set(self.id, self);
    const echoAs = vi.fn();
    const travelAs = vi.fn();
    const onThoughtTrace = vi.fn();
    const restoreProp = vi.fn(() => null);
    const deps = {
      peerId: A, sovereignPeerId: 'c'.repeat(64), self, zone: { online: () => 1, isLeading: () => false, clock: { seconds: () => 0, weather: () => 'sunny' } },
      builder: { place: vi.fn(), post: vi.fn(), usedQuota: vi.fn(() => 0), nudge: vi.fn(() => true) },
      keeper: { restoreProp }, chunk: () => '0_0', persona: () => 'x', speakAs: vi.fn(), echoAs, travelAs, onThoughtTrace,
      onProxyReply: vi.fn(), onProxyFailed: vi.fn(), onSnapshot: vi.fn(), onPostcard: vi.fn(),
      broadcast: vi.fn(), isHidden: () => false, syncActorIds: vi.fn(), onBeat: vi.fn(),
    };
    const ctrl = createAgentController(deps as unknown as AgentDeps);
    vi.advanceTimersByTime(6_500);
    const r = [...actors.values()].find((a) => a.kind === 'agent' && a.isLocal)!;
    FakeWorker.last.onmessage!({
      data: {
        type: 'actions',
        agentId: r.id,
        actions: [
          { type: 'restore_ruin', propId: 'r-far', x: 50, z: 50 },
          { type: 'restore_ruin', propId: 'r-near', x: r.pos.x, z: r.pos.z },
          { type: 'echo_chat', targetPeerId: B, targetSeq: 9, lineId: 'l9' },
          { type: 'travel_chunk', cx: 1, cz: 0 },
          { type: 'thought_trace', summary: '思考', activeGoal: 'explore' },
          { type: 'join_ritual', blueprintPropId: 'bp-1', x: 4, z: 4 },
        ],
      },
    });
    expect(restoreProp).toHaveBeenCalledWith(r, 'r-near');
    expect(echoAs).toHaveBeenCalledWith(r, B, 9);
    expect(travelAs).toHaveBeenCalledWith(r, 1, 0);
    expect(onThoughtTrace).toHaveBeenCalled();
    // @nickname explicit mention triggers addressed=true even far across speaker group
    ctrl.hear({ type: 'chat', actorId: self.id, channel: 'proximity', text: `@${r.name} 你好`, pos: { x: r.pos.x + 2, y: 0, z: r.pos.z } }, 'e-at', A, 5);
    ctrl.close();
  });
});
