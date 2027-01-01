import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import * as Y from 'yjs';
import { cacheStateOf } from '../src/agent/modelCache';
import { MODELS } from '../src/agent/modelCatalog';
import { checkSource, DEFAULT_SOURCE, loadSource, mirrored, mirroredLib, normalizeSource, saveSource } from '../src/agent/modelSource';
import { createDelegation, loadDelegation } from '../src/app/delegation';
import { createOwnDevices, loadOwnDevices } from '../src/app/ownDevices';
import { isPostcard, loadAlbum, mergeIntoAlbum, missingCards } from '../src/app/postcards';
import { decodeDeviceCode, deviceLink, encodeDeviceCode, takeDeviceCode } from '../src/crypto/deviceCode';
import { sessionDeviceId } from '../src/crypto/device';
import { createIdentity } from '../src/crypto/identity';
import { generateSecretKeyHex } from '../src/crypto/signing';
import { createMqttRelay, createPacketReader, mqttPackets } from '../packages/core/src/net/mqttRelay';
import { isOpposed, opinionOf, priorityFor, type Subscription } from '../src/net/policy';
import { createSelfCipher, selfSyncTopic } from '../src/net/selfSync';
import { createTrustNetwork } from '../src/net/trust';
import { formatTurnLines, isValidEndpoint, parseTurnLines, parseTurnServers, resolveTurn } from '../src/net/turn';
import type { AuthedLink, Transport } from '../src/net/transport';
import { actorIdFor, isActorOn, isLinkPayload, stableActorId } from '../src/net/validator';
import { isAheadOf, writeCold } from '../src/state/coldStore';
import { mergePreferences, sanitizePreferences, seedPreferences, withPreference } from '../src/state/preferences';
import { useTownStore } from '../src/state/useTownStore';
import type { EpisodicPostcard, LinkPayload } from '../src/types/protocol';
import type { YjsWorld } from '../src/state/yjsWorld';
import { createBackpack } from '../src/app/backpack';
import { FakeSocket, makeProp, newSigner, useFakeSockets, wait } from './helpers';

const A = 'a'.repeat(64); const B = 'b'.repeat(64); const C = 'c'.repeat(64);
beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('MQTT 中介', () => {
  beforeEach(useFakeSockets);
  const sock = () => FakeSocket.all.at(-1)! as unknown as { sent: Uint8Array[]; open: () => void; close: () => void; readyState: number; onmessage: (e: { data: unknown }) => void };
  const feed = (...bytes: (Uint8Array | number[])[]) => sock().onmessage({ data: Uint8Array.from(bytes.flatMap((b) => [...b])).buffer });
  test('握手后才订阅与发布，收到的消息按主题投递', () => {
    const r = createMqttRelay('wss://m'); const got: string[] = []; r.subscribe('t1', (c) => got.push(c)); sock().open();
    expect(sock().sent).toHaveLength(1); expect(sock().sent[0]![0]).toBe(0x10); expect(r.isAlive()).toBe(false); r.publish('t1', '丢弃'); expect(sock().sent).toHaveLength(1);
    feed([0x20, 2, 0, 0]); expect(r.isAlive()).toBe(true); expect(sock().sent.at(-1)).toEqual(mqttPackets.subscribe(1, ['tabtown/t1']));
    const off = r.subscribe('t2', () => {}); expect(sock().sent.at(-1)![0]).toBe(0x82); off(); expect(sock().sent.at(-1)![0]).toBe(0xa2);
    r.publish('t9', '你好'); const sent = sock().sent.at(-1)!; expect(createPacketReader().push(sent)[0]).toMatchObject({ type: 3 });
    feed(mqttPackets.publish('tabtown/t1', '你好'), mqttPackets.publish('other/t1', 'x'), [0xd0, 0]); expect(got).toEqual(['你好']);
    const message = mqttPackets.publish('tabtown/t1', '拆开'); feed(message.slice(0, 5)); feed(message.slice(5)); expect(got).toEqual(['你好', '拆开']);
    feed([0x32, 14, 0, 10, ...new TextEncoder().encode('tabtown/t1'), 0, 7]); expect(got.at(-1)).toBe(''); feed([0x30, 1, 0], [0x30, 2, 0, 9]); expect(got).toHaveLength(3);
    sock().onmessage({ data: 'text' }); r.close(); expect(r.isAlive()).toBe(false);
  });
  test('长报文的长度编码可往返', () => {
    const big = 'x'.repeat(20_000); const [p] = createPacketReader().push(mqttPackets.publish('t', big)); expect(p!.body.length).toBe(20_003);
  });
  test('被拒绝、报文过大或长度非法时停用，不再重连', () => {
    vi.useFakeTimers();
    for (const bad of [[0x20, 2, 0, 5], [0x30, 0xff, 0xff, 0xff, 0x7f], [0x30, 0xff, 0xff, 0xff, 0xff, 1]]) {
      const count = FakeSocket.all.length; const r = createMqttRelay('wss://m'); sock().open(); feed(bad); expect(sock().readyState).toBe(3); vi.advanceTimersByTime(120_000); expect(FakeSocket.all).toHaveLength(count + 1); r.close();
    }
  });
  test('断线重连后重新握手，在线时定期心跳', () => {
    vi.useFakeTimers(); const r = createMqttRelay('wss://m'); r.subscribe('t1', () => {}); sock().open(); feed([0x20, 2, 0, 0]); vi.advanceTimersByTime(25_000); expect(sock().sent.at(-1)).toEqual(new Uint8Array([0xc0, 0]));
    sock().close(); expect(r.isAlive()).toBe(false); vi.advanceTimersByTime(1_100); sock().open(); expect(sock().sent).toHaveLength(1); expect(r.isAlive()).toBe(false); feed([0x20, 2, 0, 0]); expect(sock().sent).toHaveLength(2); r.close();
  });
});

