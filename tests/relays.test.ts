import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createNostrRelay } from '../src/net/nostrRelay';
import { createReconnectingSocket, parseJson } from '../src/net/relaySocket';
import { createTrackerRelay } from '../src/net/trackerRelay';
import { FakeSocket, useFakeSockets, wait } from './helpers';

beforeEach(useFakeSockets);
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
const topic = 'ab'.repeat(32);
const last = () => FakeSocket.all.at(-1)!;

describe('自动重连套接字', () => {
  test('断开期间排队，连上后补发，并退避重连', () => {
    vi.useFakeTimers(); const s = createReconnectingSocket('wss://a', () => {}, () => {});
    s.send('1'); last().open(); expect(last().sent).toEqual(['1']);
    last().close(); expect(s.isOpen()).toBe(false); vi.advanceTimersByTime(1100); expect(FakeSocket.all).toHaveLength(2);
    s.close(); vi.advanceTimersByTime(99_999); expect(FakeSocket.all).toHaveLength(2);
  });
  test('地址无法创建时停用而不抛错', () => { vi.spyOn(console, 'warn').mockImplementation(() => {}); expect(createReconnectingSocket('bad', () => {}, () => {}).isOpen()).toBe(false); });
  test('坏 JSON 返回 null', () => expect(parseJson('{')).toBeNull());
});

describe('Nostr', () => {
  test('合并订阅、投递事件、发布签名事件', async () => {
    const r = createNostrRelay('wss://n'); const got: string[] = []; last().open();
    const off = r.subscribe(topic, (c) => got.push(c)); r.subscribe('t2', () => {}); await wait(60);
    const req = last().json().find((m) => m[0] === 'REQ'); expect(req[2]['#x']).toEqual([topic, 't2']);
    last().receive(['EVENT', 's', { id: 'e1', content: '信', tags: [['x', topic]] }]); last().receive(['EVENT', 's', { bad: 1 }]); last().receive('乱码'); expect(got).toEqual(['信']);
    r.publish(topic, '发'); await wait(80); const ev = last().json().find((m) => m[0] === 'EVENT')[1];
    expect(ev).toMatchObject({ content: '发', kind: 25127 }); expect(ev.sig).toHaveLength(128);
    off(); await wait(60); expect(last().json().at(-1)[2]['#x']).toEqual(['t2']); r.close();
  });
  test('重新订阅时中继重放的旧事件不再投递，内容相同的新事件照常投递', () => {
    const r = createNostrRelay('wss://n'); const got: string[] = []; last().open(); r.subscribe(topic, (c) => got.push(c));
    const send = (id: string) => last().receive(['EVENT', 's', { id, content: 'offer', tags: [['x', topic]] }]);
    send('a'); send('a'); expect(got).toHaveLength(1); send('b'); expect(got).toHaveLength(2); r.close();
  });
  test('限流时冷却，被拒绝时停用', () => {
    const r = createNostrRelay('wss://n'); last().open(); expect(r.isAlive()).toBe(true);
    last().receive(['OK', 'id', false, 'rate-limited: slow']); expect(r.isAlive()).toBe(false);
    const q = createNostrRelay('wss://q'); last().open(); last().receive(['CLOSED', 's', 'restricted: no']); expect(q.isAlive()).toBe(false); q.publish(topic, 'x'); expect(last().json().some((m) => m[0] === 'EVENT')).toBe(false);
  });
});

test('Tracker：加入、转发信令、发布到他人主题后离开', () => {
  const r = createTrackerRelay('wss://t'); const got: string[] = []; const off = r.subscribe(topic, (c) => got.push(c)); last().open();
  const hash = topic.slice(0, 20); expect(last().json()[0]).toMatchObject({ info_hash: hash, numwant: 0 });
  last().receive({ info_hash: hash, offer: { sdp: '信令' } }); last().receive({ info_hash: 'zz', offer: { sdp: 'x' } }); last().receive({ interval: 1 }); expect(got).toEqual(['信令']);
  r.publish('cd'.repeat(32), '去'); const sent = last().json(); expect(sent.at(-2).offers[0].offer.sdp).toBe('去'); expect(sent.at(-1).event).toBe('stopped');
  off(); expect(last().json().at(-1).event).toBe('stopped'); expect(r.isAlive()).toBe(true); r.close();
});
