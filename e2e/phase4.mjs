// Phase 4 验收：伪造数据拦截、拉黑与共识、身份迁移、世界重置、移动端摇杆、HTTPS 静态托管。
import { readFileSync } from 'node:fs';
import { createReport, debug, launch, openTown, OUTPUT, serveDist, sleep, until } from './harness.mjs';
const r = createReport('Phase 4：安全、共识折叠与静态发布');
const [server, chrome, edge] = await Promise.all([serveDist({ https: true }), launch(), launch('edge')]);
const rejected = async (w) => (await debug(w)).state.network.rejected;
const actorOf = async (w, id) => (await debug(w)).actors.find((x) => x.id === id);
const hasChat = async (w, text) => (await debug(w)).state.chat.some((c) => c.text.includes(text));
const mute = (w, id, value) => w.page.evaluate(([p, v]) => window.__town.setMuted(p, v), [id, value]);
const row = async (w, id) => (await debug(w)).state.peers.find((p) => p.peerId === id);
try {
  const [a, b, c] = await Promise.all([openTown(chrome, server.url, { name: '甲' }), openTown(edge, server.url, { name: '乙' }), openTown(chrome, server.url, { name: '丙' })]);
  const all = [a, b, c];
  await Promise.all(all.map((w) => until(w, () => window.__town.debug().links.length === 2, null, 40_000)));
  r.check('HTTPS 页面三方互联', await a.page.evaluate(() => isSecureContext && location.protocol === 'https:'));
  const mixed = all.flatMap((w) => w.logs).filter((l) => /mixed content|insecure/i.test(l));
  r.check('无混合内容报错', mixed.length === 0, mixed[0] ?? '');
  const [idA, idB, idC] = await Promise.all(all.map((w) => w.page.evaluate(() => window.__town.peerId)));
  const selfC = (await debug(c)).selfId; const selfB = (await debug(b)).selfId;
  await until(a, (id) => window.__town.debug().actors.some((x) => x.id === id), selfC);

  // ---------- 伪造坐标 ----------
  const before = await actorOf(a, selfC);
  await c.page.evaluate(() => {
    const t = window.__town; const { self } = t;
    for (let i = 0; i < 10; i += 1) t.transport.sendTransform({ type: 'transform', actorId: self.id, ownerPeerId: t.peerId, kind: 'human', displayName: '丙', avatarSeed: 1, pos: { x: 25, y: 0, z: -25 }, rotY: 0, anim: 'walk', ts: Date.now() + i });
  });
  let jump = 0;
  for (let i = 0; i < 10; i += 1) { const now = await actorOf(a, selfC); jump = Math.max(jump, Math.hypot(now.pos.x - before.pos.x, now.pos.z - before.pos.z)); await sleep(100); }
  await sleep(500);
  r.check('超速坐标被静默拦截且画面不跳变', jump < 0.5 && (await rejected(a)).speed >= 1, `最大偏移 ${jump.toFixed(2)}m，拦截 ${(await rejected(a)).speed}`);
  await c.page.evaluate(([victim, victimActor]) => {
    const t = window.__town;
    t.transport.sendTransform({ type: 'transform', actorId: victimActor, ownerPeerId: victim, kind: 'human', displayName: '冒充者', avatarSeed: 1, pos: { x: 0, y: 0, z: 0 }, rotY: 0, anim: 'idle', ts: Date.now() });
  }, [idB, selfB]);
  await sleep(800);
  r.check('冒用他人角色被拦截', (await rejected(a)).transform >= 1 && !(await debug(a)).actors.some((x) => x.name === '冒充者'));

  // ---------- 伪造可靠消息 ----------
  await c.page.evaluate(() => {
    const t = window.__town; const { transport: net, self } = t;
    const chat = (text) => ({ type: 'chat', actorId: self.id, channel: 'chunk', text, pos: { ...self.pos } });
    const real = net.broadcast(chat('正常消息'));
    net.sendRaw(real); // 重放
    net.sendRaw({ ...real, seq: real.seq + 5000, payload: chat('篡改消息') });
    net.sendRaw({ payload: chat('无签名消息'), senderPeerId: t.peerId, seq: Date.now() + 9000, timestamp: Date.now() });
    net.sendRaw({ ...real, seq: real.seq + 6000, payload: { type: '__proto__' } });
    net.sendRaw('垃圾数据');
  });
  await until(a, () => window.__town.debug().state.chat.some((m) => m.text === '正常消息'));
  await sleep(900);
  const rej = await rejected(a);
  r.check('篡改/无签名/重放/畸形消息全部拦截', rej.signature >= 1 && rej.shape >= 2 && rej.replay >= 1, JSON.stringify(rej));
  r.check('伪造内容未出现在画面', !(await hasChat(a, '篡改消息')) && !(await hasChat(a, '无签名消息')) && (await debug(a)).state.chat.filter((m) => m.text === '正常消息').length === 1);
  await sleep(10_500);
  // 绕过本地限频直接群发，检验接收端
  await c.page.evaluate(() => { const { transport: net, self } = window.__town; for (let i = 0; i < 12; i += 1) net.broadcast({ type: 'chat', actorId: self.id, channel: 'chunk', text: `刷屏${i}`, pos: { ...self.pos } }); });
  await sleep(1200);
  const spam = (await debug(a)).state.chat.filter((m) => m.text.startsWith('刷屏')).length;
  r.check('接收端限频：10 秒最多 5 条', spam > 0 && spam <= 5, `收到 ${spam}/12`);
  r.check('攻击期间连接未受影响', (await debug(a)).links.length === 2);

  // ---------- 拉黑与共识 ----------
  await mute(a, idC, true);
  const gone = await debug(a);
  r.check('A 拉黑 C 后模型与消息立即消失', !gone.actors.some((x) => x.id.startsWith(idC.slice(0, 24))) && !gone.state.chat.some((m) => m.peerId === idC));
  await sleep(1500);
  r.check('被拉黑者不会重新出现', !(await actorOf(a, selfC)));
  r.check('其他窗口仍能看到 C', !!(await actorOf(b, selfC)));
  r.check('仅一人拉黑不触发共识', !(await row(b, idC)).isFlagged);
  await mute(b, idC, true);
  await Promise.all([a, b].map((w) => until(w, (id) => window.__town.debug().state.peers.find((p) => p.peerId === id)?.isFlagged, idC, 5000)));
  r.check('两窗口拉黑第三窗口，共识标记触发', true, `${(await row(a, idC)).votes}/${(await row(a, idC)).eligible}`);
  await a.page.getByRole('button', { name: '设置' }).click();
  await a.page.getByRole('button', { name: '居民', exact: true }).click();
  await a.page.locator(`[data-peer="${idC}"] .flag`).waitFor({ timeout: 3000 });
  await a.page.screenshot({ path: `${OUTPUT}/phase4-consensus.png` });
  await mute(b, idC, false); await mute(a, idC, false);
  await Promise.all([a, b].map((w) => until(w, (id) => window.__town.debug().actors.some((x) => x.id === id), selfC, 5000)));
  await sleep(700);
  r.check('解除后恢复可见且标记消失', !(await row(a, idC)).isFlagged);
  await mute(a, idC, true); await sleep(300);
  await a.page.reload(); await until(a, () => window.__town?.debug().links.length === 2, null, 40_000); await sleep(1500);
  r.check('拉黑名单刷新后仍有效', !(await actorOf(a, selfC)) && (await row(a, idC)).isMuted);

  // ---------- 更换形象 ----------
  const seedOf = (w, id) => w.page.evaluate((x) => window.__town.debug().state.avatarSeeds[x], id);
  await b.page.evaluate(() => window.__town.updateProfile({ avatarSeed: 424242 })); await sleep(1500);
  r.check('更换形象后自己与他人都会更新', (await seedOf(a, selfB)) === 424242 && (await seedOf(b, selfB)) === 424242);

  // ---------- 身份迁移 ----------
  await b.page.getByRole('button', { name: '设置' }).click();
  const [file] = await Promise.all([b.page.waitForEvent('download'), b.page.getByRole('button', { name: '导出身份' }).click()]);
  const saved = readFileSync(await file.path(), 'utf8');
  await b.page.close(); // 同一身份不能同时在线两处
  await c.page.getByRole('button', { name: '设置' }).click();
  c.page.on('dialog', (d) => d.accept());
  await c.page.locator('input[type=file]').last().setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"x":1}') });
  await c.page.getByText('这不是 TabTown 的身份文件').waitFor({ timeout: 3000 });
  r.check('导入无效文件给出提示', true);
  await c.page.locator('input[type=file]').last().setInputFiles({ name: 'id.json', mimeType: 'application/json', buffer: Buffer.from(saved) });
  await until(c, (id) => window.__town?.peerId === id, idB, 15_000);
  r.check('导出的身份可在另一浏览器还原', (await debug(c)).state.identity.displayName === '乙');

  // ---------- 世界重置 ----------
  await c.page.context().setOffline(true); // 避免邻居立即把世界同步回来
  await c.page.evaluate(() => window.__town.post('notes', { title: '将被清空', body: 'x', tags: [] }));
  await until(c, () => window.__town.debug().state.notes.some((n) => n.title === '将被清空')); await sleep(600);
    const count = () => c.page.evaluate(async () => (await indexedDB.databases()).filter((d) => d.name.startsWith('town-v2-chunk-')).length);
  const dbs = await count();
  await c.page.context().setOffline(false);
  await c.page.getByRole('button', { name: '设置' }).click();
  await c.page.getByRole('button', { name: '网络与数据' }).click();
  await a.page.close();
  await c.page.getByRole('button', { name: '重置世界状态' }).click();
  await c.page.waitForLoadState('load'); await until(c, () => window.__town?.debug().state.status === 'ready', null, 15_000); await sleep(1500);
  const after = await debug(c);
  r.check('重置世界清空本机副本并保留身份', dbs > 0 && !after.state.notes.some((n) => n.title === '将被清空') && after.peerId === idB);

  // ---------- 移动端 ----------
  const m = await openTown(chrome, server.url, { name: '手机', viewport: { width: 390, height: 844 }, device: { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } });
  const stick = await m.page.locator('.mobile-joystick').boundingBox();
  const start = await m.page.evaluate(() => ({ ...window.__town.self.pos }));
  const [x, y] = [stick.x + stick.width / 2, stick.y + stick.height / 2];
  await m.page.mouse.move(x, y); await m.page.mouse.down(); await m.page.mouse.move(x + 40, y - 20); await sleep(1500);
  await m.page.screenshot({ path: `${OUTPUT}/phase4-mobile.png` });
  await m.page.mouse.up(); await sleep(200);
  const end = await m.page.evaluate(() => ({ ...window.__town.self.pos })); await sleep(400);
  const rest = await m.page.evaluate(() => ({ ...window.__town.self.pos }));
  r.check('触屏摇杆驱动移动，松手即停', Math.hypot(end.x - start.x, end.z - start.z) > 3 && Math.hypot(rest.x - end.x, rest.z - end.z) < 0.1, `${Math.hypot(end.x - start.x, end.z - start.z).toFixed(1)}m`);
  const overflow = await m.page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  r.check('手机视口无横向溢出', !overflow);
  const bad = [...all, m].flatMap((w) => w.logs).filter((l) => /^pageerror/.test(l));
  r.check('无未捕获异常', bad.length === 0, bad.slice(0, 3).join(' | '));
} catch (e) { r.check('流程异常', false, e.message.split('\n').slice(0, 3).join(' ')); } finally {
  r.end(); await Promise.all([chrome.close(), edge.close()]); server.close();
}
