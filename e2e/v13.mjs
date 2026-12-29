// v1.3 验收：仅 MQTT 建连、同一身份多设备、自有设备同步、名单订阅、调度策略与模型下载源。
import { connectResident, mockLlm, createReport, debug, launch, openTown, OUTPUT, serveDist, sleep, until, untilKv } from './harness.mjs';
const r = createReport('v1.3：跨境连通、多设备身份与信任委托');
const [server, chrome, edge] = await Promise.all([serveDist(), launch(), launch('edge')]);
const MQTT_ONLY = {
  nostr: [], torrent: [], mqtt: ['wss://broker.emqx.io:8084/mqtt', 'wss://broker-cn.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'],
  stun: ['stun:stun.cloudflare.com:3478', 'stun:stun.miwifi.com:3478'], turn: [], turnEndpoint: '',
};
const run = (w, fn, arg) => w.page.evaluate(fn, arg);
const linksTo = (w, id) => run(w, (p) => window.__town.debug().links.filter((l) => l.peerId === p).length, id);
const openSettings = async (w, tab) => {
  await w.page.getByRole('button', { name: '设置', exact: true }).click();
  await w.page.locator('.tabs').getByRole('button', { name: tab }).click();
};
const closeModal = (w) => w.page.keyboard.press('Escape');

const mqttOnly = async () => {
  const [a, b] = await Promise.all([openTown(chrome, server.url, { name: '甲', relays: MQTT_ONLY }), openTown(edge, server.url, { name: '乙', relays: MQTT_ONLY })]);
  const started = Date.now();
  await until(a, () => window.__town.debug().links.length === 1, null, 30_000);
  const took = Date.now() - started;
  const kinds = await run(a, () => window.__town.debug().state.network.relays.map((x) => `${x.kind}:${x.alive}`));
  r.check('只用 MQTT 即可直连', kinds.every((k) => k.startsWith('mqtt')), `${(took / 1000).toFixed(1)} 秒，${kinds.join(' ')}`);
  r.check('建连在 5 秒内', took <= 5_000, `${took} ms`);
  const idA = await run(a, () => window.__town.debug().selfId);
  await run(a, () => window.__town.moveTo({ x: 4, z: 12 }));
  await until(b, (id) => { const x = window.__town.debug().actors.find((y) => y.id === id); return x && Math.hypot(x.pos.x - 4, x.pos.z - 12) < 1.5; }, idA, 15_000);
  r.check('位置同步', true);
  await run(a, () => window.__town.post('notes', { title: 'MQTT 来信', body: '你好', tags: [] }));
  await until(b, () => window.__town.debug().state.notes.some((n) => n.title === 'MQTT 来信'), null, 10_000);
  r.check('CRDT 内容同步', true);
  await Promise.all([a.ctx.close(), b.ctx.close()]);
};

