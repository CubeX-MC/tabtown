// v1.4 验收：方块地块、标签、画板触屏、音符盒联网、图灵真题、绕路，以及 WebRTC 防泄露下的提示。
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { connectResident, createReport, debug, frameStats, launch, mockLlm, openTown, OUTPUT, serveDist, sleep, until } from './harness.mjs';
const only = process.argv[2];
const r = createReport(`v1.4：共建广场${only ? `（${only}）` : ''}`);
const [server, chrome, edge] = await Promise.all([serveDist(), launch(), launch('edge')]);
const state = async (w) => (await debug(w)).state;
const shot = (w, name) => w.page.screenshot({ path: `${OUTPUT}/v14-${name}.png` });
const stand = (w, x, z) => w.page.evaluate(([px, pz]) => { const { self } = window.__town; self.pos.x = px; self.pos.z = pz; }, [x, z]);
const solids = (w, chunk) => w.page.evaluate((k) => [...(window.__town.mason.plotAt(k).cells)].filter(Boolean).length, chunk);
const pair = async () => {
  const [a, b] = await Promise.all([openTown(chrome, server.url, { name: '甲' }), openTown(edge, server.url, { name: '乙' })]);
  for (const w of [a, b]) { await until(w, () => window.__town.debug().links.length === 1, null, 30_000); await w.page.getByRole('button', { name: '知道了' }).click(); }
  return [a, b];
};

