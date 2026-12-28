import { beforeEach, describe, expect, test } from 'vitest';
import { createAoiManager, resolveChunk, windowAround, type AoiChange } from '../src/net/aoiManager';
import { createWorldClock, dayFraction, electArbiter, rankOf, weatherAt } from '../src/net/arbiter';
import { createRelayPool, DEFAULT_RELAYS, isValidRelayUrl, loadRelayConfig, relayHealth, sanitizeRelayConfig, saveRelayConfig } from '../src/net/relays';
import { createTrustNetwork, evaluateConsensus } from '../src/net/trust';
import { chunkAt, chunkDistance, isChunkKey } from '../src/types/world';
import { useFakeSockets } from './helpers';

describe('兴趣区', () => {
  test('窗口为 3×3，世界角落更少', () => { expect(windowAround('0_0')).toHaveLength(9); expect(windowAround('12_12')).toHaveLength(4); });
  test('滞回：越界不足 4 米不切换', () => { expect(resolveChunk('0_0', { x: 35, z: 0 })).toBe('0_0'); expect(resolveChunk('0_0', { x: 37, z: 0 })).toBe('1_0'); });
  test('切换时给出进入与离开的区块', () => {
    const log: AoiChange[] = []; const m = createAoiManager((c) => log.push(c));
    expect(m.current()).toBe('0_0'); m.update({ x: 0, z: 0 }); m.update({ x: 1, z: 0 }); m.update({ x: 70, z: 0 });
    expect(log).toHaveLength(2); expect(log[1]!.entered).toHaveLength(3); expect(log[1]!.left).toEqual(['-1_-1', '-1_0', '-1_1']); expect(m.window()).toHaveLength(9);
  });
  test('区块工具', () => { expect(chunkAt({ x: -33, z: 32 })).toBe('-1_1'); expect(chunkDistance('0_0', '2_-1')).toBe(2); expect(isChunkKey('13_0')).toBe(false); expect(isChunkKey('a')).toBe(false); });
});

describe('仲裁者与时钟', () => {
  test('按哈希排位选出活跃节点，掉线后顺位接管，与列表顺序无关', () => {
    const at = (peerId: string, lastSeen: number, device = '') => ({ peerId, device, lastSeen });
    const [first, second, third] = [at('a', 9000), at('b', 9000), at('c', 9000)].sort((x, y) => (rankOf(x, '0_0', 0) < rankOf(y, '0_0', 0) ? -1 : 1));
    const stale = { ...first!, lastSeen: 1000 };
    expect(electArbiter([third!, stale, second!], '0_0', 5000)).toBe(stale); expect(electArbiter([third!, stale, second!], '0_0', 9000)).toBe(second); expect(electArbiter([], '0_0', 0)).toBeNull();
  });
  test('每小时、每个区块重新洗牌，公钥再小也不会长期当选；两台同身份设备只选出一台', () => {
    const c = ['0'.repeat(64), 'f'.repeat(64), 'a'.repeat(64)].map((peerId) => ({ peerId, device: '', lastSeen: 0 }));
    const winners = Array.from({ length: 60 }, (_, h) => electArbiter(c.map((x) => ({ ...x, lastSeen: h * 3_600_000 })), '0_0', h * 3_600_000)!.peerId);
    expect(new Set(winners).size).toBe(3); expect(winners.filter((w) => w === c[0]!.peerId).length).toBeLessThan(40);
    expect(rankOf(c[0]!, '0_0', 0)).toBe(rankOf(c[0]!, '0_0', 3_599_999)); expect(rankOf(c[0]!, '0_0', 0)).not.toBe(rankOf(c[0]!, '1_0', 0));
    const twins = [{ peerId: 'a', device: 'aaaaaa', lastSeen: 0 }, { peerId: 'a', device: 'bbbbbb', lastSeen: 0 }]; expect(electArbiter(twins, '0_0', 0)).toBe(electArbiter([...twins].reverse(), '0_0', 0));
  });
  test('跟随心跳，接管时不跳变', () => {
    let t = 0; const k = createWorldClock(() => t); k.follow(300, 'rain'); t = 2000;
    expect(k.seconds()).toBe(302); expect(k.weather()).toBe('rain'); k.lead(); expect(k.seconds()).toBe(302); expect(k.weather()).toBe(weatherAt(302));
  });
  test('四种天气都会出现', () => {
    expect(new Set(Array.from({ length: 200 }, (_, i) => weatherAt(i * 37)))).toEqual(new Set(['sunny', 'dusk', 'night', 'rain'])); expect(dayFraction(900)).toBe(0.5);
  });
});

