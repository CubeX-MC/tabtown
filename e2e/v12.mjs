// v1.2 验收：记忆衰变与铭记、怪癖与噪音预算、三人共鸣、AFK 明信片、钟楼附议与图灵迷雾。
import { connectModel, connectResident, createReport, debug, frameStats, launch, mockLlm, openTown, OUTPUT, serveDist, sleep, until } from './harness.mjs';
/** 四部分互不依赖，可用 node e2e/v12.mjs decay|ritual|quirks|afk 单独或并行运行 */
const only = process.argv[2];
const r = createReport(`v1.2：TabTown 体验与留存${only ? `（${only}）` : ''}`);
const AFK_MS = 120_000; const WATCH_S = 60;
const [server, chrome, edge] = await Promise.all([serveDist(), launch(), launch('edge')]);
const llm = await mockLlm('今天的广场真热闹。');
const state = async (w) => (await debug(w)).state;
const shot = (w, name) => w.page.screenshot({ path: `${OUTPUT}/v12-${name}.png` });
const stand = (w, x, z) => w.page.evaluate(([px, pz]) => { const { self } = window.__town; self.pos.x = px; self.pos.z = pz; }, [x, z]);
const build = (w, prefabId, x, z, label) => w.page.evaluate(([id, px, pz, name]) => window.__town.builder.place(window.__town.self, { prefabId: id, colorHex: '#c8553d', rotY: 0, label: name }, px, pz), [prefabId, x, z, label]);
/** 本机 IndexedDB 中某区块文档的更新条数：每次写 Y.Doc 都会增加一条 */
const docWrites = (w) => w.page.evaluate(async () => {
  let total = 0;
  for (const { name } of await indexedDB.databases()) {
    const db = await new Promise((ok, no) => { const q = indexedDB.open(name); q.onsuccess = () => ok(q.result); q.onerror = no; });
    if (db.objectStoreNames.contains('updates')) total += await new Promise((ok) => { const q = db.transaction('updates').objectStore('updates').getAllKeys(); q.onsuccess = () => ok(q.result.at(-1) ?? 0); });
    db.close();
  }
  return total;
});
/** 记录经数据通道发出的全部内容，用于检查有没有夹带图片 */
const tapWire = () => {
  window.__wire = { messages: 0, bytes: 0, sawKnownText: false, leaks: [] };
  const { send } = RTCDataChannel.prototype;
  RTCDataChannel.prototype.send = function tapped(data) {
    const text = typeof data === 'string' ? data : new TextDecoder('latin1').decode(data);
    window.__wire.messages += 1; window.__wire.bytes += text.length;
    if (text.includes('actor_state') || text.includes('"payload"')) window.__wire.sawKnownText = true;
    const leak = /data:image|thumbnailDataUrl|narrativeText|RIFF/.exec(text); if (leak) window.__wire.leaks.push(leak[0]);
    return send.call(this, data);
  };
};
const mine = (d) => d.actors.find((x) => x.kind === 'agent' && x.id.startsWith(d.state.sovereignPeerId.slice(0, 24)));
const decay = async () => {
  const a = await openTown(chrome, server.url, { name: '甲', init: tapWire });
  // 这一段不接模型：居民也会去铭记，会在“快进期间不写入”时插一笔
  r.check('品牌更名为 TabTown', await a.page.title() === 'TabTown' && (await a.page.locator('.hud').innerText()).includes('TabTown'));

  // ---- 验收 1：衰变与铭记 ----
  await stand(a, 20, 20);
  // 摊位由邻居摆：自己的东西自己铭记不能复新，下面要验的是别人来照看
  const b = await openTown(edge, server.url, { name: '乙' });
  await until(b, () => window.__town.debug().links.length === 1, null, 25_000);
  r.check('摆下待衰变的摊位', (await build(b, 'stall', 20, 15, '老茶摊')) === null); await until(a, () => window.__town.debug().state.props.some((p) => p.label === '老茶摊'), null, 8000);
  await b.ctx.close(); await sleep(1500); await shot(a, 'fresh');
  // 记忆灯进区 45 秒后才动手；进出一次重新计时，免得它抢在玩家前面铭记
  for (const k of ['1_0', '0_0']) { await a.page.evaluate((c) => window.__town.teleport(c), k); await until(a, (c) => window.__town.debug().chunk === c, k); await sleep(5500); } await stand(a, 20, 20);
  await a.page.getByRole('button', { name: '调试', exact: true }).click(); await a.page.getByRole('button', { name: '+24 小时' }).click(); await a.page.getByRole('button', { name: '+24 小时' }).click();
  await sleep(1000); await shot(a, 'weathered'); await a.page.getByRole('button', { name: '回到现在' }).click(); await sleep(2000);
  const before = await docWrites(a);
  await a.page.getByLabel('时间快进倍率').fill('5'); await until(a, () => Number(/([\d.]+) 小时/.exec(document.querySelector('[data-testid=warp]').textContent)[1]) >= 80, null, 15_000); await a.page.getByLabel('时间快进倍率').fill('0');
  await sleep(2500); const after = await docWrites(a); await shot(a, 'phantom');
  r.check('虚拟时间快进 80 小时期间没有任何 Y.Doc 写入', before > 0 && after === before, `更新序号 ${before} → ${after}`);
  await stand(a, 20, 17.6); const prompt = a.page.locator('.nearby'); await prompt.waitFor({ timeout: 3000 });
  r.check('虚影提示正在淡出', (await prompt.innerText()).includes('正在从集体记忆中淡出'), await prompt.innerText());
  await a.page.evaluate(() => document.activeElement?.blur?.()); await a.page.keyboard.press('KeyE'); await sleep(350); await shot(a, 'restoring');
  await until(a, () => window.__town.debug().state.props.some((p) => p.label === '老茶摊' && p.lastWitnessedAt > p.createdAt), null, 3000); await sleep(1800); await shot(a, 'restored');
  r.check('按 E 铭记后恢复实体并计数', (await state(a)).guardCount >= 1, `守护 ${(await state(a)).guardCount}`);
  const once = await docWrites(a); await a.page.evaluate(() => { for (let i = 0; i < 20; i += 1) window.__town.remember(); }); await sleep(600);
  r.check('十分钟内反复铭记不再写入', (await docWrites(a)) === once);
  await a.page.getByRole('button', { name: '+168 小时' }).click(); await sleep(2200); await shot(a, 'forgotten');
  r.check('遗忘后可考古复原', /考古复原/.test(await prompt.innerText())); await a.page.getByRole('button', { name: '回到现在' }).click();
  await a.page.getByRole('button', { name: '收起' }).click();
  return [a];
};