const voxels = async () => {
  const [a, b] = await pair();
  await stand(a, 19, 7); await stand(b, 15, 7); await sleep(900);
  await a.page.keyboard.press('KeyV'); // 默认是固定视角箱庭，下面的取景按 3D 跟随视角写
  await a.page.keyboard.press('KeyB');
  const bench = a.page.getByRole('button', { name: '长椅', exact: true });
  const tab = (name) => a.page.getByRole('tab', { name, exact: true });
  await bench.click(); await tab('地块方块').click(); await sleep(400);
  r.check('切到方块页后长椅按钮收起', await bench.count() === 0 && await tab('地块方块').getAttribute('aria-selected') === 'true' && await tab('小镇物件').getAttribute('aria-selected') === 'false');
  // 镜头转到从北往南看：地块在画面里
  await a.page.mouse.move(900, 420); await a.page.mouse.down(); await a.page.mouse.move(900 - (Math.PI * 0.75) / 0.006, 420, { steps: 12 }); // 默认朝向是 45°，转到 180° await a.page.mouse.up(); await sleep(900);
  await shot(a, 'plot-empty');
  await a.page.getByRole('button', { name: '红砖' }).click();
  await a.page.mouse.move(470, 320); await a.page.mouse.down(); await a.page.mouse.move(690, 262, { steps: 24 }); // 顺着地块近边的走向拖 await a.page.mouse.up(); await sleep(1600);
  const dragged = await solids(a, '0_0');
  r.check('拖动连搭成片，不会越叠越高', dragged >= 3 && await a.page.evaluate(() => window.__town.mason.plotAt('0_0').cells.slice(256).every((c) => !c)), `${dragged} 格`);
  const writes = (await a.page.evaluate(() => window.__town.debug().state.blocks));
  r.check('建材随搭建扣除', writes < 256 + 64, `剩 ${writes}`);
  await a.page.mouse.move(690, 262); await a.page.mouse.down(); await sleep(1000); await a.page.mouse.up(); await sleep(1500);
  r.check('按住往外叠', (await solids(a, '0_0')) >= dragged + 3, `${await solids(a, '0_0')} 格`);
  await until(b, (n) => [...window.__town.mason.plotAt('0_0').cells].filter(Boolean).length === n, await solids(a, '0_0'), 8000);
  r.check('方块同步到邻居', true);
  await a.page.getByRole('button', { name: '铺满' }).click(); await a.page.getByRole('button', { name: '草皮' }).click();
  const before = await solids(a, '0_0'); await a.page.mouse.click(440, 220); await sleep(1500);
  r.check('一次铺满相连的一面，至多 64 格', (await solids(a, '0_0')) - before > 20 && (await solids(a, '0_0')) - before <= 64, `+${(await solids(a, '0_0')) - before}`);
  // 标签
  const cell = await a.page.evaluate(() => { const { cells } = window.__town.mason.plotAt('0_0'); const i = cells.findIndex(Boolean); return { x: i & 15, z: (i >> 4) & 15, y: (i >> 8) & 15 }; });
  r.check('写上标签', (await a.page.evaluate((c) => window.__town.mason.tag('0_0', c, '茶馆地基'), cell)) === null);
  await until(b, () => window.__town.mason.plotAt('0_0').tags.some((t) => t.text === '茶馆地基'), null, 8000);
  r.check('标签同步到邻居', true); await shot(a, 'plot-built'); await shot(b, 'plot-neighbor');
  const llm = await mockLlm('那是茶馆的地基。'); await connectResident(a, llm);
  await until(a, () => window.__town.debug().actors.some((x) => x.kind === 'agent'), null, 15_000);
  await a.page.evaluate(() => { const t = window.__town; const n = t.debug().actors.find((x) => x.kind === 'agent'); t.self.pos.x = n.pos.x + 1; t.self.pos.z = n.pos.z; t.say(`${n.name}，那边在盖什么？`, 'proximity'); });
  await until(a, () => window.__town.debug().state.chat.some((c) => c.kind === 'agent'), null, 20_000);
  r.check('接了模型的居民读得到方块标签', llm.prompts.some((p) => p.includes('茶馆地基'))); llm.close();
  // 走不进墙里
  const wall = await b.page.evaluate(() => { const { cells } = window.__town.mason.plotAt('0_0'); const i = cells.findIndex(Boolean); return { x: 11 + (i & 15) + 0.5, z: 10 + ((i >> 4) & 15) + 0.5 }; });
  await stand(b, wall.x, wall.z - 2.5); await b.page.keyboard.down('KeyS'); await sleep(200); await b.page.keyboard.up('KeyS');
  await b.page.evaluate((w) => window.__town.moveTo(w), wall); await sleep(1800);
  const at = (await debug(b)).actors.find((x) => x.name === '乙').pos;
  r.check('方块挡得住人', Math.max(Math.abs(at.x - wall.x), Math.abs(at.z - wall.z)) > 0.5, `${at.x.toFixed(2)},${at.z.toFixed(2)} 对 ${wall.x},${wall.z}`);
  // 荒野区块同样有地块
  await Promise.all([a, b].map((w) => w.page.evaluate(() => window.__town.teleport('1_0')))); await until(a, () => window.__town.debug().chunk === '1_0'); await until(b, () => window.__town.debug().chunk === '1_0'); await sleep(2500);
  const wild = await a.page.evaluate(async () => {
    const t = window.__town; t.debug(); const s = document.querySelector('.build') ? null : 'closed';
    for (let x = 34; x < 94; x += 1) for (let z = -30; z < 30; z += 1) { t.self.pos.x = x - 3; t.self.pos.z = z - 3; const p = t.mason.stackAt(x + 0.5, z + 0.5); if (p === null) return { x, z }; if (!/木框|东西/.test(p)) return { p, x, z, s }; }
    return null;
  });
  await until(b, () => [...window.__town.mason.plotAt('1_0').cells].some(Boolean), null, 8000);
  r.check('荒野街区也能搭，并同步', !!wild, JSON.stringify(wild)); await sleep(500); await shot(a, 'plot-wild');
  await b.page.reload(); await b.page.waitForFunction(() => window.__town, null, { timeout: 20_000 });
  await until(b, () => [...window.__town.mason.plotAt('0_0').cells].filter(Boolean).length > 20, null, 10_000); r.check('刷新后方块仍在', true);
  return [a, b];
};