const devices = async () => {
  const [a, c] = await Promise.all([openTown(chrome, server.url, { name: '甲' }), openTown(edge, server.url, { name: '丙' })]);
  await until(c, () => window.__town.debug().links.length === 1, null, 40_000);
  const idA = await run(a, () => window.__town.peerId);
  for (let i = 0; i < 4; i += 1) await run(a, (n) => window.__town.say(`甲的第 ${n} 句`, 'chunk'), i);
  // 相册里先放一张明信片，再打开二维码
  await run(a, () => new Promise((ok, no) => {
    const req = indexedDB.open('symbiotic-town', 1);
    req.onsuccess = () => {
      const tx = req.result.transaction('kv', 'readwrite');
      tx.objectStore('kv').put([{ id: 'card-e2e', createdAt: Date.now(), afkDurationMinutes: 5, narrativeText: '桥边的晚风', thumbnailDataUrl: 'data:image/png;base64,AA', leadChunk: '0_0', leadPos: { x: 0, y: 0, z: 0 }, highlights: [] }], 'postcards');
      tx.oncomplete = ok; tx.onerror = no;
    };
  }));
  await openSettings(a, '身份');
  await a.page.getByRole('button', { name: '显示二维码与密钥串' }).click();
  const code = await a.page.getByTestId('device-code').inputValue();
  r.check('二维码可显示', await a.page.getByAltText('身份二维码').evaluate((img) => img.naturalWidth > 100));
  await a.page.screenshot({ path: `${OUTPUT}/v13-identity.png` });
  await a.page.getByRole('button', { name: '用完了，收起' }).click();
  await closeModal(a);

  const ctx = await chrome.newContext({ viewport: { width: 1280, height: 760 } });
  const seen = [];
  ctx.on('page', (p) => p.on('dialog', (d) => { seen.push(d.message()); void d.accept(); }));
  const b = await openTown(chrome, `${server.url}#device=${code}`, { context: ctx });
  r.check('扫码链接先说明风险再换身份，地址栏不留密钥', seen.length === 1 && seen[0].includes('别人') && !(await run(b, () => window.location.href)).includes('device'));
  r.check('新设备身份一致、角色独立', (await run(b, () => window.__town.peerId)) === idA && (await run(b, () => window.__town.debug().selfId)) !== (await run(a, () => window.__town.debug().selfId)));
  await until(c, (id) => window.__town.debug().links.filter((l) => l.peerId === id).length === 2, idA, 40_000);
  await until(a, () => window.__town.debug().state.ownDevices === 1, null, 40_000);
  await run(b, () => window.__town.say('乙机的第一句', 'chunk'));
  await until(c, () => window.__town.debug().state.chat.some((m) => m.text === '乙机的第一句'), null, 5_000);
  r.check('新设备第一句话即被接收', true);
  // 观察 12 秒：两条连接都不断、两个角色各站各的
  await run(a, () => window.__town.moveTo({ x: -6, z: 12 })); await run(b, () => window.__town.moveTo({ x: 6, z: 12 })); await sleep(5_000);
  let steady = true; let maxShake = 0; let last = null;
  for (let i = 0; i < 24; i += 1) {
    const d = await debug(c); const both = d.actors.filter((x) => x.id.startsWith(idA.slice(0, 24)) && x.id.endsWith(':self')).sort((x, y) => (x.id < y.id ? -1 : 1));
    if (both.length !== 2 || d.links.filter((l) => l.peerId === idA).length !== 2) steady = false;
    if (last && both.length === 2) both.forEach((x, n) => { maxShake = Math.max(maxShake, Math.hypot(x.pos.x - last[n].pos.x, x.pos.z - last[n].pos.z)); });
    if (both.length === 2) last = both;
    await sleep(500);
  }
  r.check('两台设备同时在线互不顶替、不抽搐', steady && maxShake < 0.1, `最大抖动 ${maxShake.toFixed(3)} m`);
  const rejected = (await debug(c)).state.network.rejected;
  r.check('没有误判为重放或冒用', !rejected.replay && !rejected.sender && !rejected.transform, JSON.stringify(rejected));
  r.check('旁人按一位居民计', (await debug(c)).state.peers.filter((p) => p.peerId === idA).length === 1 && (await debug(c)).state.heatmap[0].online === 2);
  const leaders = await Promise.all([a, b, c].map((w) => run(w, () => window.__town.debug().state.isArbiter)));
  r.check('报时人恰好一位', leaders.filter(Boolean).length === 1, leaders.join(' '));
  r.check('有提示并可把这边交给分身', await a.page.getByTestId('own-device-notice').isVisible());

  const cards = await untilKv(b, 'postcards', (list) => list?.length > 0, 10_000);
  r.check('明信片同步到另一台设备', cards[0]?.id === 'card-e2e' && !!cards[0].thumbnailDataUrl);
  // 走远后仍保持自有设备的连接，名单继续同步
  await run(b, () => window.__town.teleport('6_6')); await sleep(19_000);
  r.check('相隔很远时自己的设备仍相连，旁人的连接已释放', (await linksTo(a, idA)) === 1 && (await linksTo(c, idA)) === 1);
  const idC = await run(c, () => window.__town.peerId);
  const mutedOnB = (muted) => untilKv(b, 'muted-peers', (ids) => (ids ?? []).includes(idC) === muted, 10_000);
  await run(a, (id) => window.__town.setMuted(id, true), idC); await mutedOnB(true);
  await run(a, (id) => window.__town.setMuted(id, false), idC); await mutedOnB(false);
  r.check('拉黑与解除都会同步', true);
  const errors = [a, b, c].flatMap((w) => w.logs).filter((l) => l.startsWith('pageerror'));
  r.check('无未捕获错误', errors.length === 0, errors[0] ?? '');
  await Promise.all([a, b, c].map((w) => w.ctx.close()));
};