const ritual = async () => {
  const a = await openTown(chrome, server.url, { name: '甲', init: tapWire });
  await connectResident(a, llm); await until(a, () => window.__town.debug().actors.some((x) => x.kind === 'agent'), null, 8000);
  // ---- 验收 3：三人共鸣 ----
  await a.page.evaluate(() => window.__town.teleport('1_0')); await until(a, () => window.__town.debug().chunk === '1_0'); await sleep(2500);
  const gate = await a.page.evaluate(() => { const t = window.__town; for (let x = 84; x > 44; x -= 2) for (let z = 20; z > -24; z -= 2) if (t.builder.check({ ...t.self, pos: { x, y: 0, z } }, 'portal_gate', x, z) === 'ok') return { x, z }; return null; });
  await stand(a, gate.x, gate.z + 3); await a.page.keyboard.press('KeyB'); await a.page.getByRole('button', { name: '传送门', exact: true }).click(); await a.page.getByLabel('名牌').fill('东坡'); await a.page.evaluate((g) => window.__town.buildAt(g.x, g.z, 0), gate);
  await a.page.evaluate(() => document.activeElement?.blur?.()); await a.page.keyboard.press('Escape');
  await a.page.locator('.ritual').waitFor({ timeout: 4000 });
  // 让居民走开，确认独自站立无法点亮
  await sleep(9000); const alone = await state(a);
  r.check('一个人站着点不亮', alone.portals[0]?.activationState !== 'active' && alone.ritual?.required === 3, JSON.stringify(alone.ritual)); await shot(a, 'blueprint');
  // 荒野里没有居民可招（居民留在进镇的街区），三人要靠真人凑齐
  // 乙开着图灵迷雾（默认是关的），后面要用名片猜身份
  const b = await openTown(edge, server.url, { name: '乙', init: `localStorage.setItem('tabtown-fog', 'on'); (${tapWire})()` });
  const c = await openTown(chrome, server.url, { name: '丙' });
  await until(a, () => window.__town.debug().links.length === 2, null, 25_000);
  for (const [w, dx] of [[b, 1.5], [c, -1.5]]) { await w.page.evaluate(() => window.__town.teleport('1_0')); await until(w, () => window.__town.debug().chunk === '1_0'); await sleep(1500); await stand(w, gate.x + dx, gate.z + 2.6); }
  await until(a, () => window.__town.debug().state.ritual?.present >= 3, null, 30_000); await sleep(1800); await shot(a, 'ritual');
  r.check('凑满三人，光束接入基座', true, JSON.stringify((await state(a)).ritual));
  await until(a, () => window.__town.debug().state.portals[0]?.activationState === 'active', null, 30_000); await sleep(500); await shot(a, 'lit');
  r.check('满 5 秒后竣工', true);
  await until(b, () => window.__town.debug().state.portals.some((p) => p.label === '东坡' && p.activationState === 'active'), null, 15_000);
  r.check('激活状态跨窗口同步', true);
  await a.page.reload(); await a.page.waitForFunction(() => window.__town, null, { timeout: 20_000 });
  await until(a, () => window.__town.debug().state.portals.some((p) => p.activationState === 'active'), null, 10_000); r.check('刷新后仍保持激活', true);
  await c.ctx.close();
  await until(a, () => window.__town.debug().links.length === 1, null, 25_000);
  await b.page.evaluate(() => window.__town.teleport('0_0')); await until(b, () => window.__town.debug().chunk === '0_0'); await sleep(1500);

  // ---- 钟楼、附议、迷雾 ----
  await stand(a, -8.5, 10); await stand(b, -6, 11); await sleep(800);
  await a.page.getByRole('button', { name: '敲响钟楼' }).click(); await a.page.getByLabel('钟声传话').fill('喷泉边开茶会'); await a.page.getByRole('button', { name: '敲钟' }).click();
  await b.page.locator('.banner').waitFor({ timeout: 4000 }); await sleep(700); await shot(b, 'bell'); r.check('钟声传遍全区', (await b.page.locator('.banner').innerText()).includes('喷泉边开茶会'));
  r.check('冷却期内不能再敲', /秒后再敲/.test(await a.page.evaluate(() => window.__town.ringBell('再来'))));
  await a.page.evaluate(() => window.__town.say('谁来修桥？', 'proximity')); await b.page.locator('.chat li', { hasText: '谁来修桥？' }).getByRole('button', { name: '附议' }).click({ timeout: 5000 });
  await until(b, () => window.__town.debug().state.chat.some((c) => c.text === '谁来修桥？' && c.isEchoed), null, 3000); r.check('邻居可以附议', !(await state(b)).chat.find((c) => c.text === '谁来修桥？').isAmplified, '一人附议尚未升级');
  r.check('迷雾模式：聊天栏不标注身份', (await b.page.locator('.chat .kind.agent, .chat .kind.hybrid_afk').count()) === 0);
  const selfOf = (await debug(a)).peerId.slice(0, 24); await b.page.evaluate((p) => { const s = [...window.__town.debug().actors].find((x) => x.id.startsWith(p) && x.id.endsWith(':self')); window.__pick = s.id; }, selfOf);
  // 在画面中央附近逐点点击，直到点中对方
  for (let i = 0; i < 60 && !(await state(b)).inspectedId; i += 1) await b.page.mouse.click(420 + (i % 10) * 45, 260 + Math.floor(i / 10) * 45);
  const card = b.page.locator('.actor-card'); await card.waitFor({ timeout: 3000 }); await card.getByRole('button', { name: '猜是真人' }).click(); await card.getByRole('button', { name: '揭晓身份' }).click(); await sleep(200); await shot(b, 'card');
  r.check('点击他人可私下猜测并揭晓', (await state(b)).turing.total === 1, (await card.innerText()).replace(/\s+/g, ' '));
  return [a, b];
};

