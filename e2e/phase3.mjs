// Phase 3 验收：居民自动活跃并对话、AFK 托管与摘要、Mesh 透视、Tier 3 本机桥接、Tier 1 优雅降级。
import { createServer } from 'node:http';
import { createReport, debug, frameStats, launch, openTown, OUTPUT, serveDist, sleep, until, untilKv } from './harness.mjs';
const r = createReport('Phase 3：共生智能体');
// 模拟本机 OpenAI 兼容服务
const llm = createServer((req, res) => {
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'content-type': 'application/json' };
  if (req.method === 'OPTIONS') return res.writeHead(204, cors).end();
  req.resume().on('end', () => res.writeHead(200, cors).end(JSON.stringify(req.url.endsWith('/models') ? { data: [] } : { choices: [{ message: { content: '<think>略</think>“桥接模型在此。”' } }] })));
});
await new Promise((ok) => llm.listen(0, '127.0.0.1', ok));
const [server, chrome, edge] = await Promise.all([serveDist(), launch(), launch('edge')]);
try {
  const downloads = [];
  const a = await openTown(chrome, server.url, { name: '甲' });
  a.page.on('request', (q) => { if (/huggingface|raw\.github|\.wasm/.test(q.url())) downloads.push(q.url()); });
  await until(a, () => window.__town.debug().actors.some((x) => x.kind === 'agent'), null, 5000);
  r.check('单人打开即有本地智能体居民', true, (await debug(a)).actors.find((x) => x.kind === 'agent').name);
  await until(a, () => window.__town.debug().state.chat.some((c) => c.kind === 'agent'), null, 50_000); // 搭话时机带随机性，实测偶尔要三十多秒
  r.check('居民主动与玩家打招呼', true);
  await sleep(2600);
  await a.page.evaluate(() => { const t = window.__town; const n = t.debug().actors.find((x) => x.kind === 'agent'); t.self.pos.x = n.pos.x + 1.5; t.self.pos.z = n.pos.z; t.say('你是谁？', 'proximity'); });
  await until(a, () => { const c = window.__town.debug().state.chat; const i = c.findLastIndex((m) => m.text === '你是谁？'); return c.slice(i + 1).some((m) => m.kind === 'agent'); }, null, 12_000);
  r.check('居民回应玩家提问', true, (await debug(a)).state.chat.at(-1).text);
  const f = await frameStats(a, 3000);
  r.check('智能体运行时主线程不掉帧', f.fps >= 58, JSON.stringify(f));
  r.check('首屏未下载任何模型权重', downloads.length === 0);

  const b = await openTown(edge, server.url, { name: '乙' });
  await until(b, () => window.__town.debug().links.length === 1);
  await a.page.evaluate(() => window.__town.post('notes', { title: '周末市集', body: '来喷泉边摆摊', tags: [] }));
  await a.page.evaluate(() => { const t = window.__town; t.self.pos.x = 3; t.self.pos.z = 7; });
  await b.page.evaluate(() => { const t = window.__town; t.self.pos.x = 5; t.self.pos.z = 7; });
  const from = (await debug(b)).actors.find((x) => x.name === '乙').pos;
  await b.page.getByRole('button', { name: '托管给分身' }).click();
  await until(a, () => window.__town.debug().actors.some((x) => x.name === '乙' && x.kind === 'hybrid_afk'));
  await until(a, () => window.__town.debug().state.chat.some((c) => c.kind === 'hybrid_afk'), null, 50_000); // 噪音预算可能让它先安静观察一阵
  r.check('分身主动与其他窗口的角色对话', true, (await debug(a)).state.chat.find((c) => c.kind === 'hybrid_afk').text);
  await a.page.evaluate(() => window.__town.say('乙，现在几点了？', 'proximity'));
  await a.page.keyboard.press('Tab');
  await until(b, () => { const me = window.__town.self.pos; return Math.hypot(me.x - 8.5, me.z + 8.5) < 4; }, null, 45_000);
  // 走近不等于读完：等分身确实把这条留言记进记忆（记忆延迟数秒落盘）
  const memoryKey = `memory:${(await debug(b)).peerId.slice(0, 24)}:self`;
  await untilKv(b, memoryKey, (list) => list?.some((e) => e.kind === 'read' && e.text.includes('周末市集')), 60_000);
  r.check('分身走到公告板阅读留言', true);
  await a.page.screenshot({ path: `${OUTPUT}/phase3-mesh.png` });
  const to = (await debug(b)).actors.find((x) => x.name === '乙').pos;
  r.check('分身自主移动', Math.hypot(from.x - to.x, from.z - to.z) > 2, `位移 ${Math.hypot(from.x - to.x, from.z - to.z).toFixed(1)}m`);
  await b.page.getByRole('button', { name: '收回控制' }).click();
  await b.page.getByRole('heading', { name: '分身见闻明信片' }).waitFor({ timeout: 5000 });
  await b.page.getByText('完整经历').click();
  const lines = await b.page.locator('.summary li').allInnerTexts();
  r.check('摘要准确列出对话与阅读', lines.some((l) => l.includes('甲')) && lines.some((l) => l.includes('周末市集')), lines.join(' / '));
  await b.page.screenshot({ path: `${OUTPUT}/phase3-summary.png` });

  await a.page.evaluate((port) => window.__town.setEngine({ tier: 3, backend: 'bridge', baseUrl: `http://127.0.0.1:${port}/v1`, model: 'mock' }), llm.address().port);
  await until(a, () => { const e = window.__town.debug().state.engine; return e.tier === 3 && e.state === 'ready'; });
  await sleep(2600);
  await a.page.evaluate(() => { const t = window.__town; const n = t.debug().actors.find((x) => x.kind === 'agent' && x.id.startsWith(t.peerId.slice(0, 24))); t.self.pos.x = n.pos.x + 1; t.self.pos.z = n.pos.z; t.say(`${n.name}，聊聊天气`, 'proximity'); });
  await until(a, () => window.__town.debug().state.chat.some((c) => c.text === '桥接模型在此。'), null, 15_000);
  r.check('Tier 3 本机桥接驱动居民发言', true);
  await a.page.evaluate(() => window.__town.setEngine({ tier: 3, backend: 'bridge', baseUrl: 'https://evil.example/v1', model: 'x' }));
  await until(a, () => window.__town.debug().state.engine.state === 'error');
  r.check('拒绝非本机地址并降级到 Tier 0', (await debug(a)).state.engine.tier === 0, (await debug(a)).state.engine.message);
  // 阻断权重下载，验证 Tier 1 失败路径（不下载 GB 级文件）
  await a.ctx.route(/huggingface|githubusercontent/, (route) => route.abort());
  await a.page.evaluate(() => window.__town.setEngine({ tier: 1, backend: 'webllm', modelId: 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC' }));
  await until(a, () => { const e = window.__town.debug().state.engine; return e.tier === 0 && e.state === 'error' && !/本机地址/.test(e.message); }, null, 25_000);
  r.check('Tier 1 加载失败时优雅降级', true, (await debug(a)).state.engine.message.slice(0, 80));
  const bad = [...a.logs, ...b.logs].filter((l) => /^pageerror/.test(l));
  r.check('无未捕获异常', bad.length === 0, bad.slice(0, 3).join(' | '));
} catch (e) { r.check('流程异常', false, e.message.split('\n')[0]); } finally {
  r.end(); await Promise.all([chrome.close(), edge.close()]); server.close(); llm.close();
}