describe('信任网络', () => {
  const none = new Set<string>();
  test('三人场景：两人拉黑触发标记但不隔离', () => {
    const r = evaluateConsensus('c', new Set(['b']), ['b', 'c'], new Set(['c']));
    expect(r).toMatchObject({ votes: 2, eligible: 2, isFlagged: true, isIsolated: false });
    expect(evaluateConsensus('c', new Set(['b']), ['b', 'c'], none).isFlagged).toBe(false);
  });
  test('过半且至少三位他人投票才隔离', () => {
    expect(evaluateConsensus('x', new Set(['a', 'b', 'c']), ['a', 'b', 'c', 'x'], none).isIsolated).toBe(true);
    expect(evaluateConsensus('x', new Set(['a', 'b', 'c']), ['a', 'b', 'c', 'd', 'e', 'x'], none).isIsolated).toBe(false);
  });
  test('不在场或被我拉黑者的票无效', () => {
    expect(evaluateConsensus('x', new Set(['a', 'b', 'z']), ['a', 'b', 'x'], none).votes).toBe(2);
    expect(evaluateConsensus('x', new Set(['a', 'b']), ['a', 'b', 'x'], new Set(['a'])).votes).toBe(1);
  });
  test('用户手动解除优先于共识；撤票生效；可关闭过滤', () => {
    const t = createTrustNetwork(['m']); const on = ['a', 'b', 'c', 'x'];
    expect(t.isHidden('m', on, false)).toBe(true); expect(t.mutedList()).toEqual(['m']);
    ['a', 'b', 'c'].forEach((v) => t.recordSignal(v, 'x', true));
    expect(t.isHidden('x', on, true)).toBe(true); expect(t.isHidden('x', on, false)).toBe(false);
    t.setMuted('x', false); expect(t.isHidden('x', on, true)).toBe(false);
    ['a', 'b', 'c'].forEach((v) => t.recordSignal(v, 'x', false)); expect(t.consensus('x', on).votes).toBe(0);
    t.setMuted('x', true); expect(t.isMuted('x')).toBe(true);
  });
  test('伪造目标数量有上限', () => {
    const t = createTrustNetwork(); for (let i = 0; i < 500; i += 1) t.recordSignal('a', `t${i}`, true);
    t.recordSignal('a', 'late', true); expect(t.consensus('late', ['a']).votes).toBe(0); expect(t.consensus('t1', ['a']).votes).toBe(1);
  });
});

describe('中介配置', () => {
  beforeEach(useFakeSockets);
  test('只接受 wss 或本机 ws', () => {
    expect(['wss://a.b', 'ws://localhost:1', 'ws://127.0.0.1'].every(isValidRelayUrl)).toBe(true);
    expect(['ws://a.b', 'https://a', 'x'].some(isValidRelayUrl)).toBe(false);
  });
  test('默认满足双策略与至少 4 个 STUN', () => { expect(DEFAULT_RELAYS.stun.length).toBeGreaterThanOrEqual(4); expect(DEFAULT_RELAYS.nostr.length).toBeGreaterThan(1); expect(DEFAULT_RELAYS.torrent.length).toBeGreaterThan(1); });
  test('清洗、回落与读写', async () => {
    expect(await loadRelayConfig()).toEqual(DEFAULT_RELAYS); expect(sanitizeRelayConfig(null)).toEqual(DEFAULT_RELAYS);
    const c = await saveRelayConfig({ nostr: ['wss://a.b', 'wss://a.b', 'ws://evil'], torrent: [], mqtt: [], stun: ['stun:x.y:1', 'http://z'], turn: [], turnEndpoint: 'http://evil' });
    expect(c).toEqual({ nostr: ['wss://a.b'], torrent: [], mqtt: [], stun: ['stun:x.y:1'], turn: [], turnEndpoint: '' }); expect(await loadRelayConfig()).toEqual(c);
    const pool = createRelayPool({ ...c, torrent: ['wss://t.t'], mqtt: ['wss://m.m'] }); expect(relayHealth(pool).map((r) => r.kind)).toEqual(['nostr', 'torrent', 'mqtt']);
    expect(sanitizeRelayConfig({ nostr: ['wss://a.b'], torrent: [], stun: [] }).mqtt).toEqual(DEFAULT_RELAYS.mqtt); expect(sanitizeRelayConfig({ nostr: [], torrent: [], mqtt: ['wss://m.m'] }).nostr).toEqual([]); pool.forEach((p) => p.close());
  });
});