describe('TURN', () => {
  const server = { urls: 'turns:t.example:443?transport=tcp', username: 'u', credential: 'p' };
  test('解析、格式化与拒绝无效输入', () => {
    expect(parseTurnLines(`${formatTurnLines([server])}\n\n`)).toEqual([server]); expect(() => parseTurnLines('turn:a')).toThrow('TURN'); expect(() => parseTurnLines('http://a u p')).toThrow();
    expect(parseTurnServers([{ ...server, extra: 1 }, null, {}])).toEqual([server]); expect(parseTurnServers('x')).toEqual([]);
    expect(['https://a.b/turn', 'http://localhost:1'].every(isValidEndpoint)).toBe(true); expect(['http://a.b', 'x', 1].some(isValidEndpoint)).toBe(false);
  });
  test('换取临时凭证；兼容对象与数组格式', async () => {
    const reply = (body: unknown, ok = true) => vi.stubGlobal('fetch', vi.fn(async () => ({ ok, status: 500, json: async () => body })));
    reply({ iceServers: { urls: ['stun:s:1', server.urls], username: 'u', credential: 'p' } }); expect(await resolveTurn({ turn: [], turnEndpoint: 'https://e' })).toEqual([server]);
    reply({ iceServers: [server] }); expect(await resolveTurn({ turn: [server], turnEndpoint: 'https://e' })).toHaveLength(2);
    for (const [body, ok] of [[{}, true], [null, true], [{}, false]] as const) { reply(body, ok); expect(await resolveTurn({ turn: [server], turnEndpoint: 'https://e' })).toEqual([server]); }
    vi.stubGlobal('fetch', async () => { throw new Error('断网'); }); expect(await resolveTurn({ turn: [], turnEndpoint: 'https://e' })).toEqual([]); expect(await resolveTurn({ turn: [], turnEndpoint: '' })).toEqual([]);
  });
});

describe('模型下载源', () => {
  test('只接受干净的 https 地址，并可保存', async () => {
    expect(await loadSource()).toBe(DEFAULT_SOURCE); expect(normalizeSource(' https://m.example/hf/?a=1#b ')).toBe('https://m.example/hf');
    for (const bad of ['x', 'http://a.b', 'https://u:p@a.b']) expect(() => normalizeSource(bad)).toThrow('下载源');
    expect(await saveSource('https://hf-mirror.com/')).toBe('https://hf-mirror.com'); expect(await loadSource()).toBe('https://hf-mirror.com'); await saveSource(DEFAULT_SOURCE);
  });
  test('地址改写：镜像时运算库改走 CDN，官方源保持原样', () => {
    const lib = 'https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/main/x.wasm';
    expect(mirrored(`${DEFAULT_SOURCE}/a/b`, 'https://m')).toBe('https://m/a/b'); expect(mirrored('https://else/a', 'https://m')).toBe('https://else/a');
    expect(mirroredLib(lib, 'https://m')).toContain('cdn.jsdelivr.net'); expect(mirroredLib(lib, DEFAULT_SOURCE)).toBe(lib);
  });
  test('下载前检查：读不到就给出可读的说明', async () => {
    const f = vi.fn(async (..._: unknown[]) => ({ ok: true, json: async () => ({}) })); vi.stubGlobal('fetch', f); await checkSource('https://m', MODELS[0]!); expect(f.mock.calls[0]![0]).toBe(`https://m/${MODELS[0]!.repo}/resolve/main/mlc-chat-config.json`);
    vi.stubGlobal('fetch', async () => ({ ok: false, status: 404 })); await expect(checkSource('https://m.example', MODELS[2]!)).rejects.toThrow('m.example');
  });
  test('缓存只认当前来源', async () => {
    const model = MODELS.find((m) => m.backend === 'transformers')!; const url = `${DEFAULT_SOURCE}/${model.repo}/resolve/main/onnx/m.onnx_data`;
    vi.stubGlobal('caches', { has: async () => true, open: async () => ({ keys: async () => [{ url }] }) }); expect(await cacheStateOf(model, true)).toBe('cached'); expect(await cacheStateOf(model, true, 'https://hf-mirror.com')).toBe('none');
  });
});

