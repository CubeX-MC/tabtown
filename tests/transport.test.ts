import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { TransportHandlers } from '../src/net/transport';
import type { LinkPayload } from '../src/types/protocol';
import { actorIdFor } from '../src/net/validator';
import { newSigner } from './helpers';

/** 假的 Trystero 房间：直接驱动加入、离开与消息回调 */
const h = vi.hoisted(() => ({ strategy: null as any, join: null as any, leave: null as any, error: null as any, message: null as any, config: null as any, sent: [] as any[], connection: null as any }));
vi.mock('@trystero-p2p/core', () => ({
  createTopicStrategy: (def: any) => { h.strategy = def; return (config: any) => { h.config = config; return ({
    makeAction: () => ({ send: async (d: any, o: any) => void h.sent.push({ d, to: o.target }), onMessage: (f: any) => { h.message = f; } }),
    getSelf: async () => ({ peerId: 'me' }), getPeers: () => ({ t1: { connection: h.connection } }),
    onPeerJoin: (f: any) => { h.join = f; }, onPeerLeave: (f: any) => { h.leave = f; }, onError: (f: any) => { h.error = f; }, leave: async () => {},
  }); }; },
}));
const relay = { url: 'wss://r', kind: 'nostr', alive: true, subs: new Map<string, any>(), pub: [] as [string, string][], isAlive() { return relay.alive; }, subscribe: (t: string, f: any) => { relay.subs.set(t, f); return () => void relay.subs.delete(t); }, publish: (t: string, c: string) => void relay.pub.push([t, c]), close: vi.fn() };
vi.mock('../src/net/relays', async (orig) => ({ ...(await orig<object>()), createRelayPool: () => [relay] }));
const { createTransport } = await import('../src/net/transport');