const square = async () => {
  const [a, b] = await pair();
  // 音符盒
  const spot = await a.page.evaluate(async () => { const t = window.__town; const probe = []; for (let x = -26; x < 27; x += 1) for (let z = -26; z < 27; z += 1) probe.push([x, z]); for (const [x, z] of probe) { t.self.pos.x = x; t.self.pos.z = z; if (!/走到/.test(t.playMelody([0]) ?? '')) return { x, z }; } return null; });
  await stand(a, spot.x + 2, spot.z + 3); await stand(b, spot.x + 6, spot.z + 6); await sleep(8500);
  r.check('在广场奏响旋律', (await a.page.evaluate(() => window.__town.playMelody([0, 2, 3, 4]))) === null);
  await until(b, () => /奏响了一段旋律/.test(window.__town.debug().state.toast ?? ''), null, 4000); r.check('附近的人听到并得知是谁', (await state(b)).toast.includes('甲'), (await state(b)).toast);
  // 图灵真题：默认不同意
  await stand(a, 2, 9); await stand(b, 4, 9); await sleep(800);
  await a.page.evaluate(() => window.__town.say('这句话没有同意出题哦', 'proximity')); await sleep(600);
  await a.page.evaluate(() => window.__town.debug()); await stand(a, 2, 9);
  const stall = async (w) => { for (let i = 0; i < 60; i += 1) { const near = await state(w); if (near.nearby === 'turing') return true; const { x, z } = STALL_PATH[i % STALL_PATH.length]; await stand(w, x, z); await sleep(300); } return false; };
  const STALL_PATH = Array.from({ length: 49 }, (_, i) => ({ x: -12 + (i % 7) * 4, z: -12 + Math.floor(i / 7) * 4 }));
  if (r.check('走到图灵摊位', await stall(a)), (await state(a)).nearby === 'turing') {
    await a.page.keyboard.press('KeyE'); await a.page.getByLabel('我接下来的公开发言可以匿名出题').check(); await shot(a, 'turing'); await a.page.getByRole('button', { name: '关闭', exact: true }).click();
  }
  await stand(a, 2, 9); await sleep(800); await a.page.evaluate(() => window.__town.say('刚才烤红薯烫到舌头了', 'proximity'));
  await until(b, () => window.__town.quizCards().length > 0, null, 4000).catch(() => {});
  const cards = await b.page.evaluate(() => window.__town.quizCards());
  r.check('只有同意后的发言进入题库', cards.length === 1 && cards[0].clue === '刚才烤红薯烫到舌头了' && cards[0].truth === 'human', JSON.stringify(cards.map((c) => c.clue)));
  // 点击移动绕过喷泉
  await stand(a, 0, 8); await sleep(300); await a.page.evaluate(() => window.__town.moveTo({ x: 0, z: -8 }));
  await until(a, () => Math.hypot(window.__town.self.pos.x, window.__town.self.pos.z + 8) < 0.6, null, 12_000).then(() => r.check('点击喷泉对面会绕过去', true), () => r.check('点击喷泉对面会绕过去', false));
  await stand(a, 0, 9); await sleep(1500); await shot(a, 'fountain');
  const f = await frameStats(a, 4000); r.check('水面、树叶与方块齐上仍保持 60 FPS', f.fps >= 58, JSON.stringify(f));
  return [a, b];
};

