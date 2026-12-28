import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { advance, type Walker } from '../src/app/navigate';
import { createQuizPool } from '../src/app/quizPool';
import { createRecital, loudnessAt, setMelodyMuted } from '../src/app/recital';
import { mixBank, startTuringRound, TURING_ROUND_SIZE } from '../src/app/turingGame';
import { classifyCandidates, diagnose, probeReach } from '../src/net/reach';
import { actorIdFor, isLinkPayload } from '../src/net/validator';
import { createActor } from '../src/state/actors';
import { useTownStore } from '../src/state/useTownStore';
import { LANDMARKS, layoutOf, PLOT_SIZE } from '../src/world/layout';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const actorAt = (x: number, z: number) => createActor({ id: 'me', ownerPeerId: A, kind: 'human', name: '甲', avatarSeed: 1, pos: { x, y: 0, z } }, true);

describe('直连自检', () => {
  test('按候选类型归类，并说清问题在哪一边', () => {
    expect(classifyCandidates([])).toBe('hidden');
    expect(classifyCandidates(['host', null])).toBe('local');
    expect(classifyCandidates(['host', 'srflx'])).toBe('open');
    expect(diagnose('hidden', false, 0)).toBe('hidden');
    expect(diagnose('hidden', true, 1)).toBe('none');
    expect(diagnose('open', false, 0)).toBe('none');
    expect(diagnose('open', true, 0)).toBe('peer');
    expect(diagnose('unknown', true, 0)).toBe('peer');
    expect(diagnose('local', true, 0)).toBe('local');
  });

  const fakePeer = (types: string[], isComplete = true, fails = false) => {
    const close = vi.fn();
    vi.stubGlobal('RTCPeerConnection', class {
      onicecandidate: ((e: { candidate: unknown }) => void) | null = null;
      close = close;
      createDataChannel() { return {}; }
      async createOffer() { if (fails) throw new Error('blocked'); return {}; }
      async setLocalDescription() {
        types.forEach((type) => this.onicecandidate?.({ candidate: { type, candidate: 'x' } }));
        if (isComplete) this.onicecandidate?.({ candidate: null });
      }
    });
    return close;
  };
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks(); });
  test('没有候选即防泄露；超时且一无所获时不下结论；用完即关', async () => {
    const close = fakePeer([]);
    expect(await probeReach([])).toBe('hidden');
    expect(close).toHaveBeenCalledOnce();
    fakePeer(['host']); expect(await probeReach([])).toBe('local');
    fakePeer(['host', 'srflx'], false); expect(await probeReach([])).toBe('open');
    fakePeer([], false);
    const slow = probeReach([]); await vi.advanceTimersByTimeAsync(7_000); expect(await slow).toBe('unknown');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    fakePeer([], true, true); expect(await probeReach([])).toBe('unknown');
    vi.stubGlobal('RTCPeerConnection', undefined); expect(await probeReach([])).toBe('hidden');
  });
});