describe('多设备身份', () => {
  test('密钥串可往返，损坏即拒绝', () => {
    const me = createIdentity(); const code = encodeDeviceCode(me); expect(code.length).toBeLessThan(120); expect(decodeDeviceCode(` ${code} `)).toMatchObject({ peerId: me.peerId, displayName: me.displayName, avatarSeed: me.avatarSeed });
    const flipped = code.slice(0, 20) + (code[20] === 'A' ? 'B' : 'A') + code.slice(21); for (const bad of ['', 'x', flipped, 'tabtown1.', 'tabtown1.%%', `tabtown1.${'A'.repeat(400)}`]) expect(() => decodeDeviceCode(bad)).toThrow(/密钥串/);
  });
  test('链接只把密钥放在片段里，读取后立刻抹去', () => {
    const me = createIdentity(); const link = new URL(deviceLink(me, 'https://t.example/tabtown/?x=1#old')); expect(link.search).toBe('?x=1');
    const replaceState = vi.fn(); vi.stubGlobal('window', { location: link, history: { replaceState } }); expect(takeDeviceCode()).toBe(encodeDeviceCode(me)); expect(replaceState).toHaveBeenCalledWith(null, '', '/tabtown/?x=1');
    vi.stubGlobal('window', { location: new URL('https://t.example/#else'), history: { replaceState } }); expect(takeDeviceCode()).toBeNull(); expect(replaceState).toHaveBeenCalledOnce();
  });
  test('设备标识在会话内不变；存储不可用时仍能给出', () => {
    const box = new Map<string, string>(); vi.stubGlobal('sessionStorage', { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => void box.set(k, v) });
    const id = sessionDeviceId(); expect(id).toMatch(/^[0-9a-f]{6}$/); expect(sessionDeviceId()).toBe(id); vi.stubGlobal('sessionStorage', undefined); expect(sessionDeviceId()).toMatch(/^[0-9a-f]{6}$/);
  });
  test('角色归属精确到设备，记忆归属仍是身份', () => {
    const id = actorIdFor(A, 'self', '012345'); expect(id).toBe(`${A.slice(0, 24)}:012345:self`); expect(isActorOn(id, { peerId: A, device: '012345' })).toBe(true);
    for (const other of [{ peerId: A, device: '999999' }, { peerId: A, device: '' }, { peerId: B, device: '012345' }]) expect(isActorOn(id, other)).toBe(false);
    expect(isActorOn(actorIdFor(A, 'self'), { peerId: A, device: '' })).toBe(true); expect(stableActorId(id)).toBe(actorIdFor(A, 'self')); expect(stableActorId(actorIdFor(A, 'self'))).toBe(actorIdFor(A, 'self'));
  });
  test('私有频道每天更名；密文只有同一私钥能解', async () => {
    const key = generateSecretKeyHex(); const day = 86_400_000; expect(selfSyncTopic(key, 0)).toBe(selfSyncTopic(key, day - 1)); expect(selfSyncTopic(key, 0)).not.toBe(selfSyncTopic(key, day)); expect(selfSyncTopic(key, 0)).not.toContain(key.slice(0, 16));
    const sealed = await createSelfCipher(key).seal({ 信: 1 }); expect(await createSelfCipher(key).open(sealed)).toEqual({ 信: 1 }); await expect(createSelfCipher(generateSecretKeyHex()).open(sealed)).rejects.toThrow(); expect(isLinkPayload({ type: 'self_sync', ...sealed }, A)).toBe(true);
  });
});