const touch = async () => {
  const w = await openTown(chrome, server.url, { name: '触屏', viewport: { width: 412, height: 860 }, device: { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } });
  await w.page.getByRole('button', { name: '知道了' }).click();
  await stand(w, 19, 7); await sleep(900); await w.page.getByRole('button', { name: '建造', exact: true }).click(); await w.page.getByRole('tab', { name: '地块方块', exact: true }).click(); await w.page.getByRole('button', { name: '像素画板' }).click();
  const box = await w.page.locator('.pixel-grid').boundingBox(); const cdp = await w.ctx.newCDPSession(w.page);
  const at = (i) => ({ x: box.x + (box.width / 16) * (i + 0.5), y: box.y + (box.height / 16) * 4.5 });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at(2)] });
  for (let i = 3; i < 10; i += 1) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [at(i)] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const painted = await w.page.locator('.pixel-cell:not(.empty)').count(); r.check('触屏拖动连续上色', painted >= 7, `${painted} 格`);
  await w.page.locator('.pixel-cell').nth(200).focus(); await w.page.keyboard.press('ArrowDown'); await w.page.keyboard.press('Space');
  r.check('键盘移动并上色', (await w.page.locator('.pixel-cell').nth(216).getAttribute('class')) === 'pixel-cell'); await shot(w, 'touch-pixel');
  await w.page.getByRole('button', { name: /立到地块墙上/ }).click(); await until(w, () => [...window.__town.mason.plotAt('0_0').cells].filter(Boolean).length > 6, null, 4000); r.check('像素画立上墙', true);
  await w.page.getByRole('button', { name: '关闭', exact: true }).click(); await sleep(600); await shot(w, 'touch-town');
  return [w];
};

/** 真实的浏览器隐私设置，而不是模拟：写进 Edge 的用户配置 */
const privacy = async () => {
  const dir = mkdtempSync(join(tmpdir(), 'town-privacy-')); mkdirSync(join(dir, 'Default'), { recursive: true });
  writeFileSync(join(dir, 'Default/Preferences'), JSON.stringify({ webrtc: { ip_handling_policy: 'disable_non_proxied_udp', multiple_routes_enabled: false, nonproxied_udp_enabled: false } }));
  const ctx = await chromium.launchPersistentContext(dir, { channel: 'msedge', headless: true, viewport: { width: 1280, height: 760 } });
  const shielded = await openTown(null, server.url, { name: '防泄露', context: ctx });
  const normal = await openTown(chrome, server.url, { name: '普通' });
  await shielded.page.getByText('严格的 WebRTC 防泄露').waitFor({ timeout: 15_000 }); r.check('开了防泄露的一方得知原因', true);
  await shielded.page.getByRole('button', { name: '知道了' }).click(); // 新手引导盖着状态栏
  await shielded.page.getByRole('button', { name: '怎么解决' }).click(); await shielded.page.getByText('浏览器不允许小镇直连').waitFor(); await shot(shielded, 'privacy-self');
  await normal.page.getByText('你这边没有发现问题').waitFor({ timeout: 80_000 }).then(() => r.check('另一方不再被说成网络受限', true), async () => r.check('另一方不再被说成网络受限', false, JSON.stringify((await state(normal)).network)));
  r.check('两边都没有“网络受限”字样', !(await normal.page.locator('.status').innerText()).includes('网络受限') && !(await shielded.page.locator('.status').innerText()).includes('网络受限')); await shot(normal, 'privacy-other');
  await ctx.close(); await until(normal, () => window.__town.debug().state.network.trouble === 'none', null, 100_000).then(() => r.check('对方离开后提示消失', true), () => r.check('对方离开后提示消失', false));
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  return [normal];
};

const PARTS = { voxels, square, touch, privacy };
try {
  for (const [name, run] of Object.entries(PARTS)) {
    if (only && only !== name) continue;
    r.info(`-- ${name}`);
    const windows = await run(); const bad = windows.flatMap((w) => w.logs).filter((l) => /^pageerror|shader|WebGL.*error/i.test(l));
    r.check('无未捕获异常', bad.length === 0, bad.slice(0, 3).join(' | ')); await Promise.all(windows.map((w) => w.ctx.close()));
  }
} catch (e) { for (const w of [chrome, edge].flatMap((x) => x.contexts()).flatMap((x) => x.pages())) await w.screenshot({ path: `${OUTPUT}/v14-failure.png` }).catch(() => {}); r.check('流程异常', false, e.stack.split('\n').filter((l) => /Error|v14\.mjs/.test(l)).slice(0, 4).join(' ')); } finally {
  r.end(); await Promise.all([chrome.close(), edge.close()]); server.close();
}