const policy = async () => {
  // 居民只在人少时到来：先接好模型，再等邻居进镇
  const llm = await mockLlm(); const x = await openTown(chrome, server.url, { name: '子' }); await connectResident(x, llm);
  await until(x, () => window.__town.debug().actors.some((n) => n.kind === 'agent'), null, 15_000);
  const [y, z] = await Promise.all([openTown(edge, server.url, { name: '丑' }), openTown(chrome, server.url, { name: '寅' })]);
  await Promise.all([x, y, z].map((w) => until(w, () => window.__town.debug().links.length === 2, null, 40_000)));
  const [idY, idZ] = await Promise.all([y, z].map((w) => run(w, () => window.__town.peerId)));
  await run(y, (id) => window.__town.setMuted(id, true), idZ); await sleep(1_000);
  r.check('默认不公开名单', (await debug(x)).state.trustLists.length === 0);
  await openSettings(y, '信任与调度'); await y.page.getByLabel(/公开我的信任、拉黑与履约评价/).check(); await closeModal(y);
  await until(x, () => window.__town.debug().state.trustLists.length === 1);
  await openSettings(x, '信任与调度');
  const rowOf = x.page.locator(`[data-publisher="${idY}"]`); await rowOf.getByRole('button', { name: '参考' }).click();
  const hidden = (w) => run(w, (id) => window.__town.isHidden(id), idZ);
  r.check('采信 50% 只降低次序，不隐藏', !(await hidden(x)));
  await rowOf.getByRole('slider').fill('1'); r.check('采信 100% 时隐藏对方', await hidden(x));
  await x.page.screenshot({ path: `${OUTPUT}/v13-policy.png` });
  await rowOf.getByRole('button', { name: '取消参考' }).click(); r.check('取消参考立即复原', !(await hidden(x)));
  // 只帮信任的人
  await x.page.getByLabel(/只帮信任的人/).check(); await closeModal(x);
  const host = await run(x, () => window.__town.peerId);
  const owner = (await debug(x)).state.sovereignPeerId;
  await until(z, (p) => window.__town.debug().actors.some((n) => n.kind === 'agent' && n.id.startsWith(p.slice(0, 24))), owner, 25_000);
  const ask = () => run(z, (p) => { const t = window.__town; const n = t.debug().actors.find((m) => m.kind === 'agent' && m.id.startsWith(p.slice(0, 24))); t.self.pos.x = n.pos.x + 1.5; t.self.pos.z = n.pos.z; t.ask({ id: n.id, name: n.name }, '有什么新鲜事？'); }, owner);
  await ask(); await until(z, () => window.__town.debug().state.toast?.includes('信任的人'), null, 5_000); r.check('未获信任者收到谢绝提示', true);
  await run(x, (id) => window.__town.setTrusted(id, true), idZ); await sleep(500); await ask();
  await until(z, (p) => window.__town.debug().state.chat.some((m) => m.peerId === p && m.kind === 'agent'), owner, 20_000); r.check('获得信任后正常得到答复', true);
  llm.close();
  await Promise.all([x, y, z].map((w) => w.ctx.close()));
};

const modelSource = async () => {
  const w = await openTown(chrome, server.url, { name: '卯' }); const asked = [];
  let isMirrorUp = false;
  await w.ctx.route(/huggingface\.co|hf-mirror\.com|hf\.co/, (route) => {
    asked.push(route.request().url()); const headers = { 'access-control-allow-origin': '*' };
    return isMirrorUp && route.request().url().endsWith('/config.json') ? route.fulfill({ status: 200, headers, json: {} }) : route.abort();
  });
  await openSettings(w, '智能体'); const model = w.page.getByLabel('模型', { exact: true }); await model.waitFor({ timeout: 20_000 });
  r.check('选择来源前不发起任何模型请求', asked.length === 0);
  await model.selectOption('onnx-community/Qwen3.5-0.8B-Text-ONNX'); await w.page.getByLabel('下载源', { exact: true }).selectOption('https://hf-mirror.com');
  await w.page.getByRole('button', { name: '下载并启用' }).click(); r.check('确认框写明实际来源', (await w.page.getByRole('alertdialog').innerText()).includes('hf-mirror.com'));
  await w.page.screenshot({ path: `${OUTPUT}/v13-source.png` });
  await w.page.getByRole('button', { name: '确认下载' }).click(); await until(w, () => window.__town.debug().state.toast?.includes('hf-mirror.com'), null, 12_000);
  r.check('镜像连不上时先告知，不开始下载', asked.length === 1);
  isMirrorUp = true; await w.page.getByRole('button', { name: '确认下载' }).click(); await sleep(6_000);
  r.check('切换镜像后请求全部发往镜像', asked.length > 2 && asked.every((u) => u.startsWith('https://hf-mirror.com/')), `${asked.length} 个请求`);
  await w.ctx.close();
};

const PARTS = { mqtt: mqttOnly, devices, policy, source: modelSource };
const only = process.argv[2];
try {
  for (const [name, part] of Object.entries(PARTS)) if (!only || only === name) await part();
} catch (err) {
  r.check('脚本执行', false, err.stack);
} finally {
  await Promise.all([chrome.close(), edge.close()]); server.close();
}
r.end();
