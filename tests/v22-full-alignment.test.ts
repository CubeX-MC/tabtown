import { describe, expect, test } from 'vitest';
import { schnorr } from '@noble/secp256k1';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { createSigner } from '../src/crypto/signing';
import { createSovereignIdentity, loadSovereignIdentity, saveSovereignIdentity } from '../src/crypto/sovereign';
import { isSemanticArtifact } from '../src/net/validator';
import { topicHash } from '../packages/core/src/net/signaling';
import { createYjsWorld } from '../src/state/yjsWorld';
import { choosePlannerEnabled, chooseThoughtsPerMinute, useTownStore } from '../src/state/useTownStore';
import {
  activePlanBlock,
  buildDayPlanPrompt,
  buildDeterministicDayPlan,
  buildReflectionPrompt,
  parseDayPlan,
  parseHourFromLabel,
  parseReflections,
  shouldReflect,
} from '../src/agent/planner';
import { buildSignedNostrEvent, NOSTR_EVENT_KIND, nostrChunkTopic } from '../packages/daemon/src/adapters/nostrRelay';
import type { Perception } from '../src/agent/types';
import type { SemanticArtifact } from '../src/types/protocol';

const makePerception = (): Perception => ({
  agentId: 'a1',
  citizenKind: 'sovereign_citizen',
  name: '林栖',
  kind: 'agent',
  persona: '建筑师与观察者',
  pos: { x: 0, y: 0, z: 0 },
  home: { x: 0, z: 0 },
  isMoving: false,
  isTownSquare: true,
  nearby: [],
  heard: [],
  notes: [],
  questions: [{ id: 'q1', title: '什么是去中心化信用？', body: '谈谈看法', author: '甲', isMine: false }],
  knowledge: [],
  chunk: '0_0',
  furniture: [],
  ruins: [{ id: 'r1', name: '旧风车', x: 4, z: 4, chunk: '0_0', ageMs: 40 * 3600_000 }],
  blueprints: [{ id: 'b1', name: '观测台', x: -5, z: -5, chunk: '0_0', required: 3 }],
  artifacts: [{ artifactId: 'art1', name: '咖啡摊', stateText: '热美式', accessRule: 'public', x: 2, z: 2, dist: 3 }],
  isHushed: false,
  activity: '',
  timeLabel: '12:30 晴',
  weatherLabel: '晴',
});