describe('名单合并', () => {
  test('逐项取较新者，解除拉黑不会被旧名单复活', () => {
    const phone = withPreference({}, { kind: 'mute', peerId: B, value: 1 }, 100); const laptop = withPreference(phone, { kind: 'mute', peerId: B, value: 0 }, 200);
    expect(mergePreferences(phone, laptop).changes).toEqual([{ kind: 'mute', peerId: B, value: 0 }]); expect(mergePreferences(laptop, phone)).toEqual({ merged: laptop, changes: [] });
    expect(withPreference(laptop, { kind: 'mute', peerId: B, value: 1 }, 50)[`mute:${B}`]).toEqual([1, 201]); expect(mergePreferences({}, { [`mute:${C}`]: [0, 5] }).changes).toEqual([]);
  });
  test('升级前的名单让位于新决定；坏数据被丢弃', () => {
    const seeded = seedPreferences({ [`mute:${B}`]: [0, 9] }, [{ kind: 'mute', peerId: B, value: 1 }, { kind: 'trust', peerId: C, value: 1 }]); expect(seeded).toEqual({ [`mute:${B}`]: [0, 9], [`trust:${C}`]: [1, 1] });
    expect(sanitizePreferences({ [`mute:${B}`]: [1, 5], 'mute:x': [1, 5], [`bad:${B}`]: [1, 5], [`trust:${B}`]: [2, 5], [`trust:${C}`]: [1, 9e14], [`follow:${B}`]: 'x' }, 10)).toEqual({ [`mute:${B}`]: [1, 5] }); expect(sanitizePreferences(null, 0)).toEqual({});
  });
});

const card = (id: string, createdAt: number): EpisodicPostcard => ({ id, createdAt, afkDurationMinutes: 3, narrativeText: '见闻', leadChunk: '0_0', leadPos: { x: 0, y: 0, z: 0 }, highlights: [] });
describe('明信片合并', () => {
  test('只补对方缺少且排得进相册的', () => {
    const mine = Array.from({ length: 12 }, (_, i) => card(`m${i}`, i)); expect(missingCards(mine, [{ id: 'm11', createdAt: 11 }, { id: 'n1', createdAt: 99 }]).map((c) => c.id)).not.toContain('m0'); expect(missingCards(mine, mine)).toEqual([]);
  });
  test('形状校验：缩略图只能是内嵌图片', () => {
    expect(isPostcard({ ...card('a', 1), thumbnailDataUrl: 'data:image/jpeg;base64,x' })).toBe(true); expect(isPostcard({ ...card('a', 1), thumbnailDataUrl: 'https://track.example/x.png' })).toBe(false); expect(isPostcard({ ...card('a', 1), highlights: [null] })).toBe(false); expect(isPostcard(null)).toBe(false);
  });
});