const quirks = async () => {
  const a = await openTown(chrome, server.url, { name: '甲', init: tapWire });
  await connectResident(a, llm); await until(a, () => window.__town.debug().actors.some((x) => x.kind === 'agent'), null, 8000);
  const b = await openTown(edge, server.url, { name: '乙', init: tapWire });
  await connectResident(b, llm);
  await until(b, () => window.__town.debug().links.length === 1, null, 25_000);
  // ---- 验收 2：小精灵不出一字也看得出在忙什么，且聊天不刷屏 ----
  for (const w of [a, b]) await until(w, () => { const d = window.__town.debug(); return d.actors.some((x) => x.kind === 'agent' && x.id.startsWith(d.state.sovereignPeerId.slice(0, 24))); }, null, 15_000).catch(() => {});
  const c = await openTown(chrome, server.url, { name: '丙' }); await connectModel(c, llm); await until(c, () => window.__town.debug().links.length === 2, null, 25_000);
  // 摊位由一位随后离开的访客摆：带着记忆灯的窗口若正是物主，是不能让它复新的
  const d = await openTown(edge, server.url, { name: '丁' }); await until(d, () => window.__town.debug().links.length === 3, null, 25_000);
  await build(d, 'stall', 20, 15, '老茶摊'); await until(c, () => window.__town.debug().state.props.some((p) => p.label === '老茶摊'), null, 8000); await d.ctx.close();
  await until(c, () => window.__town.debug().links.length === 2, null, 25_000);
  await stand(a, 20, 12); await stand(b, 24, 24); await stand(c, 20, 27); await sleep(1500);
  for (const [i, x, z] of [[0, 17, 20], [1, 20, 23], [2, 23, 20]]) { const out = await build(b, 'bench', x, z); if (out) r.info(`长椅 ${i}：${out}`); await sleep(200); }
  await sleep(1000);
  const residents = await Promise.all([a, b].map(async (w) => !!mine(await debug(w))));
  r.info(`驻留居民：${residents.join(',')}`);
  // 小精灵由报时人的窗口带着：两边都快进，谁带都看得见虚影
  for (const w of [a, b, c]) { await w.page.keyboard.press('Escape'); await w.page.getByRole('button', { name: '调试', exact: true }).click(); await w.page.getByRole('button', { name: '+80 小时' }).click(); await w.page.getByRole('button', { name: '收起' }).last().click(); }
  const seen = new Map(); let most = 0; const poses0 = (await state(c)).props.filter((p) => p.prefabId === 'bench');
  for (let s = 0; s < WATCH_S; s += 1) {
    const d = await debug(c);
    for (const x of d.actors.filter((y) => y.kind === 'sprite')) { const set = seen.get(x.id) ?? new Set(); set.add(x.anim); if (x.emote) set.add(x.emote); seen.set(x.id, set); }
    if (s === 25) await shot(c, 'quirks'); await sleep(1000);
  }
  const [A, B, C] = await Promise.all([a, b, c].map(debug)); const benches = C.state.props.filter((p) => p.prefabId === 'bench');
  const sprites = C.actors.filter((x) => x.kind === 'sprite'); const tidier = sprites.find((x) => x.id.endsWith(':tidier'))?.id; const lantern = sprites.find((x) => x.id.endsWith(':lantern'))?.id;
  r.check('三人同区也只有一对小精灵', sprites.length === 2 && !!tidier && !!lantern, sprites.map((x) => x.name).join('、'));
  const tidied = benches.filter((p) => p.movedBy === tidier); const rows = new Set(tidied.map((p) => p.pos.z.toFixed(1)));
  r.check('整理机把长椅摆成一排', tidied.length >= 2 && rows.size === 1, tidied.map((p) => `${p.pos.x.toFixed(1)},${p.pos.z.toFixed(1)}`).join(' '));
  r.check('记忆灯端详并救回虚影', seen.get(lantern)?.has('inspect') && C.state.props.some((p) => p.prefabId === 'stall' && p.lastWitnessedAt > p.createdAt), [...(seen.get(lantern) ?? [])].join(','));
  r.check('小精灵一个字也没说', poses0.length > 0 && !C.state.chat.some((m) => m.kind === 'sprite') && [...A.actors, ...B.actors].every((x) => x.kind !== 'sprite' || !x.bubble));
  // 三位访客都转为托管，凑成五个智能体聚在喷泉旁
  await Promise.all([a, b, c].map((w, i) => w.page.evaluate((n) => { const t = window.__town; t.self.pos.x = n * 3 - 3; t.self.pos.z = 9; t.setAfk(true); }, i)));
  await sleep(1500); const from = Date.now();
  const crowd = new Set();
  for (let s = 0; s < WATCH_S; s += 1) { const bots = (await debug(c)).actors.filter((x) => x.kind === 'agent' || x.kind === 'hybrid_afk'); bots.forEach((x) => crowd.add(`${x.name}(${x.id.slice(0, 4)}:${x.id.split(':').pop()})`)); most = Math.max(most, bots.length); await sleep(1000); }
  r.info(`在场智能体：${[...crowd].join('、')}`);
  const talk = (await state(c)).chat.filter((m) => m.at >= from && m.kind !== 'human');
  let burst = 0; for (const m of talk) burst = Math.max(burst, talk.filter((n) => n.at >= m.at && n.at < m.at + 15_000).length);
  r.check('三人的分身加两位居民同区，聊天不刷屏', most === 5 && talk.length <= 12 && burst <= 4, `${most} 个智能体，60 秒 ${talk.length} 句，15 秒内最多 ${burst} 句`);
  const f = await frameStats(c, 3000); r.check('新增效果下仍保持 60 FPS', f.fps >= 58, JSON.stringify(f));
  return [a, b, c];
};

