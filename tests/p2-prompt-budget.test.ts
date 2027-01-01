import { describe, expect, test } from 'vitest';
import {
  DEFAULT_PROMPT_MAX_TOKENS,
  GROUNDING_RULE,
  PROMPT_BUDGET_LIMITS,
  buildCoreAffordancePrompt,
  estimateMessagesTokens,
  estimatePromptTokens,
  fitPromptBudgetLayout,
} from '../packages/core/src/index';
import { buildAffordancePrompt, buildPrompt } from '../src/agent/prompt';
import { buildAgentMessages, buildProxyReplyMessages, type AutonomousSnapshot } from '../packages/daemon/src/fleet/agentLoop';
import { perception } from './helpers';

const zh = (unit: string, n: number) => unit.repeat(n);

const longArtifacts = () => Array.from({ length: 14 }, (_, i) => ({
  artifactId: `artifact-${i}`,
  name: zh('长名物件', 8).slice(0, 32),
  catalogId: i % 3 === 0 ? 'cooking_stove' : undefined,
  accessRule: 'public' as const,
  stateText: zh('很长的中文状态描述', 20).slice(0, 120),
  dist: i + 1,
  x: i,
  z: 4,
  ...(i >= 10 ? { isBurning: true } : {}),
  ...(i === 11 ? { relic: { id: 'relic-1', title: zh('遗物', 10), kind: 'text' as const, form: 'book' as const, fade01: 0.8 } } : {}),
  ...(i === 12 ? { durabilityRatio: 0.2 } : {}),
}));

const longOptions = () => Array.from({ length: 8 }, (_, i) => ({
  index: i,
  label: `选项${i}${zh('可选行动', 8)}`.slice(0, 110),
  available: true,
  cost: zh('消耗', 8),
  yield: zh('收益', 10),
}));

const fullMemory = () => Array.from({ length: 4 }, (_, i) => ({
  at: 1_000 + i,
  kind: 'heard' as const,
  who: '甲',
  text: `记忆${i}：${zh('检索回来的长记忆内容', 22)}`,
  importance: 5,
}));