describe('自有设备同步', () => {
  const key = generateSecretKeyHex();
  const device = (isEnabled = true) => {
    const link = { peerId: A, device: 'ffffff', tid: 'x' } as AuthedLink; const out: LinkPayload[] = []; const applied: unknown[] = []; const adopted: string[] = [];
    const transport = { links: () => [link], send: (_: unknown, p: LinkPayload) => void out.push(p), setPrivateTopic: vi.fn() };
    const d = createOwnDevices({ isEnabled, preferences: {} }, {
      peerId: A, secretKeyHex: key, transport: () => transport as unknown as Transport, existing: [], apply: (c) => void applied.push(c),
      backpack: { vectors: async () => ({ '3_3': 'AA==' }), updatesFor: async () => [{ chunk: '4_4', update: new Uint8Array([1]) }], adopt: async (chunk) => void adopted.push(chunk) },
    });
    return { d, link, out, applied, adopted, transport };
  };
  type Sealed = Extract<LinkPayload, { type: 'self_sync' }>;
  test('连上后互换清单并补齐差异；名单决定随之生效', async () => {
    const x = device(); const y = device(); x.d.start(); expect(x.transport.setPrivateTopic).toHaveBeenCalledWith(expect.any(Function)); x.d.record({ kind: 'mute', peerId: B, value: 1 });
    await mergeIntoAlbum(card('旧', 1)); x.d.onLinkUp(x.link); await vi.waitFor(() => expect(x.out.length).toBeGreaterThan(0)); expect(JSON.stringify(x.out)).not.toContain(B);
    y.d.receive(x.out[0] as Sealed, y.link); await vi.waitFor(() => expect(y.out).toHaveLength(1)); expect(y.applied).toEqual([{ kind: 'mute', peerId: B, value: 1 }]);
    x.d.receive(y.out[0] as Sealed, x.link); await vi.waitFor(() => expect(x.adopted).toEqual(['4_4']));
    const sealedCard = await createSelfCipher(key).seal({ kind: 'card', card: card('新', 2) }); y.d.receive({ type: 'self_sync', ...sealedCard }, y.link); await vi.waitFor(async () => expect((await loadAlbum()).map((c) => c.id)).toEqual(['新', '旧']));
    expect(x.d.count()).toBe(1); x.d.close(); y.d.close();
  });
  test('关闭时不收不发；别人的连接与解不开的密文一律忽略', async () => {
    const off = device(false); off.d.start(); expect(off.transport.setPrivateTopic).toHaveBeenCalledWith(null); off.d.onLinkUp(off.link); const sealed = await createSelfCipher(key).seal({ kind: 'chunk', chunk: '1_1', update: 'AA==' }); off.d.receive({ type: 'self_sync', ...sealed }, off.link);
    const on = device(); on.d.receive({ type: 'self_sync', ...sealed }, { ...on.link, peerId: B }); on.d.receive({ type: 'self_sync', ...(await createSelfCipher(generateSecretKeyHex()).seal({ kind: 'chunk', chunk: '1_1', update: 'AA==' })) }, on.link); await wait(60);
    expect(off.out).toEqual([]); expect(off.adopted).toEqual([]); expect(on.adopted).toEqual([]); on.d.setEnabled(false); await wait(20); expect((await loadOwnDevices()).isEnabled).toBe(false); off.d.close(); on.d.close();
  });
  test('荒野快照：真实读写下只补对方缺少的，收下后可继续转交', async () => {
    const chunk = '7_7'; const me = newSigner(); const env = me.sign(makeProp(me.peerId, { pos: { x: 7 * 64, y: 0, z: 7 * 64 } })); const told: LinkPayload[] = [];
    const source = new Y.Doc(); source.getMap('artifacts').set('p', env); const world = { absorb: (key: string, update: Uint8Array) => writeCold(key as '7_7', (doc) => Y.applyUpdate(doc, update)), digestOf: () => null };
    const pack = createBackpack({ world: () => world as unknown as YjsWorld, transport: () => ({ broadcast: (p: LinkPayload) => void told.push(p) }) as unknown as Transport, peerId: me.peerId, isSeeding: () => false, onSeeded: () => {}, onServed: () => {}, onRuins: () => {} });
    expect(await pack.vectors()).toEqual({}); await pack.adopt('0_0', Y.encodeStateAsUpdate(source)); expect(pack.carriedChunks()).toEqual([]);
    await pack.adopt(chunk, Y.encodeStateAsUpdate(source)); expect(pack.carriedChunks()).toEqual([chunk]); expect(told).toMatchObject([{ type: 'chunk_digest_gossip', chunk, propCount: 1 }]); await pack.adopt(chunk, Y.encodeStateAsUpdate(source)); expect(told).toHaveLength(1);
    expect(await pack.updatesFor(await pack.vectors())).toEqual([]); const [missing] = await pack.updatesFor({}); const copy = new Y.Doc(); Y.applyUpdate(copy, missing!.update); expect(copy.getMap('artifacts').get('p')).toEqual(env);
  });
  test('只有删除记录的差异不算领先，避免两台设备互发不停', () => {
    const doc = new Y.Doc(); doc.getMap('m').set('k', 1); doc.getMap('m').delete('k'); const v = Y.decodeStateVector(Y.encodeStateVector(doc)); expect(isAheadOf(v, v)).toBe(false); expect(isAheadOf(v, new Map())).toBe(true);
  });
});