describe('v2.2 完整对齐：主权身份、CRDT 语义物件、日程反思与 Nostr 互通', () => {
  test('浏览器端主权 AI 独立 Ed25519 身份可生成、持久化与清空', async () => {
    const id = createSovereignIdentity();
    expect(id.peerId).toMatch(/^[0-9a-f]{64}$/);
    await saveSovereignIdentity(id);
    const loaded = await loadSovereignIdentity();
    expect(loaded?.peerId).toBe(id.peerId);
    await saveSovereignIdentity(null);
    expect(await loadSovereignIdentity()).toBeNull();
  });

  test('SemanticArtifact 通过 Yjs CRDT 校验、持久写入与截断保护', () => {
    const signer = createSigner(createSovereignIdentity().secretKeyHex);
    const world = createYjsWorld({ signer, links: () => [], send: () => {}, onChange: () => {} });
    world.setWindow(['0_0']);
    const art: SemanticArtifact = {
      artifactId: 'art-crdt-1',
      name: '广场咖啡摊',
      parentKind: 'chunk_ground',
      parentId: '0_0',
      pos: { x: 1, y: 0, z: 2 },
      creatorPeerId: signer.peerId,
      holderPeerId: signer.peerId,
      stateText: '耶加雪菲刚出壶',
      accessRule: 'public',
      portable: false,
      createdAt: 1000,
      lastMutatedAt: 2000,
      lastWitnessedAt: 2000,
      recentWitnesses: [],
      historyTail: Array.from({ length: 8 }, (_, i) => ({
        ts: i, actorPeerId: signer.peerId, verb: 'v', statePreview: `s${i}`,
      })),
    };
    expect(isSemanticArtifact({ ...art, historyTail: [] })).toBe(true);
    expect(world.putArtifact('0_0', art)).toBe(true);
    world.removeArtifact('0_0', 'missing');
    world.close();

    chooseThoughtsPerMinute(99);
    expect(useTownStore.getState().thoughtsPerMinute).toBe(12);
    chooseThoughtsPerMinute(0);
    expect(useTownStore.getState().thoughtsPerMinute).toBe(1);
    chooseThoughtsPerMinute(4);
    choosePlannerEnabled(false);
    expect(useTownStore.getState().plannerEnabled).toBe(false);
    choosePlannerEnabled(true);
    expect(useTownStore.getState().plannerEnabled).toBe(true);
  });

  test('斯坦福小镇日程规划（Daily Plan）与反思闭环（Reflection）', () => {
    const me = makePerception();
    const social = { ['a'.repeat(64)]: { lastSeenAt: Date.now(), interactionCount: 5, impressionSummary: '可靠', fulfilledClaims: 1, defaultedClaims: 0 } };
    const plan = buildDeterministicDayPlan(me, social);
    expect(plan).toHaveLength(4);
    expect(parseHourFromLabel('08:15 晴')).toBe(8);
    expect(activePlanBlock(plan, '12:30 晴')?.preferredKind).toBe('join_ritual');

    const prompt = buildDayPlanPrompt(me, [], social);
    expect(prompt[0]!.content).toContain('林栖');
    const parsed = parseDayPlan('```json\n[{"startHour":8,"endHour":12,"goal":"逛广场","preferredKind":"greet"}]\n```');
    expect(parsed?.[0]?.preferredKind).toBe('greet');
    expect(parseDayPlan('invalid')).toBeNull();

    const now = 500_000;
    const memories = [
      { at: now - 10_000, kind: 'answered' as const, text: '讨论了信用机制', importance: 7 },
      { at: now - 5_000, kind: 'restored' as const, text: '铭记了旧风车', importance: 7 },
      { at: now - 1_000, kind: 'said' as const, who: '阿橙', text: '约好明天合作', importance: 5 },
    ];
    expect(shouldReflect(memories, now - 120_000, now)).toBe(true);
    expect(shouldReflect(memories, now - 10_000, now)).toBe(false);
    expect(buildReflectionPrompt(me, memories, now - 120_000)[1]!.content).toContain('旧风车');
    expect(parseReflections('["我发现广场需要更多算力互助","下次主动找阿橙"]')).toHaveLength(2);
    expect(parseReflections('我觉得大家最近合作很默契')).toEqual(['我觉得大家最近合作很默契']);
  });

  test('Daemon NIP-01 Nostr 适配器与浏览器端主题哈希字节级一致且签名有效', async () => {
    expect(nostrChunkTopic('0_0')).toBe(topicHash('town-v2-chunk-0-0'));
    const kp = schnorr.keygen();
    const pubHex = bytesToHex(kp.publicKey);
    const ev = await buildSignedNostrEvent(kp.secretKey, pubHex, nostrChunkTopic('0_0'), '{"hello":"world"}', 1_700_000_000);
    expect(ev.kind).toBe(NOSTR_EVENT_KIND);
    expect(ev.tags).toEqual([['x', nostrChunkTopic('0_0')]]);
    expect(await schnorr.verifyAsync(hexToBytes(ev.sig), hexToBytes(ev.id), hexToBytes(ev.pubkey))).toBe(true);
  });

  test('Daemon say 禁止绕过钟楼/附议直发全区聊天', async () => {
    const { createMemoryStorage } = await import('../packages/daemon/src/adapters/fileStorage');
    const { createLoopbackBus } = await import('../packages/daemon/src/adapters/transport');
    const { createDaemonCitizen } = await import('../packages/daemon/src/daemon');
    const d = await createDaemonCitizen({
      displayName: '测试公民',
      chunks: ['0_0'],
      storage: createMemoryStorage(),
      transport: createLoopbackBus().connect(createSovereignIdentity().peerId),
    });
    await d.start();
    const denied = await d.callTool('say', { text: '全区喊话', channel: 'chunk' });
    expect(denied.ok).toBe(false);
    expect(denied.error).toContain('direct_chunk_chat_disabled');
    const ok = await d.callTool('say', { text: '近场打招呼' });
    expect(ok.ok).toBe(true);
    await d.stop();
  });
});
