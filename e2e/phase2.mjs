// Phase 2 验收：CRDT 共建、断代重生、区块切换与连接清理、仲裁者一致。
import { createReport, debug, launch, openTown, OUTPUT, serveDist, sleep, until } from './harness.mjs';
const remotes = (d) => d.actors.filter((x) => !x.id.startsWith(d.peerId.slice(0, 24))).length;
const r = createReport('Phase 2：CRDT / 断代重生 / AOI');
const [server, chrome, edge] = await Promise.all([serveDist(), launch(), launch('edge')]);
const TITLE = `欢迎来到小镇 ${Date.now()}`;
const hasWorld = (t) => { const s = window.__town.debug().state; return s.notes.some((n) => n.title === t) && s.props.some((p) => p.label === t.slice(0, 24)); };
try {
  let a = await openTown(chrome, server.url, { name: '甲' });
  const b = await openTown(edge, server.url, { name: '乙' });
  await until(b, () => window.__town.debug().links.length === 1);
  // 真实操作：走到草坪 → 打开建造 → 点击地面
  await a.page.evaluate(() => { const t = window.__town; t.self.pos.x = 14; t.self.pos.z = 14; });
  await a.page.keyboard.press('KeyB');
  await a.page.getByRole('button', { name: '标识牌' }).click();
  await a.page.getByLabel('名牌').fill(TITLE.slice(0, 24));
  await sleep(700);
  await a.page.mouse.move(640, 330); await a.page.mouse.click(640, 330);
  await until(a, () => window.__town.debug().state.props.length > 0, null, 5000);
  await a.page.screenshot({ path: `${OUTPUT}/phase2-build.png` });
  await a.page.keyboard.press('Escape');
  // 走到公告板，按 E 打开并留言
  await a.page.evaluate(() => { const t = window.__town; t.self.pos.x = 6.8; t.self.pos.z = -6; });
  await a.page.getByRole('button', { name: '看公告板' }).waitFor();
  await a.page.evaluate(() => document.activeElement.blur?.());
  await a.page.keyboard.press('KeyE');
  await a.page.locator('input[name=title]').fill(TITLE);
  await a.page.locator('textarea[name=body]').fill('这条留言由两个浏览器共同保存。');
  await a.page.getByRole('button', { name: '贴上去' }).click();
  const t0 = Date.now();
  await until(b, hasWorld, TITLE);
  r.check('窗口 B 实时看到建筑与留言', true, `${Date.now() - t0}ms`);
  await a.page.screenshot({ path: `${OUTPUT}/phase2-board.png` });

  await sleep(4000);
  const [da, dbg] = await Promise.all([debug(a), debug(b)]);
  r.check('仲裁者选举一致且为字典序最小', da.state.arbiter === dbg.state.arbiter && da.state.arbiter === [da.peerId, dbg.peerId].sort()[0]);
  const drift = await Promise.all([a, b].map((w) => w.page.evaluate(() => window.__town.clock.seconds() - Date.now() / 1000)));
  r.check('昼夜时钟同步', Math.abs(drift[0] - drift[1]) < 0.5, `偏差 ${Math.abs(drift[0] - drift[1]).toFixed(3)}s`);

  await Promise.all([a.page.close(), b.page.close()]);
  await sleep(10_000);
  a = await openTown(chrome, server.url, { context: a.ctx });
  await until(a, hasWorld, TITLE, 8000);
  r.check('断代重生：全员离线 10 秒后甲从本地恢复', (await debug(a)).links.length === 0, '此时没有任何直连');
  r.check('身份跨会话保留', (await debug(a)).peerId === da.peerId);
  const c = await openTown(edge, server.url, { name: '丙' });
  await until(c, hasWorld, TITLE);
  r.check('全新无缓存窗口 C 从甲拉取完整历史', true);

  // 走出边界：滞回区内不切换，越过后切换
  const setX = (w, x) => w.page.evaluate((v) => { const t = window.__town; t.self.pos.x = v; t.self.pos.z = 0; }, x);
  await setX(a, 34); await sleep(300);
  r.check('滞回缓冲：越界 2m 不切换', (await debug(a)).chunk === '0_0');
  await setX(a, 38); await sleep(300);
  let d = await debug(a);
  r.check('越界 6m 后切换区块坐标', d.chunk === '1_0' && (await a.page.getByTestId('chunk').innerText()).startsWith('1, 0'));
  r.check('仍为 3×3 窗口且旧文档已释放', d.openDocs.length === 9 && !d.openDocs.includes('-1_0'), d.openDocs.join(' '));
  r.check('相邻区块保持连接', d.links.length === 1);
  await a.page.evaluate(() => window.__town.teleport('3_0'));
  await until(a, () => window.__town.debug().chunk === '3_0', null, 5000);
  await until(a, () => window.__town.debug().links.length === 0, null, 20_000);
  const pcs = await a.page.evaluate(() => window.__openPcs());
  r.check('离开 3×3 后旧连接关闭、无泄漏', remotes(await debug(a)) === 0 && pcs === 0, `仍处于 connected 的 RTCPeerConnection：${pcs}`);
  r.check('没有残留的 RTCPeerConnection', pcs === 0);
  await sleep(5200);
  await a.page.evaluate(() => window.__town.teleport('0_0'));
  await until(a, () => window.__town.debug().links.length === 1 && window.__town.debug().actors.some((x) => !x.id.startsWith(window.__town.peerId.slice(0, 24))), null, 15_000).catch(async (err) => { const [x, y] = await Promise.all([debug(a), debug(c)]); r.info(`重连现场 ${JSON.stringify([x, y].map((s) => ({ chunk: s.chunk, links: s.links, near: s.actors.length, natBlocked: s.state.network.natBlocked, rejected: s.state.network.rejected, relays: s.state.network.relays.filter((z) => z.alive).length })))}`); throw err; });
  r.check('传回广场后重新直连并互见', true);
  const bad = [...a.logs, ...b.logs, ...c.logs].filter((l) => /^(pageerror|error)/.test(l) && !/WebSocket|ERR_/.test(l));
  r.check('无运行时错误', bad.length === 0, bad.slice(0, 3).join(' | '));
} catch (e) { r.check('流程异常', false, e.message.split('\n')[0]); } finally {
  r.end(); await Promise.all([chrome.close(), edge.close()]); server.close();
}