const flush = () => vi.advanceTimersByTimeAsync(0);
const setup = async () => {
  const fast = { readyState: 'open', bufferedAmount: 0, send: vi.fn(), close: vi.fn(), onmessage: null as any };
  h.connection = { close: vi.fn(), createDataChannel: vi.fn(() => fast) }; h.sent = [];
  const handlers = { onLinkUp: vi.fn(), onLinkDown: vi.fn(), onInterest: vi.fn(), onTransform: vi.fn(), onEvent: vi.fn(), onPulse: vi.fn(), onProtocolMismatch: vi.fn() } satisfies TransportHandlers;
  const me = newSigner(); const peer = newSigner();
  const t = createTransport({ nostr: [], torrent: [], mqtt: [], stun: ['stun:a'], turn: [], turnEndpoint: '' }, me, handlers);
  const receive = (raw: unknown) => h.message(raw, { peerId: 't1' });
  const from = (p: LinkPayload) => receive(peer.sign(p));
  h.join({ peerId: 't1' }); await flush();
  const hello = () => from({ type: 'hello', from: 't1', to: 'me', chunk: '0_0', interest: ['0_0'], protocolVersion: 2 });
  const packet = { type: 'transform', actorId: actorIdFor(peer.peerId, 'self'), ownerPeerId: peer.peerId, kind: 'human', displayName: '乙', avatarSeed: 1, pos: { x: 0, y: 0, z: 0 }, rotY: 0, anim: 'idle', ts: 1 } as const;
  return { t, handlers, peer, receive, from, hello, fast, packet };
};
beforeEach(() => { vi.useFakeTimers(); relay.alive = true; relay.pub = []; vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => vi.useRealTimers());

describe('传输层', () => {
  test('快速通道为无序不重传，hello 后才算连通', async () => {
    const x = await setup();
    expect((h.sent.at(-1) as { d: { payload: { protocolVersion?: number } } }).d.payload.protocolVersion).toBe(2);
    expect(h.connection.createDataChannel).toHaveBeenCalledWith('fast', expect.objectContaining({ ordered: false, maxRetransmits: 0, negotiated: true }));
    x.fast.onmessage({ data: JSON.stringify(x.packet) }); expect(x.handlers.onTransform).not.toHaveBeenCalled();
    x.hello(); expect(x.t.links()).toHaveLength(1); expect(x.t.linkOf(x.peer.peerId)).toBeDefined(); expect(x.t.stats().directPeers).toBe(1); await x.t.close();
  });
  test('协议版本不一致时拒绝握手、提示回调并关闭连接', async () => {
    const x = await setup();
    h.sent = [];
    x.from({ type: 'hello', from: 't1', to: 'me', chunk: '0_0', interest: ['0_0'], protocolVersion: 1 });
    expect(x.handlers.onProtocolMismatch).toHaveBeenCalledWith(expect.objectContaining({ tid: 't1' }), 1);
    expect(x.t.links()).toHaveLength(0);
    expect(h.connection.close).toHaveBeenCalled();
    expect((h.sent.at(-1) as { d: { payload: { protocolVersion?: number } } }).d.payload.protocolVersion).toBe(2);
    await x.t.close();
  });
  test('签给别条连接的 hello 不能在此重放', async () => {
    const x = await setup(); x.from({ type: 'hello', from: 'other', to: 'me', chunk: '0_0', interest: [], protocolVersion: 2 });
    expect(x.t.links()).toHaveLength(0); expect(x.t.stats().rejected.sender).toBe(1); await x.t.close();
  });
  test('事件、兴趣与瞬态包分发；坏包计入拒绝', async () => {
    const x = await setup(); x.hello();
    x.from({ type: 'actor_leave', actorId: x.packet.actorId }); expect(x.handlers.onEvent).toHaveBeenCalledOnce();
    x.from({ type: 'interest', chunk: '1_0', interest: ['1_0'] }); expect(x.handlers.onInterest).toHaveBeenCalledOnce();
    x.fast.onmessage({ data: JSON.stringify(x.packet) }); expect(x.handlers.onTransform).toHaveBeenCalledOnce();
    for (const data of ['{', 'x'.repeat(2000), new ArrayBuffer(2), '{}']) x.fast.onmessage({ data });
    x.receive('x'); x.receive({ ...x.peer.sign({ type: 'actor_leave', actorId: x.packet.actorId }), seq: 1 });
    expect(x.t.stats().rejected).toMatchObject({ transform: 4, shape: 1, signature: 1 }); await x.t.close();
  });
  test('违规过多断开连接', async () => {
    const x = await setup(); x.hello(); for (let i = 0; i < 50; i += 1) x.receive(null);
    expect(h.connection.close).toHaveBeenCalled(); await x.t.close();
  });
  test('速度违规不计入断线阈值，非速度违规计数会随时间衰减', async () => {
    const x = await setup(); x.hello();
    const link = x.t.links()[0]!;
    for (let i = 0; i < 80; i += 1) x.t.reportViolation(link, 'speed');
    expect(link.violations).toBe(0);
    expect(x.t.stats().rejected.speed).toBe(80);
    expect(h.connection.close).not.toHaveBeenCalled();
    for (let i = 0; i < 49; i += 1) x.t.reportViolation(link, 'shape');
    expect(link.violations).toBe(49);
    // 30 seconds decays 3 points before the next violation lands.
    await vi.advanceTimersByTimeAsync(30_000);
    x.t.reportViolation(link, 'shape');
    expect(link.violations).toBe(47);
    expect(h.connection.close).not.toHaveBeenCalled();
    await x.t.close();
  });
  test('广播、瞬态发送与 hello 补发', async () => {
    const x = await setup(); x.hello(); h.sent = [];
    x.t.broadcast({ type: 'actor_leave', actorId: 'a' }); x.t.broadcast({ type: 'actor_leave', actorId: 'a' }, () => false); x.t.sendRaw({ 坏: 1 }); x.hello();
    expect(h.sent).toHaveLength(3); x.t.sendTransform(x.packet); expect(x.fast.send).toHaveBeenCalledOnce();
    x.fast.bufferedAmount = 1e9; x.t.sendTransform(x.packet); expect(x.fast.send).toHaveBeenCalledOnce(); await x.t.close();
  });
  test('超出 3×3 超过 15 秒后释放连接', async () => {
    const x = await setup(); x.hello(); x.from({ type: 'interest', chunk: '5_5', interest: [] });
    await vi.advanceTimersByTimeAsync(14_000); expect(x.handlers.onLinkDown).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(4_000); expect(x.handlers.onLinkDown).toHaveBeenCalledOnce(); expect(x.fast.close).toHaveBeenCalled(); await x.t.close();
  });
  test('10 秒内未完成 hello 的连接被关闭，期间重发 hello', async () => {
    const x = await setup(); await vi.advanceTimersByTimeAsync(12_000); expect(h.sent.length).toBeGreaterThan(5); expect(h.connection.close).toHaveBeenCalled(); await x.t.close();
  });
  test('发现节点但 10 秒打洞不成时报告网络受限', async () => {
    const x = await setup(); h.leave({ peerId: 't1' });
    h.strategy.subscribeTopic(relay, 'self-topic', () => {}, { peerId: 'me', kind: 'self' });
    relay.subs.get('self-topic')(JSON.stringify({ peerId: 'ghost' })); expect(x.t.stats().trouble).toBe('none');
    await vi.advanceTimersByTimeAsync(10_500); expect(x.t.stats().trouble).toBe('none'); // 只听到过一次，对方多半已经离开
    relay.subs.get('self-topic')(JSON.stringify({ peerId: 'ghost' })); expect(x.t.stats().trouble).toBe('peer');
    await vi.advanceTimersByTimeAsync(50_000); expect(x.t.stats().trouble).toBe('none');
    h.error({ code: 'peer-connect-failed' }); h.error({ code: 'x', message: 'y' }); await x.t.close();
  });
});

describe('同一身份的多台设备', () => {
  const twoDevices = async () => {
    const x = await setup(); const greet = (tid: string, device?: string) => h.message(x.peer.sign({ type: 'hello', from: tid, to: 'me', chunk: '0_0', interest: [], protocolVersion: 2, ...(device && { device }) }), { peerId: tid });
    const join = async (tid: string, device?: string) => { h.join({ peerId: tid }); await flush(); greet(tid, device); };
    greet('t1', 'aaaaaa'); await join('t2', 'bbbbbb'); return { ...x, join };
  };
  test('不同设备并存，同一设备重连则取代旧连接，超过三台时最早的让位', async () => {
    const x = await twoDevices(); const devices = () => x.t.links().map((l) => l.device); expect(devices()).toEqual(['aaaaaa', 'bbbbbb']);
    await x.join('t3', 'aaaaaa'); expect(devices()).toEqual(['bbbbbb', 'aaaaaa']); await x.join('t4', 'cccccc'); await x.join('t5', 'dddddd'); expect(devices()).toEqual(['aaaaaa', 'cccccc', 'dddddd']); await x.t.close();
  });
  test('时钟落后的那台设备不会被当成重放；一台设备不能替另一台发坐标', async () => {
    const x = await twoDevices();
    for (let i = 0; i < 300; i += 1) h.message(x.peer.sign({ type: 'actor_leave', actorId: x.packet.actorId }), { peerId: 't1' });
    const count = x.handlers.onEvent.mock.calls.length; h.message(x.peer.sign({ type: 'actor_leave', actorId: x.packet.actorId }), { peerId: 't2' }); expect(x.handlers.onEvent).toHaveBeenCalledTimes(count + 1); expect(x.t.stats().rejected.replay).toBeUndefined();
    const mine = actorIdFor(x.peer.peerId, 'self', 'aaaaaa'); x.fast.onmessage({ data: JSON.stringify({ ...x.packet, actorId: mine }) }); expect(x.handlers.onTransform).toHaveBeenCalledOnce(); expect(x.t.linkOfActor(mine)?.tid).toBe('t1');
    x.fast.onmessage({ data: JSON.stringify({ ...x.packet, actorId: actorIdFor(x.peer.peerId, 'self', 'bbbbbb') }) }); expect(x.t.stats().rejected.transform).toBe(1); await x.t.close();
  });
  test('TURN 与 STUN 一并交给浏览器；hello 带上本机设备标识', async () => {
    const x = await setup(); const turn = { urls: 'turn:t:443', username: 'u', credential: 'p' };
    const t = createTransport({ nostr: [], torrent: [], mqtt: [], stun: ['stun:a'], turn: [], turnEndpoint: '' }, newSigner(), x.handlers, { device: 'abcdef', turn: [turn] });
    expect(h.config.rtcConfig.iceServers).toEqual([{ urls: 'stun:a' }, turn]); h.sent = []; h.join({ peerId: 't1' }); await flush(); expect(h.sent[0].d.payload.device).toBe('abcdef'); await t.close(); await x.t.close();
  });
});

test('私有频道：开启即订阅并宣告，每天更名，关闭即退订', async () => {
  const x = await setup(); let topic = 'day1'; const off = h.strategy.subscribeTopic(relay, 'root', () => {}, { peerId: 'me', kind: 'root' });
  x.t.setPrivateTopic(() => topic); expect(relay.subs.has('day1')).toBe(true); expect(relay.pub.at(-1)![0]).toBe('day1');
  topic = 'day2'; h.strategy.publishTopic(relay, 'root', {}, { kind: 'announce' }); expect(relay.subs.has('day1')).toBe(false); expect(relay.subs.has('day2')).toBe(true); expect(relay.pub.at(-1)![0]).toBe('day2');
  x.t.setPrivateTopic(null); expect(relay.subs.has('day2')).toBe(false); off(); await x.t.close();
});

test('信令：只在当前区块宣告，窗口内全部监听，跨区立即宣告', async () => {
  const x = await setup(); x.t.setInterest('0_0', ['0_0', '1_0']); const before = relay.subs.size; const got: string[] = [];
  const off = h.strategy.subscribeTopic(relay, 'root', (_t: string, m: string) => got.push(m), { peerId: 'me', kind: 'root' });
  expect(relay.subs.size).toBe(before + 2); x.t.setInterest('1_0', ['1_0']); expect(relay.subs.size).toBe(before + 1); expect(relay.pub).toHaveLength(1);
  [...relay.subs.values()].at(-1)('x'.repeat(40_000)); [...relay.subs.values()].at(-1)('{}'); expect(got).toEqual(['{}']);
  expect(h.strategy.publishTopic(relay, 'root', { a: 1 }, { kind: 'announce' })).toEqual({ nextAnnounceMs: 25_000 }); expect(relay.pub[1]![0]).toBe(relay.pub[0]![0]);
  expect(h.strategy.publishTopic(relay, 'peer', 'm', { kind: 'signal' })).toBeUndefined(); expect(relay.pub.at(-1)).toEqual(['peer', 'm']);
  relay.alive = false; expect(h.strategy.publishTopic(relay, 'root', 'm', { kind: 'announce' })).toEqual({ nextAnnounceMs: 1000 }); relay.alive = true;
  x.t.publishPulse('脉冲'); expect(relay.pub.at(-1)![1]).toBe('脉冲'); expect(h.strategy.init()).toHaveLength(1); off(); await x.t.close(); expect(relay.close).toHaveBeenCalled();
});