const afk = async () => {
  const a = await openTown(chrome, server.url, { name: '甲', init: tapWire });
  await connectResident(a, llm); await until(a, () => window.__town.debug().actors.some((x) => x.kind === 'agent'), null, 8000);
  const b = await openTown(edge, server.url, { name: '乙', init: tapWire });
  await until(b, () => window.__town.debug().links.length === 1, null, 25_000);
  // ---- 验收 4：AFK 明信片 ----
  const A = await debug(a);
  await stand(a, 3, 8); await stand(b, 5, 8); await a.page.bringToFront(); await a.page.getByRole('button', { name: '托管给分身' }).click(); const t0 = Date.now(); await sleep(4000);
  for (let i = 0; Date.now() - t0 < AFK_MS; i += 1) {
    const me = (await debug(b)).actors.find((x) => x.id.startsWith(A.peerId.slice(0, 24)) && x.id.endsWith(':self')); if (i < 4 && me) { await stand(b, me.pos.x + 1.5, me.pos.z); await sleep(400); await b.page.evaluate(() => window.__town.say('甲，喷泉边有什么新鲜事？', 'proximity')); }
    await sleep(8000);
  }
  await a.page.getByRole('button', { name: '收回控制' }).click(); await a.page.getByRole('heading', { name: '分身见闻明信片' }).waitFor({ timeout: 6000 });
  const text = await a.page.getByTestId('narrative').innerText(); r.check('手账为 80–120 字的第一人称', [...text].length >= 80 && [...text].length <= 120 && text.includes('我'), `${[...text].length} 字：${text}`);
  const { postcard } = (await state(a)).postcard; r.check('手账带有 320×180 缩略图', await a.page.evaluate(async (src) => { if (!src) return false; const i = new Image(); i.src = src; await i.decode(); return i.width === 320 && i.height === 180; }, postcard.thumbnailDataUrl), `${Math.round((postcard.thumbnailDataUrl?.length ?? 0) / 1024)} KB`);
  await sleep(500); await shot(a, 'postcard'); r.check('列出结识的新朋友', (await a.page.getByTestId('friends').innerText()).includes('乙'));
  await stand(a, postcard.leadPos.x > 0 ? -20 : 20, 20); await a.page.getByRole('button', { name: '循着线索前往' }).click(); await sleep(600); r.check('指引线指向线索坐标', !!(await state(a)).lead, JSON.stringify((await state(a)).lead)); await shot(a, 'trail');
  const wire = await Promise.all([a, b].map((w) => w.page.evaluate(() => window.__wire)));
  r.check('缩略图与手账没有进入任何 P2P 数据包', wire.every((w) => w.messages > 100 && w.sawKnownText && w.leaks.length === 0), wire.map((w) => `${w.messages} 条 ${Math.round(w.bytes / 1024)} KB`).join(' / '));
  return [a, b];
};

const PARTS = { decay, ritual, quirks, afk };
try {
  for (const [name, run] of Object.entries(PARTS)) {
    if (only && only !== name) continue;
    r.info(`-- ${name}`);
    const windows = await run();
    const bad = windows.flatMap((w) => w.logs).filter((l) => /^pageerror/.test(l)); r.check('无未捕获异常', bad.length === 0, bad.slice(0, 3).join(' | '));
    await Promise.all(windows.map((w) => w.ctx.close()));
  }
} catch (e) { for (const w of chrome.contexts().flatMap((x) => x.pages())) await w.screenshot({ path: `${OUTPUT}/v12-failure.png` }).catch(() => {}); r.check('流程异常', false, e.stack.split('\n').filter((l) => /Error|v12\.mjs/.test(l)).slice(0, 3).join(' ')); } finally {
  r.end(); await Promise.all([chrome.close(), edge.close()]); server.close(); llm.close();
}
