import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PROMPT_BUDGET_LIMITS, estimateMessagesTokens, fitPromptBudgetLayout, fitMessagesToBudget,
  isLinkPayload, type PeerId,
} from '../packages/core/src/index';
import { dialogueHistoryWithoutCurrent } from '../src/agent/prompt';
import { connectionNotice, RELAY_CONNECT_TIMEOUT_MS } from '../packages/core/src/net/reach';
import { aiStatusSummary, engineProgressPercent, formatAiStatusLabel } from '../src/state/ux';
import { classifyLoadPhase, isAbortLikeError } from '../src/agent/loadPhase';
import { createMutualAid } from '../src/app/mutualAid';
import { actorIdFor } from '../packages/core/src/index';
import { buildChronicleEntries, filterChronicle, localizeChronicleEntries, localizeChronicleEntry } from '../src/state/chronicle';

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');
const A = 'a'.repeat(64) as PeerId;
const B = 'b'.repeat(64) as PeerId;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('P1-14 relay timeout, offline awareness and solo-speech hint', () => {
  it('switches to the timeout notice after 8s with no relay/peer signal and handles offline/online', () => {
    expect(RELAY_CONNECT_TIMEOUT_MS).toBe(8_000);
    expect(connectionNotice({ hasSignal: false, waitedMs: 7_999, online: true })).toBe('connecting');
    expect(connectionNotice({ hasSignal: false, waitedMs: 8_000, online: true })).toBe('timeout');
    expect(connectionNotice({ hasSignal: false, waitedMs: 30_000, online: true })).toBe('timeout');
    expect(connectionNotice({ hasSignal: true, waitedMs: 0, online: true })).toBe('connected');
    expect(connectionNotice({ hasSignal: true, waitedMs: 99_000, online: false })).toBe('offline');
  });

  it('renders the status card on mobile too, with retry and relay-setting entries plus online/offline listeners', () => {
    const src = read('src/ui/StatusCard.tsx');
    expect(src).not.toContain('desktop-only-bar');
    expect(src).toContain("addEventListener('online'");
    expect(src).toContain("addEventListener('offline'");
    expect(src).toContain("t('暂时连不上，正在单机游玩，重试中')");
    expect(src).toContain("t('网络已断开，正在单机游玩')");
    expect(src).toContain("t('重试')");
    expect(src).toContain("t('中继设置')");
    expect(src).toContain('openNetworkHelp');
    expect(src).toContain('window.location.reload()');
    const css = read('src/styles.css');
    expect(css).toMatch(/@media \(max-width: 768px\) \{[^}]*\.status \{/s);
  });

  it('tells the player when nobody is around to hear a message', () => {
    const town = read('src/app/townClient.ts');
    expect(town).toContain("showToast(t('附近没有人听到'))");
    expect(town).toContain('CHAT_PROXIMITY_RADIUS_M');
    // It lives on the self-speech path, after the message actually went out.
    const speakAs = town.slice(town.indexOf('const speakAs = ('), town.indexOf('const echoQuestion ='));
    expect(speakAs).toContain("showToast(t('附近没有人听到'))");
    expect(speakAs.indexOf("showToast(t('附近没有人听到'))")).toBeGreaterThan(speakAs.indexOf('say(actor, finalText)'));
  });
});

describe('P1-15 model download progress, error state, frame governor and real cancel', () => {
  it('summarises error and download/compile progress for the top pill', () => {
    expect(aiStatusSummary({ engineState: 'error', engineTier: 0, standInOn: false, sovereignOn: false, rentalOn: false }))
      .toEqual({ mode: 'error', activeRoles: 0, tone: 'amber' });
    expect(aiStatusSummary({ engineState: 'loading', engineTier: 1, standInOn: true, sovereignOn: false, rentalOn: false }))
      .toEqual({ mode: 'loading', activeRoles: 1, tone: 'amber' });
    expect(engineProgressPercent(0.423)).toBe(42);
    expect(engineProgressPercent(1.7)).toBe(100);
    expect(engineProgressPercent(-0.2)).toBe(0);
    expect(engineProgressPercent(Number.NaN)).toBe(0);
    expect(formatAiStatusLabel({ mode: 'loading', activeRoles: 0, enginePhase: 'download', engineProgress: 0.42 })).toBe('AI：下载 42%');
    expect(formatAiStatusLabel({ mode: 'loading', activeRoles: 0, enginePhase: 'compile', engineProgress: 0.5 })).toBe('AI：编译模型 50%');
    expect(formatAiStatusLabel({ mode: 'error', activeRoles: 0 })).toBe('AI：出错，点此重试');
    expect(formatAiStatusLabel({ mode: 'off', activeRoles: 0 })).toBe('AI：关闭（观察）');
    const toolbar = read('src/ui/Toolbar.tsx');
    expect(toolbar).toContain('formatAiStatusLabel');
    expect(toolbar).toContain("ai.mode === 'error'");
    expect(toolbar).toContain('town.retryEngine()');
  });

  it('only treats compile/inference as frame-heavy; weight downloads stay in the download phase', () => {
    expect(classifyLoadPhase('Loading model from cache[1/1]: 42%', 0.42)).toBe('download');
    expect(classifyLoadPhase('Fetching param shards', 0.2)).toBe('download');
    expect(classifyLoadPhase('Loading model and initializing...', 0.9)).toBe('compile');
    expect(classifyLoadPhase('Finish loading on WebGPU', 1)).toBe('compile');
    expect(classifyLoadPhase('Compiling shaders', 0.8)).toBe('compile');
    expect(classifyLoadPhase('', 0.999)).toBe('compile');
    expect(isAbortLikeError({ name: 'AbortError' })).toBe(true);
    expect(isAbortLikeError(new Error('The operation was aborted'))).toBe(true);
    expect(isAbortLikeError(new Error('network down'))).toBe(false);

    const worker = read('src/agent/agent.worker.ts');
    // The 30fps governor is no longer held across the whole load (download included).
    expect(worker).not.toContain('const holdsGpu');
    expect(worker).not.toContain('const protect = holdsGpu || releasesGpu');
    const switchFn = worker.slice(worker.indexOf('const switchEngineInner ='), worker.indexOf('const agentOf ='));
    expect(switchFn).toContain('setCompileBusy(phase === \'compile\')');
    expect(switchFn).toContain('abortActiveLoad()');
    expect(worker).toContain('activeLoadAbort = new AbortController()');
    expect(worker).toContain('AbortSignal.any');
    expect(switchFn).toContain('beginLoadAbort()');
    expect(switchFn).toContain('endLoadAbort()');
    expect(switchFn).toContain('isAbortLikeError(err)');
    // Inference on a local engine marks GPU busy again.
    expect(worker).toContain('if (active.usesGpu || engineLocal)');
    // Compile phase is reported, and the 30fps reason is shown to the player.
    expect(read('src/agent/engines/transformersEngine.ts')).toContain("'compile'");
    expect(read('src/agent/engines/transformersEngine.ts')).toContain("'download'");
    expect(read('src/agent/engines/webllmEngine.ts')).toContain('classifyLoadPhase(text, progress)');
    expect(read('src/ui/HudOverlay.tsx')).toContain("t('小镇居民在思考，画面暂时降到 30 帧')");
    expect(read('src/ui/HudOverlay.tsx')).toContain('isInferring');
  });

  it('shows cancel/retry controls that abort the background load instead of letting it finish', () => {
    const settings = read('src/ui/settings/AiSettings.tsx');
    expect(settings).toContain("engine.phase === 'download'");
    expect(settings).toContain('engineProgressPercent(engine.progress)');
    expect(settings).toContain("t('取消')");
    expect(settings).toContain('town.retryEngine()');
    expect(settings).toContain("t('模型加载失败：{0}', engine.message)");
    const town = read('src/app/townClient.ts');
    expect(town).toContain('const retryEngine = () => {');
    expect(town).toContain('if (lastEngineConfig) setEngine(lastEngineConfig);');
    const worker = read('src/agent/agent.worker.ts');
    expect(worker).toContain('globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {');
    expect(worker).toContain('if (localLoad) beginLoadAbort();');
  });
});

describe('P1-16 dialogue states, refusal reasons, summon ack and queue feedback', () => {
  const makeAid = (opts: { hosts?: boolean; hosting?: boolean; serve?: boolean; priority?: number | null; busy?: boolean; summon?: boolean } = {}) => {
    const sent: Array<Record<string, unknown>> = [];
    const agents = {
      hosts: vi.fn(() => opts.hosts ?? false),
      serve: vi.fn(() => opts.serve ?? false),
      summon: vi.fn(() => opts.summon ?? true),
    };
    const transport = {
      send: (_link: unknown, payload: Record<string, unknown>) => { sent.push(payload); },
      broadcast: vi.fn(),
      linkOf: vi.fn(() => undefined),
      linkOfActor: vi.fn(() => undefined),
    };
    const aid = createMutualAid({}, {
      peerId: A,
      selfActorId: actorIdFor(A, 'self'),
      transport: () => transport as never,
      agents: () => agents as never,
      chunk: () => '0_0',
      isMuted: () => false,
      isHosting: () => opts.hosting ?? false,
      priorityOf: () => (opts.priority === undefined ? 0 : opts.priority),
      isBusy: () => opts.busy ?? false,
    });
    return { aid, sent, agents };
  };
  const askPayload = (requestId: string, text = '你好') => ({ type: 'proxy_chat_request', targetAgentActorId: 'target', promptText: text, requestId }) as never;

  it('refuses with not_hosted, untrusted, busy or failed reasons', () => {
    const notHosted = makeAid({ hosts: false, hosting: false });
    notHosted.aid.onRequest(askPayload('r1'), { peerId: B } as never);
    expect(notHosted.sent).toContainEqual({ type: 'proxy_decline', requestId: 'r1', reason: 'not_hosted' });

    const untrusted = makeAid({ hosts: true, hosting: true, priority: null });
    untrusted.aid.onRequest(askPayload('r2'), { peerId: B } as never);
    expect(untrusted.sent).toContainEqual({ type: 'proxy_decline', requestId: 'r2', reason: 'untrusted' });
    expect(untrusted.agents.serve).not.toHaveBeenCalled();

    const busy = makeAid({ hosts: true, hosting: true, busy: true });
    busy.aid.onRequest(askPayload('r3'), { peerId: B } as never);
    expect(busy.sent).toContainEqual({ type: 'proxy_decline', requestId: 'r3', reason: 'busy' });

    const failed = makeAid({ hosts: true, hosting: true, serve: false });
    failed.aid.onRequest(askPayload('r4'), { peerId: B } as never);
    expect(failed.sent).toContainEqual({ type: 'proxy_decline', requestId: 'r4', reason: 'failed' });

    const ok = makeAid({ hosts: true, hosting: true, serve: true });
    ok.aid.onRequest(askPayload('r5'), { peerId: B } as never);
    expect(ok.agents.serve).toHaveBeenCalledOnce();
    expect(ok.sent.some((m) => m.type === 'proxy_decline')).toBe(false);
  });

  it('summon carries an ack that clears the asker pending timeout', () => {
    vi.useFakeTimers();
    const onProxyTimeout = vi.fn();
    const sent: Array<Record<string, unknown>> = [];
    const agents = { hosts: () => true, serve: () => true, summon: () => true };
    const transport = {
      send: (_l: unknown, p: Record<string, unknown>) => { sent.push(p); },
      broadcast: vi.fn(), linkOf: () => undefined, linkOfActor: () => undefined,
    };
    const make = (peerId: PeerId) => createMutualAid({}, {
      peerId, selfActorId: actorIdFor(peerId, 'self'), transport: () => transport as never, agents: () => agents as never,
      chunk: () => '0_0', isMuted: () => false, isHosting: () => true, priorityOf: () => 0, onProxyTimeout,
    });
    const host = make(A);
    const caller = make(B);
    caller.expect('req-summon', A);
    host.onRequest(askPayload('req-summon', '/summon'), { peerId: B } as never);
    expect(sent).toContainEqual({ type: 'proxy_ack', requestId: 'req-summon' });
    expect(sent.some((m) => m.type === 'proxy_decline')).toBe(false);
    // The acked request is no longer pending, so the 60s timeout never fires.
    expect(caller.onAck(A, 'req-summon')).toBe(true);
    vi.advanceTimersByTime(120_000);
    expect(onProxyTimeout).not.toHaveBeenCalled();
    expect(caller.onAck(A, 'req-summon')).toBe(false);
    // Untrusted callers cannot summon.
    const rejected = makeAid({ hosts: true, hosting: true, priority: null });
    rejected.aid.onRequest(askPayload('req-summon-2', '/summon'), { peerId: B } as never);
    expect(rejected.sent).toContainEqual({ type: 'proxy_decline', requestId: 'req-summon-2', reason: 'untrusted' });
    expect(rejected.agents.summon).not.toHaveBeenCalled();
  });

  it('validates new refusal reasons and proxy_ack on the wire', () => {
    for (const reason of ['failed', 'busy', 'not_hosted', 'untrusted']) {
      expect(isLinkPayload({ type: 'proxy_decline', requestId: 'r1', reason }, A)).toBe(true);
    }
    expect(isLinkPayload({ type: 'proxy_decline', requestId: 'r1', reason: 'nope' }, A)).toBe(false);
    expect(isLinkPayload({ type: 'proxy_ack', requestId: 'r1' }, A)).toBe(true);
    expect(isLinkPayload({ type: 'proxy_ack', requestId: '' }, A)).toBe(false);
  });

  it('maps each refusal reason to its own readable copy and shows ack / distance hints', () => {
    const town = read('src/app/townClient.ts');
    expect(town).toContain("case 'proxy_ack':");
    expect(town).toContain("t('对方答应了，正在过来')");
    expect(town).toContain("t('对方正忙，前面还有人在等，请稍后再问')");
    expect(town).toContain("t('对方现在没有可用的居民模型来回答')");
    expect(town).toContain("t('对方现在只替自己信任的人推理')");
    expect(town).toContain("t('对方的模型没能答出来，换个问法再试')");
    expect(town).toContain("t('对方婉拒了这次提问')");
    expect(town).toContain("payload.reason === 'not_hosted'");
    expect(town).toContain('isBusy: (targetActorId) => agents.isBusy(targetActorId)');
    expect(town).toContain("showToast(t('你走远了，对话结束'))");
    expect(town).toContain('MAX_CONVERSATION_DISTANCE_M');
    const controller = read('src/agent/agentController.ts');
    expect(controller).toContain('const PROXY_THINK_MS = 60_000;');
    expect(controller).toContain('puppet.thinkUntil = Date.now() + PROXY_THINK_MS;');
    expect(controller).toContain('isBusy: (actorId: string): boolean =>');
    expect(controller).toContain("showToast(t('居民正忙，前面还有 {0} 位，请稍等'");
    expect(controller).toContain("bye.reason === 'out_of_range' && bye.partnerId === self.id");
    const worker = read('src/agent/agent.worker.ts');
    expect(worker).toContain('ahead: agent.pendingHumans.length');
    expect(worker).toContain('ahead: agent.pendingHumans.length + 1');
  });
});

describe('P1-20 longer dialogue memory without double-counting the current sentence', () => {
  it('raises the dialogue window into the 8–12 range and trims it last', () => {
    expect(PROMPT_BUDGET_LIMITS.dialogue.max).toBeGreaterThanOrEqual(8);
    expect(PROMPT_BUDGET_LIMITS.dialogue.max).toBeLessThanOrEqual(12);
    expect(PROMPT_BUDGET_LIMITS.dialogue.max).toBe(10);
    const longText = '很长的一句话。'.repeat(30);
    const layout = {
      system: [{ key: 'fixed' as const, items: ['PERSONA', 'RULE', 'SCHEMA'] }],
      user: [
        { key: 'knowledge' as const, heading: 'K:', items: Array.from({ length: 2 }, (_, i) => `K${i} ${longText}`) },
        { key: 'memories' as const, heading: 'M:', items: Array.from({ length: 4 }, (_, i) => `M${i} ${longText}`) },
        { key: 'objects' as const, heading: 'O:', items: Array.from({ length: 14 }, (_, i) => `O${i} ${longText}`) },
        { key: 'dialogue' as const, heading: 'D:', items: Array.from({ length: 10 }, (_, i) => `D${i} ${longText}`) },
      ],
    };
    const result = fitPromptBudgetLayout(layout, { maxTokens: 1200 });
    expect(result.trimmed).toBe(true);
    expect(estimateMessagesTokens(result.messages)).toBeLessThanOrEqual(1200);
    // Dialogue is only reduced after knowledge, memories and objects reached their minimums.
    if (result.limits.dialogue < PROMPT_BUDGET_LIMITS.dialogue.max) {
      // Other groups were already at (or, in the emergency pass, below) their minimums when dialogue began to shrink.
      expect(result.limits.knowledge).toBeLessThanOrEqual(PROMPT_BUDGET_LIMITS.knowledge.min);
      expect(result.limits.memories).toBeLessThanOrEqual(PROMPT_BUDGET_LIMITS.memories.min);
      expect(result.limits.objects).toBeLessThanOrEqual(PROMPT_BUDGET_LIMITS.objects.min);
    }
    expect(result.limits.dialogue).toBeGreaterThanOrEqual(PROMPT_BUDGET_LIMITS.dialogue.min);
    // With plenty of budget all 10 turns survive (generic builder form).
    const full = fitMessagesToBudget((limits) => [{ role: 'user', content: layout.user[3]!.items.slice(0, limits.dialogue).join('\n') }], { maxTokens: 10_000 });
    expect(full.limits.dialogue).toBe(10);
  });

  it('drops only the trailing copy of the current cue from dialogue history', () => {
    const history = [
      { role: 'other' as const, name: '阿白', text: '你好' },
      { role: 'self' as const, name: '阿灯', text: '你好呀' },
      { role: 'other' as const, name: '阿白', text: '你今天去哪？' },
    ];
    expect(dialogueHistoryWithoutCurrent(history, '你今天去哪？')).toEqual(history.slice(0, 2));
    // Earlier identical lines are kept; only one copy (the current cue) is removed.
    expect(dialogueHistoryWithoutCurrent([...history, { role: 'other', name: '阿白', text: '你今天去哪？' }], '你今天去哪？')).toEqual(history);
    expect(dialogueHistoryWithoutCurrent(history, '别的话')).toEqual(history);
    expect(dialogueHistoryWithoutCurrent(history, undefined)).toEqual(history);
    expect(dialogueHistoryWithoutCurrent(undefined, 'x')).toBeUndefined();
    const worker = read('src/agent/agent.worker.ts');
    expect(worker).toContain('const MAX_DIALOGUE_HISTORY = 12;');
    expect(worker).toContain('dialogueHistoryWithoutCurrent(');
    expect(worker).toContain("speech.kind === 'reply' ? speech.prompt : undefined");
  });
});

describe('P1-17 touch joystick reset, touch combat and P1-23 chronicle localization', () => {
  it('resets the joystick as soon as chat/build opens and adds 3D/1P touch actions', () => {
    const mobile = read('src/ui/MobileControls.tsx');
    expect(mobile).toContain("if (isChatOpen || isBuilding || !visible) resetStick();");
    expect(mobile).toContain('executeDirectHaul(town)');
    expect(mobile).toContain('executeDropHeld(town)');
    expect(mobile).toContain("t('搬')");
    expect(mobile).toContain("t('丢')");
    expect(mobile).toContain("cameraMode === '3d' || cameraMode === '1p'");
    const pointer = read('src/world/controls/freePointer.ts');
    expect(pointer).toContain('export const TOUCH_LONG_PRESS_MS = 450;');
    expect(pointer).toContain('executeMcLmb(town)');
    expect(pointer).toContain('executeMcRmb(town, () => {}, null)');
    expect(pointer).toContain("e.pointerType === 'touch'");
  });

  it('closes the chronicle drawer with Esc and localizes categories/summaries at display time', () => {
    const drawer = read('src/ui/ChronicleDrawer.tsx');
    expect(drawer).toContain("e.key !== 'Escape'");
    expect(drawer).toContain("patchTown({ isChronicleOpen: false })");
    expect(drawer).toContain('window.addEventListener(\'keydown\', onKey)');
    expect(drawer).toContain('localizeChronicleEntries');
    expect(drawer).not.toContain('<span className="mini-pill">{e.category}</span>');
    expect(drawer).toContain('CATS.find((c) => c.id === e.category)?.label()');
    expect(drawer).toContain("keyLabel('cancel')");

    const entries = buildChronicleEntries({
      artifacts: [{
        artifactId: 'bench_1', name: '木长椅', parentKind: 'chunk_ground', parentId: '0_0', pos: { x: 0, y: 0, z: 0 },
        creatorPeerId: A, holderPeerId: A, stateText: '修好了', accessRule: 'public', portable: false,
        createdAt: 100, lastMutatedAt: 200, lastWitnessedAt: 0, recentWitnesses: [], historyTail: [], lastActorName: '阿灯',
      } as never],
      props: [{
        id: 'prop_1', prefabId: 'bench', pos: { x: 0, y: 0, z: 0 }, rot: 0, creatorPeerId: A, createdAt: 300, label: '老地方',
      } as never],
      worldLog: [{ id: 'l1', text: '有人在广场弹琴', authorPeerId: A, createdAt: 400 } as never],
      incidents: [{ id: 'i1', kind: 'strike', detail: '击中阿白', perpetratorPeerId: A, ts: 500, eventSignature: 'sig', chunk: '0_0', pos: { x: 0, y: 0, z: 0 } } as never],
      ballots: [{
        poll: { pollId: 'p1', question: '今晚吃什么', options: ['面包', '汤'], creatorMasterId: A, createdAt: 600, commitDeadline: 700, revealDeadline: 800 },
        tally: { pollId: 'p1', phase: 'tallied', sealedCount: 3, revealedCount: 2, counts: [2, 0], winners: [0] } as never,
      }],
      checkpoints: [{ chunkKey: '0_0', epoch: 2, merkleRoot: 'abcdef1234567890', itemCount: 9, timestamp: 900, signatures: { [A]: 'sig' } } as never],
      relics: [{ id: 'r1', title: '雨夜小调', kind: 'midi', authorId: A, authorName: '阿灯', createdAt: 1000 } as never],
      rediscoveredRelics: [{ id: 'rr1', cid: '1234567890abcdef', title: '旧报纸', ts: 1100 } as never],
    });
    const summaries = entries.map((e) => e.summary);
    expect(summaries).toContain('木长椅：修好了');
    expect(summaries).toContain('建造了长椅「老地方」');
    expect(summaries).toContain('有人在广场弹琴');
    expect(summaries).toContain('击打：击中阿白');
    expect(summaries).toContain('公投「今晚吃什么」 → 面包（已揭 2/3 票）');
    expect(summaries).toContain('0_0 第 2 期检查点 · 9 项 · abcdef123456…');
    expect(summaries).toContain('归档了黑胶唱片“雨夜小调”');
    expect(summaries).toContain('重新发现了失落媒体“旧报纸”（#12345678）');
    // No raw internal labels / hardcoded English sentences remain in the visible feed.
    for (const s of summaries) {
      expect(s).not.toMatch(/Placed |Built |creations|checkpoints|Harvested |Archived |Rediscovered |Bountiful/);
    }
    const byKind = (kind: string) => entries.find((e) => e.kind === kind)!;
    expect(byKind('crop_harvest')).toBeUndefined();
    expect(byKind('checkpoint').actorName).toBe('共识');
    expect(byKind('relic_rediscovered').actorName).toBe('档案馆');
    expect(byKind('prop_built').params).toMatchObject({ name: '长椅', label: '老地方' });
    // Structured data survives JSON export for non-UI consumers.
    expect(JSON.parse(JSON.stringify(entries)).find((e: { kind?: string }) => e.kind === 'artifact_changed')).toMatchObject({
      kind: 'artifact_changed', params: { name: '木长椅', state: '修好了' },
    });
    // Localization is idempotent and filtering uses categories, not the summary language.
    expect(localizeChronicleEntry(byKind('artifact_changed')).summary).toBe('木长椅：修好了');
    expect(filterChronicle(entries, 'civic').every((e) => e.category === 'civic')).toBe(true);
    expect(localizeChronicleEntries(entries).length).toBe(entries.length);
    // A missing-kind legacy entry falls back to its stored summary.
    expect(localizeChronicleEntry({ id: 'x', ts: 1, category: 'social', actorMasterId: 'system', actorName: 'Legacy', summary: '旧记录', verified: true }).summary).toBe('旧记录');
    // English rendering happens through the dictionary at display time (same params, different language).
    expect(read('src/i18n/en.ts')).toContain("'建造了{0}「{1}」': 'Built {0} \"{1}\"'");
    expect(read('src/i18n/en.ts')).toContain("'公投「{0}」 → {1}（已揭 {2}/{3} 票）': 'Poll \"{0}\" → {1} ({2}/{3} votes revealed)'");
  });
});