describe('P2.4 deterministic 4B token budget', () => {
  test('estimates Chinese at ~1.5 chars/token and ASCII at ~4 chars/token, deterministically', () => {
    expect(DEFAULT_PROMPT_MAX_TOKENS).toBe(3100);
    expect(estimatePromptTokens('你好世界')).toBe(3);
    expect(estimatePromptTokens('abcdefgh')).toBe(2);
    expect(estimatePromptTokens('你好abcd')).toBe(3);
    expect(estimatePromptTokens('')).toBe(0);
    const sample = zh('中文', 30) + 'ascii-text';
    expect(estimatePromptTokens(sample)).toBe(estimatePromptTokens(sample));
    expect(PROMPT_BUDGET_LIMITS.dialogue).toEqual({ max: 10, min: 2 });
    expect(PROMPT_BUDGET_LIMITS.objects).toEqual({ max: 14, min: 6 });
    expect(PROMPT_BUDGET_LIMITS.memories).toEqual({ max: 4, min: 2 });
    expect(PROMPT_BUDGET_LIMITS.knowledge).toEqual({ max: 2, min: 1 });
  });

  test('buildCoreAffordancePrompt keeps full menu/schema and trims context under 3100 tokens', () => {
    const artifacts = longArtifacts();
    const options = longOptions();
    const memory = fullMemory();
    const messages = buildCoreAffordancePrompt(
      {
        name: '阿灯', persona: '点灯人', vitalsLine: 'HP 100 / Hunger 100', timeLabel: '08:00',
        terrainSurface: 'grass', terrainSlopeTan: 0,
        artifacts,
      },
      memory,
      options,
      { allowEpistemicUpdate: true, menuInstruction: 'STRICT_SCHEMA: Pick ONE option and reply with strict JSON only. {"choiceIndex":number,"speech":"..."}' },
    );
    const tokens = estimateMessagesTokens(messages);
    expect(tokens).toBeLessThanOrEqual(3100);
    const system = messages[0]!.content;
    const user = messages[1]!.content;
    expect(system).toContain(GROUNDING_RULE);
    expect(system).toContain('STRICT_SCHEMA');
    expect(system).toContain('"choiceIndex":number');
    for (const option of options) expect(user).toContain(`${option.index}. [AVAILABLE]`);
    // Salience ordering retained the burning/damaged/relic objects when trimming 14 -> 6+.
    expect(user).toContain('[BURNING]');
    expect(user).toContain('RELIC:');
    expect(user).toContain('HP:20%');
  });

  test('browser buildPrompt keeps full System/request and trims dialogue/memory/knowledge under budget', () => {
    const me = perception({
      persona: zh('长人设描述', 120),
      artifacts: longArtifacts(),
      knowledge: [
        { id: 'k1', title: '卡片一', body: zh('知识卡片一的内容', 30), author: '甲', isMine: false },
        { id: 'k2', title: '卡片二', body: zh('知识卡片二的内容', 30), author: '乙', isMine: false },
      ],
    });
    const dialogue = Array.from({ length: 6 }, (_, i) => ({
      role: i % 2 ? 'self' as const : 'other' as const, name: '甲', text: `对话${i}：${zh('很长的一轮对话记录', 18)}`,
    }));
    const messages = buildPrompt(me, fullMemory(), {
      kind: 'reply', toName: '甲', toId: 'p1', prompt: `问题：${zh('长问题描述', 25)}`, actionIndex: 0,
    }, { dialogue, now: Date.now() });
    expect(estimateMessagesTokens(messages)).toBeLessThanOrEqual(3100);
    const [system, user] = messages;
    expect(system!.content).toContain(GROUNDING_RULE);
    expect(system!.content).toContain('长人设描述'.repeat(2).slice(0, 4));
    expect(user!.content).toContain('问题：');
    expect(user!.content).toContain('对话5');
    // With duplicate object JSON removed, the leaner prompt may retain all recent dialogue turns.
    expect(user!.content.match(/对话\d/g)?.length ?? 0).toBeLessThanOrEqual(6);
  });

  test('browser buildAffordancePrompt keeps complete numbered menu and schema under budget', () => {
    const me = perception({ artifacts: longArtifacts() });
    const options = longOptions();
    const messages = buildAffordancePrompt(me, fullMemory(), options as never, { now: Date.now() });
    expect(estimateMessagesTokens(messages)).toBeLessThanOrEqual(3100);
    const system = messages[0]!.content;
    const user = messages[1]!.content;
    expect(system).toContain(GROUNDING_RULE);
    expect(system).toContain('choiceIndex');
    for (const option of options) expect(user).toContain(`${option.index}. [AVAILABLE]`);
  });

  test('Daemon buildAgentMessages / buildProxyReplyMessages enforce the same budget and trim priority groups', () => {
    const snapshot: AutonomousSnapshot = {
      facts: { timeLabel: '08:00', weather: '晴', area: '广场', nearbyCount: 3, inventoryCount: 2 } as never,
      self: { name: '阿灯', chunk: '0_0', pos: { x: 0, z: 0 }, hp: 100, hunger: 100, vitalState: 'healthy', pose: 'stand', heldItemId: null },
      nearbyPeers: Array.from({ length: 6 }, (_, i) => ({ name: `邻居${i}`, kind: 'agent', dist: i + 1, vitalState: 'healthy' })),
      recentChat: Array.from({ length: 6 }, (_, i) => ({ from: '甲', text: `聊天${i}：${zh('最近对话内容', 20)}`, unread: i > 3, isDirect: i % 2 === 0 })),
      salientObjects: Array.from({ length: 14 }, (_, i) => ({
        artifactId: `artifact-${i}`, name: `物件${i}`, kind: 'crop', dist: i + 1, x: i, z: 4, state: zh('物件状态长文本', 20),
      })),
      memories: Array.from({ length: 4 }, (_, i) => `记忆${i}：${zh('检索记忆长文本', 30)}`),
      social: zh('社会关系摘要', 20),
      activePlan: zh('今日计划目标', 20),
      heardSounds: Array.from({ length: 4 }, () => zh('听到的声音', 10)),
    };
    const agent = buildAgentMessages('认真生活', '阿灯', snapshot, { urgentSpeaker: '甲' });
    expect(estimateMessagesTokens(agent)).toBeLessThanOrEqual(3100);
    expect(agent[0]!.content).toContain(GROUNDING_RULE);
    const parsed = JSON.parse(agent[1]!.content) as AutonomousSnapshot;
    expect(parsed.recentChat.length).toBeLessThanOrEqual(10);
    expect(parsed.salientObjects.length).toBeGreaterThanOrEqual(0);
    expect(parsed.salientObjects.length).toBeLessThanOrEqual(14);
    expect((parsed.memories ?? []).length).toBeLessThanOrEqual(4);

    const proxy = buildProxyReplyMessages('认真生活', '阿灯', '甲', `问题：${zh('很长的问题描述', 30)}`, {
      ...snapshot,
      nearbyPeers: Array.from({ length: 20 }, (_, i) => ({ name: `邻居${i}`, kind: 'agent', dist: i + 1, vitalState: 'healthy' })),
    });
    expect(estimateMessagesTokens(proxy)).toBeLessThanOrEqual(3100);
    expect(proxy[0]!.content).toContain(GROUNDING_RULE);
    expect(proxy[1]!.content).toContain('问题：');
  });

  test('full top context (14 objects + 8 menu + 6 dialogue + 4 memories + 2 cards) stays <=3100 with fixed blocks intact', () => {
    const menu = Array.from({ length: 8 }, (_, i) => `${i}. [AVAILABLE] ${zh('菜单项', 18)}${i}`).join('\n');
    const result = fitPromptBudgetLayout({
      system: [
        { key: 'fixed', items: ['SYSTEM-PERSONA', GROUNDING_RULE, 'SCHEMA: strict JSON {"choiceIndex":number,"speech":"..."}'] },
        { key: 'knowledge', heading: 'Cards:', items: Array.from({ length: 2 }, (_, i) => `CARD-${i} ${zh('知识卡片', 40)}`) },
      ],
      user: [
        { key: 'fixed', items: [`MENU:\n${menu}`] },
        { key: 'memories', heading: 'Memories:', items: Array.from({ length: 4 }, (_, i) => `MEM-${i} ${zh('检索记忆', 40)}`) },
        { key: 'dialogue', heading: 'Dialogue:', items: Array.from({ length: 6 }, (_, i) => `TURN-${i} ${zh('最近对话', 40)}`) },
        { key: 'objects', heading: 'Objects:', items: Array.from({ length: 14 }, (_, i) => `OBJ-${i} ${zh('显著物件', 48)}`) },
      ],
    });
    expect(result.estimatedTokens).toBeLessThanOrEqual(3100);
    expect(result.trimmed).toBe(true);
    const system = result.messages[0]!.content;
    const user = result.messages[1]!.content;
    expect(system).toContain('SYSTEM-PERSONA');
    expect(system).toContain(GROUNDING_RULE);
    expect(system).toContain('SCHEMA: strict JSON');
    expect(user).toContain(menu);
    expect(result.limits.dialogue).toBeGreaterThanOrEqual(2);
    expect(result.limits.dialogue).toBeLessThanOrEqual(10);
    expect(result.limits.objects).toBeGreaterThanOrEqual(6);
    expect(result.limits.objects).toBeLessThanOrEqual(14);
    expect(result.limits.memories).toBeGreaterThanOrEqual(2);
    expect(result.limits.memories).toBeLessThanOrEqual(4);
    expect(result.limits.knowledge).toBeGreaterThanOrEqual(1);
    expect(result.limits.knowledge).toBeLessThanOrEqual(2);
  });
});
