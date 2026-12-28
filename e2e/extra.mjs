// 补充验收：NAT 打洞失败提示、跨区热力图（无 WebRTC）、30 个角色同屏帧率。
import { createServer } from 'vite';
import { createReport, debug, frameStats, launch, openTown, OUTPUT, serveDist, sleep, until } from './harness.mjs';
const r = createReport('补充：受限网络、全局热力图与负载');
const [server, chrome, edge, dev] = await Promise.all([serveDist(), launch(), launch('edge'), createServer({ logLevel: 'error', server: { port: 0, host: '127.0.0.1' } }).then((s) => s.listen())]);
try {
  // 只允许中继候选且没有 TURN：信令可达但直连必然失败，等价于对称 NAT
  const blocked = () => { const N = window.RTCPeerConnection; window.RTCPeerConnection = class extends N { constructor(c) { super({ ...c, iceTransportPolicy: 'relay' }); } }; };
  const a = await openTown(chrome, server.url, { name: '受限', init: blocked });
  const b = await openTown(edge, server.url, { name: '远方' });
  const t0 = Date.now();
  await a.page.getByText('没法和别人直连').waitFor({ timeout: 45_000 });
  await b.page.getByText('你这边没有发现问题').waitFor({ timeout: 60_000 }); // 正常的一方不该被说成网络受限
  r.check('正常的一方得知问题在对方', !(await b.page.locator('.status .warn').count()));
  r.check('打洞失败后给出明确提示', true, `${((Date.now() - t0) / 1000).toFixed(0)}s`);
  await a.page.evaluate(() => window.__town.say('单机仍可玩', 'proximity'));
  r.check('受限时本地仍可正常使用', (await debug(a)).state.chat.some((c) => c.text === '单机仍可玩'));
  await b.page.evaluate(() => window.__town.teleport('6_6'));
  await until(a, () => window.__town.debug().state.heatmap.some((h) => h.chunk === '6_6' && h.online >= 1), null, 45_000);
  r.check('热力图显示未直连的远方区块', (await debug(a)).links.length === 0, JSON.stringify((await debug(a)).state.heatmap));
  await Promise.all([a.page.close(), b.page.close()]);

  const w = await openTown(chrome, dev.resolvedUrls.local[0], { name: '压测' });
  await w.page.evaluate(async () => {
    const { actors, createActor } = await import('/src/state/actors.ts'); const { patchTown } = await import('/src/state/useTownStore.ts');
    const list = Array.from({ length: 30 }, (_, i) => createActor({ id: `load:${i}`, ownerPeerId: 'f'.repeat(64), kind: i % 3 ? 'human' : 'agent', name: `居民${i}`, avatarSeed: i * 77, pos: { x: 0, y: 0, z: 0 } }, false));
    list.forEach((x) => { x.anim = 'walk'; x.bubble = `我是第 ${x.name} 位`; actors.set(x.id, x); }); patchTown({ actorIds: [...actors.keys()] });
    setInterval(() => { const t = Date.now(); list.forEach((x, i) => { x.lastSeen = t; x.bubbleUntil = t + 5000; const k = i / 30 * 6.283 + t / 4000; x.interpolator.push({ x: Math.cos(k) * (5 + i % 6), y: 0, z: Math.sin(k) * (5 + i % 6) }, -k, t, t); }); }, 66);
  });
  await sleep(3000);
  const f = await frameStats(w, 5000);
  r.check('30 个远端角色同屏保持 60 FPS', f.fps >= 58, JSON.stringify(f));
  await w.page.screenshot({ path: `${OUTPUT}/extra-load.png` });
  r.check('无未捕获异常', ![...a.logs, ...b.logs, ...w.logs].some((l) => l.startsWith('pageerror')));
} catch (e) { r.check('流程异常', false, e.message.split('\n').slice(0, 2).join(' ')); } finally {
  r.end(); await Promise.all([chrome.close(), edge.close(), dev.close()]); server.close();
}