describe('调度与信任委托', () => {
  const sub = (weight: number, stance: 1 | -1, at = 1000): Subscription => ({ weight, list: { name: '乙', at, entries: [{ target: C, stance }] } });
  test('订阅意见按权重合并、过期失效', () => {
    expect(opinionOf(C, [sub(0.5, -1)], 1000)).toBe(-0.5); expect(opinionOf(C, [sub(0.5, -1), sub(0.5, -1)], 1000)).toBe(-1); expect(opinionOf(C, [sub(1, 1), sub(1, 1)], 1000)).toBe(1); expect(opinionOf(B, [sub(1, -1)], 1000)).toBe(0); expect(opinionOf(C, [sub(1, -1, 0), { weight: 1, list: null }], 31 * 86_400_000)).toBe(0);
    expect(isOpposed(-0.5)).toBe(false); expect(isOpposed(-0.8)).toBe(true);
  });
  test('三种策略', () => {
    const who = { score: 2, isTrusted: false, opinion: 0 }; expect(priorityFor('mutual', who)).toBe(2); expect(priorityFor('mutual', { ...who, opinion: -0.5 })).toBe(0.5); expect(priorityFor('fifo', who)).toBe(0); expect(priorityFor('trusted', who)).toBeNull(); expect(priorityFor('trusted', { ...who, isTrusted: true })).toBe(2);
    for (const mode of ['mutual', 'fifo', 'trusted'] as const) expect(priorityFor(mode, { ...who, opinion: -1 })).toBeNull(); expect(priorityFor('mutual', { ...who, isTrusted: true, opinion: -1 })).toBe(-1);
  });
  test('名单反对即隐藏，亲手解除过的人除外', () => {
    const t = createTrustNetwork(); expect(t.isHidden(C, [], true, true)).toBe(true); expect(t.isHidden(C, [], true, false)).toBe(false); t.setMuted(C, false); expect(t.isHidden(C, [], true, true)).toBe(false);
  });
  test('收名单、订阅、更新、取消与撤回', async () => {
    const pub = newSigner(); const sent: LinkPayload[] = []; const stances = { trusted: [B, C], muted: [C] };
    const d = createDelegation(await loadDelegation(), { peerId: A, transport: () => ({ broadcast: (p: LinkPayload) => void sent.push(p), send: (_: unknown, p: LinkPayload) => void sent.push(p) }) as unknown as Transport, displayName: () => '甲', stances: () => stances });
    const list = (stance: 1 | -1 | 0, plus = 0) => { const env = pub.sign<LinkPayload>({ type: 'trust_list', name: '乙', entries: stance ? [{ target: C, stance }] : [] }); d.onList({ ...env, timestamp: env.timestamp + plus }); };
    list(-1); expect(d.opinion(C)).toBe(0); expect(useTownStore.getState().trustLists).toMatchObject([{ peerId: pub.peerId, count: 1, weight: 0 }]);
    d.follow(pub.peerId, 1); expect(d.opinion(C)).toBe(-1); d.follow(pub.peerId, 0); expect(d.opinion(C)).toBe(0); d.follow(pub.peerId, 0.4); list(1, 10); expect(d.opinion(C)).toBe(0.4); list(-1, 5); expect(d.opinion(C)).toBe(0.4); expect(d.opinion(A)).toBe(0);
    d.republish(); d.share({} as AuthedLink); expect(sent).toEqual([]); d.setPublishing(true); expect(sent.at(-1)).toEqual({ type: 'trust_list', name: '甲', entries: [{ target: C, stance: -1 }, { target: B, stance: 1 }] }); d.share({} as AuthedLink); d.republish(); expect(sent).toHaveLength(3); d.setPublishing(false); expect(sent.at(-1)).toMatchObject({ entries: [] });
    d.setMode('trusted'); expect(d.priority({ score: 9, isTrusted: false, opinion: 0 })).toBeNull(); await wait(30); expect(await loadDelegation()).toMatchObject({ mode: 'trusted', follows: [[pub.peerId, { weight: 0.4 }]] }); list(0, 20); expect(d.opinion(C)).toBe(0); d.follow(A, 1); expect(useTownStore.getState().trustLists.some((r) => r.peerId === A)).toBe(false);
  });
  test('线上载荷校验', () => {
    const ok = (p: object) => isLinkPayload(p, A); const l = (entries: unknown) => ({ type: 'trust_list', name: '甲', entries });
    expect(ok(l([{ target: B, stance: 1 }]))).toBe(true); for (const bad of [l([{ target: A, stance: 1 }]), l([{ target: B, stance: 5 }]), l([null]), l('x'), l(Array(101).fill({ target: B, stance: 1 }))]) expect(ok(bad)).toBe(false);
    expect(ok({ type: 'proxy_decline', requestId: 'r' })).toBe(true); const hello = { type: 'hello', from: 'x', to: 'y', chunk: '0_0', interest: [] }; expect(ok({ ...hello, device: 'abcdef' })).toBe(true); expect(ok({ ...hello, device: 'a:b' })).toBe(false); expect(ok(hello)).toBe(true);
  });
});
