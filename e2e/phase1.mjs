// Phase 1 验收：两个不同浏览器、零后端、公共中介撮合，5 秒内互见；移动与聊天同步；60 FPS。
import { createReport, debug, frameStats, launch, openTown, OUTPUT, serveDist, sleep, until } from './harness.mjs';
const r = createReport('Phase 1：纯静态 P2P 联机');
const [server, chrome, edge] = await Promise.all([serveDist(), launch(), launch('edge')]);
try {
  const a = await openTown(chrome, server.url, { name: '甲' });
  await sleep(3000);
  const started = Date.now();
  const b = await openTown(edge, server.url, { name: '乙' });
  const sees = (w) => until(w, () => { const d = window.__town.debug(); return d.actors.some((x) => x.id.endsWith(':self') && !x.id.startsWith(d.peerId.slice(0, 24))); }, null, 30_000).then(() => Date.now() - started);
  const [ta, tb] = await Promise.all([sees(a), sees(b)]);
  r.check('5 秒内互相可见（含页面加载）', Math.max(ta, tb) < 5000, `甲看见乙 ${ta}ms，乙看见甲 ${tb}ms`);
  const net = (await debug(a)).state.network;
  r.info(`存活信令源：${net.relays.filter((x) => x.alive).map((x) => x.kind).join(' ')}`);
  r.check('每对节点仅一条直连', (await debug(a)).links.length === 1);
  await until(a, () => window.__town.debug().links[0]?.fast === 'open');
  r.check('不可靠低延迟通道已打开', true);

  const idB = (await debug(b)).peerId.slice(0, 24);
  await b.page.evaluate(() => window.__town.moveTo({ x: 5, z: 6 }));
  await sleep(1800);
  const real = (await debug(b)).actors.find((x) => x.id.startsWith(idB) && x.id.endsWith(':self')).pos;
  const seen = (await debug(a)).actors.find((x) => x.id.startsWith(idB) && x.id.endsWith(':self')).pos;
  r.check('移动同步', Math.hypot(real.x - seen.x, real.z - seen.z) < 0.3, `误差 ${Math.hypot(real.x - seen.x, real.z - seen.z).toFixed(3)}m`);
  await b.page.keyboard.press('Enter');
  await b.page.keyboard.type('你好，邻居！');
  await b.page.keyboard.press('Enter');
  await until(a, () => window.__town.debug().state.chat.some((c) => c.text === '你好，邻居！' && c.name === '乙'));
  r.check('近场聊天与头顶气泡', (await debug(a)).actors.some((x) => x.bubble === '你好，邻居！'));
  await a.page.screenshot({ path: `${OUTPUT}/phase1-a.png` });
  await a.page.keyboard.down('KeyD');
  const [fa, fb] = await Promise.all([frameStats(a), frameStats(b)]);
  await a.page.keyboard.up('KeyD');
  r.check('帧率稳定 60 FPS', fa.fps >= 58 && fb.fps >= 58, `甲 ${JSON.stringify(fa)} 乙 ${JSON.stringify(fb)}`);
  const bad = [...a.logs, ...b.logs].filter((l) => /^(pageerror|error)/.test(l) && !/WebSocket|ERR_/.test(l));
  r.check('无运行时错误', bad.length === 0, bad.slice(0, 3).join(' | '));
  r.info([...new Set([...a.logs, ...b.logs])].slice(0, 8).join('\n      '));
  await b.ctx.close();
  await until(a, (id) => !window.__town.debug().actors.some((x) => x.id.startsWith(id)), idB, 25_000);
  r.check('对方关闭后角色被清理', true);
} catch (e) { r.check('流程异常', false, e.message.split('\n')[0]); } finally {
  r.end(); await Promise.all([chrome.close(), edge.close()]); server.close();
}