describe('音符盒奏响', () => {
  const setup = () => {
    vi.useFakeTimers(); setMelodyMuted(false);
    const self = actorAt(LANDMARKS.noteBox.x, LANDMARKS.noteBox.z + 2);
    const others = new Map([['near', { name: '乙', pos: { x: LANDMARKS.noteBox.x, y: 0, z: LANDMARKS.noteBox.z } }], ['far', { name: '丙', pos: { x: 90, y: 0, z: 90 } }]]);
    const broadcast = vi.fn();
    return { self, broadcast, recital: createRecital({ self, chunk: () => '0_0', broadcast, positionOf: (id) => others.get(id) }) };
  };
  afterEach(() => vi.useRealTimers());
  test('站在旁边才能奏响，响着的时候要等', () => {
    const { self, broadcast, recital } = setup();
    expect(recital.perform([-1])).toMatch('没有音');
    self.pos.x = 90; expect(recital.perform([0, 1])).toMatch('走到音符盒');
    self.pos.x = LANDMARKS.noteBox.x; expect(recital.perform([0, 1])).toBeNull();
    expect(broadcast).toHaveBeenCalledWith({ type: 'melody_play', actorId: 'me', code: 'TT1-01' });
    expect(recital.perform([0, 1])).toMatch('秒后再来');
    vi.advanceTimersByTime(20_000); expect(recital.perform([0, 1])).toBeNull(); recital.close();
  });
  test('只响应真的站在音符盒旁的人，尊重静音与距离', () => {
    const { self, recital } = setup();
    const play = (actorId: string, code = 'TT1-01') => recital.onRemote({ type: 'melody_play', actorId, code });
    expect(play('far')).toBe(false); expect(play('nobody')).toBe(false); expect(play('near', 'TT1-8')).toBe(false);
    vi.stubGlobal('localStorage', { getItem: () => '1', setItem: () => {} }); expect(play('near')).toBe(false); vi.unstubAllGlobals();
    self.pos.z += 100; expect(play('near')).toBe(false); self.pos.z -= 100;
    expect(play('near')).toBe(true); expect(useTownStore.getState().toast).toMatch('乙');
    expect(play('near')).toBe(false); // 一段没响完，不会叠加
    expect(loudnessAt(0)).toBe(1); expect(loudnessAt(999)).toBe(0);
  });
  test('消息校验：分享码格式与发送者', () => {
    const id = actorIdFor(A, 'self');
    expect(isLinkPayload({ type: 'melody_play', actorId: id, code: 'TT1-0128' }, A)).toBe(true);
    expect(isLinkPayload({ type: 'melody_play', actorId: id, code: 'TT1-9' }, A)).toBe(false);
    expect(isLinkPayload({ type: 'melody_play', actorId: id, code: 'TT1-0' }, B)).toBe(false);
    const chat = { type: 'chat', actorId: id, channel: 'chunk', text: '好', pos: { x: 0, y: 0, z: 0 } };
    expect(isLinkPayload({ ...chat, isQuizzable: true }, A)).toBe(true);
    expect(isLinkPayload({ ...chat, isQuizzable: 'yes' }, A)).toBe(false);
  });
});

describe('图灵摊位真题', () => {
  const line = (id: string, text: string, kind: 'human' | 'agent' = 'human', peerId = B) => ({ id, peerId, kind, text, names: ['乙老板', '甲'] });
  test('抹去名字、去重、忽略过短的话；拉黑后不再出题', () => {
    const pool = createQuizPool();
    expect(pool.offer(line('1', '乙老板昨天把长椅搬走了'))).toBe(true);
    expect(pool.offer(line('2', '乙老板昨天把长椅搬走了'))).toBe(false);
    expect(pool.offer(line('3', '好的'))).toBe(false);
    expect(pool.offer(line('4', '今天的广场很安静呢', 'agent', A))).toBe(true);
    const cards = pool.cards(() => false);
    expect(cards.map((c) => [c.clue, c.truth])).toEqual([['某人昨天把长椅搬走了', 'human'], ['今天的广场很安静呢', 'ai']]);
    expect(cards[0]!.source).toMatch('自报');
    expect(pool.cards((id) => id === B)).toHaveLength(1);
  });
  test('每局至多三道真题，其余由预置题补满', () => {
    const pool = createQuizPool();
    for (let i = 0; i < 8; i += 1) pool.offer(line(String(i), `第${i}句足够长的真心话`));
    const bank = mixBank(Math.random, pool.cards(() => false));
    expect(bank).toHaveLength(TURING_ROUND_SIZE);
    expect(bank.filter((c) => c.id.startsWith('live-'))).toHaveLength(3);
    expect(new Set(startTuringRound(Math.random, bank).deck).size).toBe(TURING_ROUND_SIZE);
    expect(mixBank(Math.random, [])).toHaveLength(TURING_ROUND_SIZE);
  });
});

describe('绕路与地块选址', () => {
  test('点到喷泉对面会绕过去，而不是停在池边', () => {
    const walker: Walker = { actor: actorAt(0, 8), route: [] };
    const target = { x: 0, z: -8 };
    let steps = 0;
    while (advance(walker, target, 4, 1 / 30) && steps < 1_000) steps += 1;
    expect(Math.hypot(walker.actor.pos.x - target.x, walker.actor.pos.z - target.z)).toBeLessThan(0.5);
  });
  test('每片街区的地块里没有房屋、树木或道路', () => {
    for (const key of ['0_0', '1_0', '-1_0', '0_1', '3_-4', '-7_9', '5_5'] as const) {
      const { items, plot } = layoutOf(key);
      const inside = items.filter((i) => i.x > plot.x && i.x < plot.x + PLOT_SIZE && i.z > plot.z && i.z < plot.z + PLOT_SIZE);
      expect(inside, key).toEqual([]);
      expect(Math.min(Math.abs(plot.x), Math.abs(plot.x + PLOT_SIZE))).toBeGreaterThan(5);
    }
  });
});
