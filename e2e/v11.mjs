// v1.1 验收（联机部分）：硬件体检与下载前告知、代理推理与回执、灯塔、配额、共识传送门、见闻做种、记忆光波与切片。
import { readFileSync } from 'node:fs';
import { connectResident, createReport, debug, launch, mockLlm, openTown, OUTPUT, serveDist, sleep, until } from './harness.mjs';
const r = createReport('v1.1：算力互助、信誉、传送门与记忆');
const ANSWER = '先修桥，过河才方便。';
const llm = await mockLlm(ANSWER);
const [server, chrome, edge] = await Promise.all([serveDist(), launch(), launch('edge')]);
const state = async (w) => (await debug(w)).state;
const residentOf = (d, peerId) => d.actors.find((x) => x.kind === 'agent' && x.id.startsWith(peerId.slice(0, 24)));
/** 在当前区块找一处可建造的位置并站到旁边 */
const buildSomewhere = (w, prefab) => w.page.evaluate(async (id) => {
  const t = window.__town; const [cx, cz] = t.debug().chunk.split('_').map(Number); const size = 64;
  // 从东南侧草坪找起，镜头不会被房屋挡住
  for (let gx = 20; gx >= -26; gx -= 2) for (let gz = 20; gz >= -26; gz -= 2) {
    const [x, z] = [cx * size + gx, cz * size + gz]; const near = { ...t.self, pos: { x, y: 0, z } };
    if (t.builder.check(near, id, x, z) !== 'ok') continue;
    t.self.pos.x = x + 2; t.self.pos.z = z + 3; return { x, z };
  }
  return null;
}, prefab);
/** 三个窗口的人站进蓝图光圈，等待竣工 */
const light = async (windows, at, prefab) => {
  await Promise.all(windows.map((w, i) => w.page.evaluate(([s, n]) => { const { self } = window.__town; self.pos.x = s.x - 2 + n * 2; self.pos.z = s.z + 2.6; }, [at, i])));
  await until(windows.at(-1), (id) => window.__town.debug().state.props.some((p) => p.prefabId === id && p.activationState === 'active'), prefab, 20_000);
};
const ask = async (w, host, text) => {
  await w.page.evaluate((peer) => { const t = window.__town; const n = t.debug().actors.find((x) => x.kind === 'agent' && x.id.startsWith(peer.slice(0, 24))); t.self.pos.x = n.pos.x + 0.8; t.self.pos.z = n.pos.z; }, host.state.sovereignPeerId);
  const { name } = residentOf(await debug(w), host.state.sovereignPeerId);
  await until(w, (n) => window.__town.debug().state.nearbyAgents[0]?.name === n, name, 5000);
  const channel = w.page.locator('.channel');
  for (let i = 0; i < 4 && !(await channel.innerText()).startsWith('问'); i += 1) await channel.click();
  await w.page.getByLabel('聊天内容').fill(text); await w.page.keyboard.press('Enter');
};
try {
  const remote = [];
  const a = await openTown(chrome, server.url, { name: '甲' });
  const b = await openTown(edge, server.url, { name: '乙' });
  b.page.on('request', (q) => { if (/huggingface|jsdelivr|githubusercontent/.test(q.url())) remote.push(q.url()); });
  await connectResident(a, llm);
  const A = await debug(a);
  await until(b, (p) => window.__town.debug().actors.some((x) => x.kind === 'agent' && x.id.startsWith(p.slice(0, 24))), A.state.sovereignPeerId, 25_000);

  // ---- 补丁 1：体检与下载前告知 ----
  await b.page.getByRole('button', { name: '设置' }).click(); await b.page.getByRole('button', { name: '智能体', exact: true }).click();
  await b.page.getByTestId('hardware').waitFor({ timeout: 5000 });
  const hardware = (await b.page.getByTestId('hardware').innerText()).replace(/\s+/g, ' ');
  r.check('硬件体检后给出推荐档位', /推荐 Tier \d/.test(hardware), hardware);
  const facts = (await b.page.getByTestId('model-facts').innerText()).replace(/\s+/g, ' ');
  r.check('下载前写明体积、量化精度与缓存状态', /MB|GB/.test(facts) && /bit/.test(facts) && /未下载/.test(facts), facts);
  await b.page.getByRole('button', { name: '下载并启用' }).click();
  await b.page.getByRole('alertdialog').waitFor(); await b.page.screenshot({ path: `${OUTPUT}/v11-ai-settings.png` });
  await b.page.getByRole('button', { name: '先不下载' }).click();
  r.check('确认之前没有任何外部下载', remote.length === 0, remote[0] ?? '');
  await b.page.getByRole('button', { name: '关闭', exact: true }).click();

  // ---- 低配节点借用高配节点推理 ----
  await a.page.keyboard.press('Tab'); await b.page.keyboard.press('Tab');
  await ask(b, A, '先修桥还是先种树？');
  await until(b, (t) => window.__town.debug().state.chat.some((c) => c.kind === 'agent' && c.text.endsWith(t)), ANSWER, 15_000);
  r.check('零下载的乙得到甲的模型作答', (await state(b)).engine.tier === 0 && remote.length === 0, ANSWER);
  await until(a, () => window.__town.debug().state.standing.score >= 1, null, 8000);
  r.check('受益者自动签发感谢回执', true, `甲的互助分 ${(await state(a)).standing.score}`);
  await b.page.screenshot({ path: `${OUTPUT}/v11-support.png` });
  await until(b, (p) => window.__town.debug().state.peers.some((x) => x.peerId === p && x.score >= 1 && x.isTrusted), A.peerId, 5000);
  r.check('乙的本地信任网络记下甲', true);

  // ---- 群议 ----
  await connectResident(b, llm);
  const B = await debug(b);
  let isSwarmReady = false;
  for (let i = 0; i < 20 && !isSwarmReady; i += 1) {
    await b.page.evaluate(() => { const t = window.__town; const n = t.debug().actors.filter((x) => x.kind === 'agent'); if (n.length > 1) { t.self.pos.x = (n[0].pos.x + n[1].pos.x) / 2 + 0.6; t.self.pos.z = (n[0].pos.z + n[1].pos.z) / 2; } });
    await sleep(700); isSwarmReady = (await state(b)).nearbyAgents.length > 1;
  }
  if (isSwarmReady) {
    const before = (await state(b)).chat.length;
    await b.page.evaluate(() => window.__town.askSwarm('桥该修多宽？'));
    await until(b, (n) => new Set(window.__town.debug().state.chat.slice(n).filter((c) => c.kind === 'agent').map((c) => c.peerId)).size >= 2, Math.max(0, before - 2), 15_000); // 刷新过的窗口聊天栏很短，负数会从末尾数
  }
  r.check('群议得到多位智能体各自作答', isSwarmReady);

  // ---- 补丁 2：配额与灯塔 ----
  r.check('普通访客不能建灯塔', await b.page.evaluate(() => !window.__town.builder.isUnlocked('lighthouse')));
  await buildSomewhere(b, 'bench');
  const quota = await b.page.evaluate(async () => { const t = window.__town; const out = []; for (let i = 0; i < 9; i += 1) for (let j = 0; j < 9 && out.length < 6; j += 1) { const [x, z] = [t.self.pos.x - 12 + i * 3, t.self.pos.z - 12 + j * 3]; if (Math.max(Math.abs(x), Math.abs(z)) > 31) continue; const v = t.builder.check(t.self, 'bench', x, z); if (v === 'ok') { t.builder.place(t.self, { prefabId: 'bench', colorHex: '#a8683f', rotY: 0 }, x, z); out.push('ok'); await new Promise((ok) => setTimeout(ok, 120)); } else if (v === 'quota') out.push('quota'); } return out; });
  await sleep(300);
  r.check('普通访客每区块最多 5 个', quota.at(-1) === 'quota' && (await state(b)).props.filter((p) => p.creatorPeerId === B.peerId).length <= 5, quota.join(','));
  const c = await openTown(chrome, server.url, { name: '丙' });
  await until(c, (p) => window.__town.debug().actors.some((x) => x.kind === 'agent' && x.id.startsWith(p.slice(0, 24))), A.state.sovereignPeerId, 25_000);
  await sleep(2600);
  for (const q of ['桥在哪？', '树在哪？']) { await ask(c, A, q); await until(c, (n) => window.__town.debug().state.chat.filter((x) => x.kind === 'agent' && x.text.endsWith(n[0])).length >= n[1], [ANSWER, q === '桥在哪？' ? 1 : 2], 20_000); }
  await until(a, () => window.__town.debug().state.standing.isLighthouse, null, 8000);
  r.check('两位邻居致谢后，甲成为灯塔节点', (await state(a)).standing.quota === 20, JSON.stringify((await state(a)).standing));
  const spot = await buildSomewhere(a, 'lighthouse');
  const built = await a.page.evaluate((s) => window.__town.builder.place(window.__town.self, { prefabId: 'lighthouse', colorHex: '#c8553d', rotY: 0, label: '甲的灯塔' }, s.x, s.z), spot);
  await until(b, () => window.__town.debug().state.props.some((p) => p.prefabId === 'lighthouse'), null, 8000);
  r.check('灯塔建成并同步给邻居', built === null);
  await light([a, b, c], spot, 'lighthouse'); r.check('三个窗口共同点亮灯塔', true);
  await sleep(1200); await a.page.screenshot({ path: `${OUTPUT}/v11-lighthouse.png` });
  await a.page.getByRole('button', { name: '看看里面' }).click(); await a.page.getByRole('heading', { name: '甲的灯塔' }).waitFor();
  const guest = a.page.locator('.modal .row button').first(); const guestName = await guest.innerText(); await guest.click();
  r.check('可从灯塔召唤托管的智能体', /过来/.test((await state(a)).toast ?? ''), guestName);

  // ---- 补丁 3：共识传送门 ----
  await a.page.evaluate(() => window.__town.teleport('1_0')); await until(a, () => window.__town.debug().chunk === '1_0'); await sleep(1500);
  const gate = await buildSomewhere(a, 'portal_gate');
  await a.page.keyboard.press('KeyB'); await a.page.getByRole('button', { name: '传送门', exact: true }).click(); await a.page.getByLabel('名牌').fill('东坡');
  await a.page.evaluate((s) => window.__town.buildAt(s.x, s.z, 0), gate); await a.page.evaluate(() => document.activeElement?.blur?.()); await a.page.keyboard.press('Escape');
  await until(a, () => window.__town.debug().state.portals.length === 1, null, 5000);
  await a.page.evaluate((s) => { window.__town.self.pos.x = s.x; window.__town.self.pos.z = s.z + 2.6; }, gate); await sleep(1200);
  // 居民留在进镇的街区，荒野里要靠三个真人凑齐；点亮后乙、丙回中心小镇
  for (const [w, dx] of [[b, -2], [c, 2]]) { await w.page.evaluate(() => window.__town.teleport('1_0')); await until(w, () => window.__town.debug().chunk === '1_0'); await sleep(1500); await w.page.evaluate(([x, z]) => { const { self } = window.__town; self.pos.x = x; self.pos.z = z; }, [gate.x + dx, gate.z + 2.6]); }
  await until(a, () => window.__town.debug().state.portals[0]?.activationState === 'active', null, 40_000); r.check('三人在荒野点亮传送门', true);
  await sleep(3500);
  for (const w of [b, c]) { await w.page.evaluate(() => window.__town.teleport('0_0')); await until(w, () => window.__town.debug().chunk === '0_0'); }
  await until(b, () => window.__town.debug().state.portals.some((p) => p.label === '东坡' && p.activationState === 'active'), null, 10_000);
  r.check('锚点写入两端并被邻居看到', true, JSON.stringify((await state(b)).portals[0].targetPos));
  await sleep(3500);
  const speedBefore = (await state(b)).network.rejected.speed ?? 0;
  await a.page.evaluate((s) => { document.activeElement?.blur?.(); window.__town.self.pos.x = s.x; window.__town.self.pos.z = s.z + 2; }, gate);
  await a.page.getByRole('button', { name: '穿过传送门' }).waitFor({ timeout: 6000 }); await a.page.keyboard.press('KeyE');
  await until(a, () => window.__town.debug().chunk === '0_0', null, 5000);
  const target = (await state(b)).portals[0].targetPos;
  await until(b, ([p, t]) => { const x = window.__town.debug().actors.find((y) => y.id.startsWith(p.slice(0, 24)) && y.id.endsWith(':self')); return x && Math.hypot(x.pos.x - t.x, x.pos.z - t.z) < 6; }, [A.peerId, target], 5000);
  r.check('穿门瞬移被邻居的校验器放行', ((await state(b)).network.rejected.speed ?? 0) === speedBefore);
  await a.page.screenshot({ path: `${OUTPUT}/v11-portal.png` });
  await sleep(500);
  await a.page.evaluate(() => { const t = window.__town; const p = t.debug().state.portals[0]; t.transport.broadcast({ type: 'portal_transit', actorId: t.self.id, portalId: p.id, fromPos: p.targetPos, toPos: { x: -28, y: 0, z: -28 } }); setTimeout(() => { t.self.pos.x = -28; t.self.pos.z = -28; }, 200); });
  await sleep(1200);
  r.check('伪造终点的瞬移被拒绝', ((await state(b)).network.rejected.speed ?? 0) > speedBefore, `拒绝 ${(await state(b)).network.rejected.speed} 次`);

  // ---- 见闻背包与做种 ----
  await sleep(4000); await b.page.evaluate(() => window.__town.setSeeding(true));
  await a.page.evaluate(() => window.__town.teleport('5_3')); await until(a, () => window.__town.debug().chunk === '5_3', null, 8000); await sleep(1500);
  const camp = await buildSomewhere(a, 'signpost');
  await a.page.evaluate((s) => window.__town.builder.place(window.__town.self, { prefabId: 'signpost', colorHex: '#a8683f', rotY: 0, label: '荒野营地' }, s.x, s.z), camp); await sleep(4000);
  await a.page.evaluate(() => window.__town.teleport('0_0'));
  await until(b, () => window.__town.debug().carried.includes('5_3'), null, 20_000);
  r.check('旅人回城后，做种者拉取荒野快照', (await debug(a)).carried.includes('5_3'));
  await sleep(1500); await a.page.close();
  await c.page.evaluate(() => window.__town.teleport('5_3'));
  await until(c, () => window.__town.debug().state.props.some((p) => p.label === '荒野营地'), null, 15_000);
  r.check('旅人离线后，第三人仍能从做种者取回', true);
  await until(b, () => window.__town.debug().state.standing.score >= 1, null, 8000);
  r.check('做种者收到补全历史的回执', true, `乙的互助分 ${(await state(b)).standing.score}`);

  // ---- 补丁 4：记忆光波与切片 ----
  const offline = { nostr: ['wss://127.0.0.1:1'], torrent: [], mqtt: [], stun: ['stun:127.0.0.1:1', 'stun:127.0.0.1:2', 'stun:127.0.0.1:3', 'stun:127.0.0.1:4'] };
  let d = await openTown(chrome, server.url, { name: '丁', relays: offline });
  const memo = `旧日来信 ${Date.now()}`;
  await d.page.evaluate((t) => { window.__town.post('notes', { title: t, body: '很久以前写下的。', tags: [] }); }, memo);
  await until(d, (t) => window.__town.debug().state.notes.some((n) => n.title === t), memo, 5000);
  await d.page.getByRole('button', { name: '设置' }).click(); await d.page.getByRole('button', { name: '网络与数据' }).click();
  const [file] = await Promise.all([d.page.waitForEvent('download'), d.page.getByRole('button', { name: '封装世界记忆切片' }).click()]);
  const slice = await file.path(); r.check('封装记忆切片', JSON.parse(readFileSync(slice, 'utf8')).format === 'symbiotic-town-memory-slice', file.suggestedFilename());
  const e = await openTown(chrome, server.url, { name: '戊', relays: offline });
  await e.page.getByRole('button', { name: '设置' }).click(); await e.page.getByRole('button', { name: '网络与数据' }).click();
  await e.page.getByTestId('memory-file').setInputFiles(slice);
  await until(e, (t) => window.__town.debug().state.notes.some((n) => n.title === t), memo, 8000);
  r.check('在另一台设备载入记忆切片', true); await e.page.close();
  await d.page.evaluate(() => new Promise((ok, no) => { const q = indexedDB.open('symbiotic-town', 1); q.onsuccess = () => { const tx = q.result.transaction('kv', 'readwrite'); tx.objectStore('kv').delete('relay-config'); tx.oncomplete = () => { q.result.close(); ok(); }; tx.onerror = no; }; }));
  await d.page.close();
  // relays 选项的初始化脚本仅在数据库不存在时写入，因此重开后使用默认信令
  await b.page.evaluate(() => { window.__town.self.pos.x = 2; window.__town.self.pos.z = 9; });
  // 提示只停留几秒，新窗口还没打开完可能就过去了：先开始记录
  await b.page.evaluate(() => { window.__toasts = []; setInterval(() => { const { toast } = window.__town.debug().state; if (toast && toast !== window.__toasts.at(-1)) window.__toasts.push(toast); }, 100); });
  d = await openTown(chrome, server.url, { context: d.ctx });
  const recalled = await until(b, () => window.__toasts.some((t) => /旅人 丁 带回了 \d+ 条遗失的街区记忆/.test(t)), null, 30_000).then(() => b.page.evaluate(() => window.__toasts.find((t) => t.startsWith('旅人'))));
  r.check('旅人归来触发记忆重现', true, recalled); await sleep(500); await b.page.screenshot({ path: `${OUTPUT}/v11-ripple.png` });
  const bad = [a, b, c, d, e].flatMap((w) => w.logs).filter((l) => /^pageerror/.test(l));
  r.check('无未捕获异常', bad.length === 0, bad.slice(0, 3).join(' | '));
} catch (e) { r.check('流程异常', false, e.stack.split('\n').filter((l) => /Error|v11\.mjs/.test(l)).slice(0, 3).join(' ')); } finally {
  r.end(); await Promise.all([chrome.close(), edge.close()]); server.close(); llm.close();
}
