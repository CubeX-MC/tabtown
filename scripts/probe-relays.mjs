// 探测公开中介：验证 Nostr 临时事件、Tracker 隧道转发与 MQTT 收发是否真的可用。
import { schnorr } from '@noble/secp256k1';
import { defaultRelayUrls as nostrUrls } from '@trystero-p2p/nostr';
import { defaultRelayUrls as trackerUrls } from '@trystero-p2p/torrent';
const hex = (b) => Buffer.from(b).toString('hex');
const rand = (n) => hex(crypto.getRandomValues(new Uint8Array(n))).slice(0, n);
const LIMIT = 12000;
const withTimeout = (url, run) => new Promise((resolve) => {
  const started = Date.now(); let socks = [];
  const done = (status) => { clearTimeout(t); socks.forEach((s) => { try { s.close(); } catch {} }); resolve({ url, status, ms: Date.now() - started }); };
  const t = setTimeout(() => done('timeout'), LIMIT);
  const open = () => { const s = new WebSocket(url); socks.push(s); s.onerror = () => done('error'); return s; };
  run(open, done);
});
const nostr = (url) => withTimeout(url, (open, done) => {
  const topic = rand(40), kind = 25123;
  const a = open(), b = open();
  a.onopen = () => a.send(JSON.stringify(['REQ', 's1', { kinds: [kind], '#x': [topic] }]));
  a.onmessage = async (e) => {
    const m = JSON.parse(e.data);
    if (m[0] === 'EVENT') return done('ok');
    if (m[0] === 'CLOSED') return done('closed ' + m[2]);
    if (m[0] !== 'EOSE') return;
    const { secretKey, publicKey } = schnorr.keygen();
    const ev = { pubkey: hex(publicKey), created_at: Math.floor(Date.now() / 1000), kind, tags: [['x', topic]], content: 'hi' };
    const id = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([0, ev.pubkey, ev.created_at, ev.kind, ev.tags, ev.content]))));
    const msg = JSON.stringify(['EVENT', { ...ev, id: hex(id), sig: hex(await schnorr.signAsync(id, secretKey)) }]);
    if (b.readyState === 1) b.send(msg); else b.onopen = () => b.send(msg);
  };
  b.onmessage = (e) => { const m = JSON.parse(e.data); if (m[0] === 'OK' && !m[2]) done('rejected ' + m[3]); };
});
const tracker = (url) => withTimeout(url, (open, done) => {
  const info_hash = rand(20), a = open(), b = open(), pa = rand(20), pb = rand(20);
  const msg = (peer_id, extra) => JSON.stringify({ action: 'announce', info_hash, peer_id, ...extra });
  a.onopen = () => a.send(msg(pa, { numwant: 0, left: 0, offers: [] }));
  a.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m['failure reason']) return done('fail ' + m['failure reason']);
    if (m.offer) return done(m.offer.sdp === '{"tunnel":1}' ? 'ok' : 'mangled');
    const send = () => b.send(msg(pb, { numwant: 5, offers: [{ offer_id: rand(20), offer: { type: 'offer', sdp: '{"tunnel":1}' } }] }));
    if (b.readyState === 1) send(); else b.onopen = send;
  };
});
const MQTT_URLS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker-cn.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt', 'wss://test.mosquitto.org:8081/mqtt'];
/** 完整走一遍：握手、订阅、发布、收到自己的消息 */
const mqtt = (url) => withTimeout(url, (_open, done) => {
  const s = new WebSocket(url, 'mqtt'); s.binaryType = 'arraybuffer'; s.onerror = () => done('error');
  const str = (v) => { const b = [...Buffer.from(v)]; return [b.length >> 8, b.length & 255, ...b]; };
  const send = (head, body) => s.send(new Uint8Array([head, body.length, ...body]));
  const topic = `tabtown/probe-${rand(16)}`;
  s.onopen = () => send(0x10, [...str('MQTT'), 4, 2, 0, 30, ...str(`tt${rand(16)}`)]);
  s.onmessage = (e) => {
    const b = new Uint8Array(e.data); const type = b[0] >> 4;
    if (type === 2) return b[3] ? done(`refused ${b[3]}`) : send(0x82, [0, 1, ...str(topic), 0]);
    if (type === 9) return send(0x30, [...str(topic), ...Buffer.from('hi')]);
    if (type === 3) { s.close(); done('ok'); }
  };
});
const out = await Promise.all([...nostrUrls.map(nostr), ...trackerUrls.map(tracker), ...MQTT_URLS.map(mqtt)]);
out.sort((x, y) => (x.status === 'ok' ? 0 : 1) - (y.status === 'ok' ? 0 : 1) || x.ms - y.ms).forEach((r) => console.log(r.status.slice(0, 60).padEnd(12), String(r.ms).padStart(6), r.url));
process.exit(0);
