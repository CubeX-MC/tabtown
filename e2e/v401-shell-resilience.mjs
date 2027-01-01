// P7 发布闸门（二）：加载失败、提示、旧标签页和存档读取失败时，都有出路且不丢东西。
import { randomUUID } from 'node:crypto';
import { createReport, debug, launch, openTown, serveDist, sleep, until } from './harness.mjs';

const report = createReport('v4.01 shell resilience');
const server = await serveDist();
const browser = await launch('chromium');
const roomUrl = () => `${server.url}?room=e2e-v401-${randomUUID().slice(0, 8)}`;
const seen = ['tabtown-onboarded-v2', '1'];
const init = `localStorage.setItem(${JSON.stringify(seen[0])}, ${JSON.stringify(seen[1])})`;

const step = async (label, run) => {
  try {
    await run();
  } catch (err) {
    report.check(label, false, err.message.split('\n')[0]);
  }
};

const bootFailure = async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 760 } });
  const page = await ctx.newPage();
  await page.route('**/assets/index-*.js', (route) => route.abort());
  await page.goto(roomUrl());
  await page.waitForSelector('.boot-failed button', { state: 'visible', timeout: 8_000 });
  report.check('主脚本下载失败：启动页说明原因并给出刷新按钮', !(await page.isVisible('.boot-loading')));
  await page.unroute('**/assets/index-*.js');
  await page.click('.boot-failed button');
  await page.waitForFunction(() => window.__town, null, { timeout: 20_000 });
  report.check('网络恢复后点刷新就能进镇', true);
  await ctx.close();
};

const panels = async () => {
  const w = await openTown(browser, roomUrl(), { init });
  const { page } = w;
  await page.route('**/SettingsModal-*.js', (route) => route.abort());
  await page.getByRole('button', { name: '设置', exact: true }).first().click();
  await page.waitForSelector('[data-testid="panel-failure"]', { timeout: 8_000 });
  report.check('面板下载失败：只弹小卡片，小镇还在', await page.isVisible('canvas'));
  await page.unroute('**/SettingsModal-*.js');
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-testid="panel-failure"]', { state: 'detached' });
  await page.getByRole('button', { name: '设置', exact: true }).first().click();
  await page.locator('[data-testid="panel-failure"]').getByRole('button', { name: '刷新页面' }).click();
  await sleep(500);
  await page.waitForFunction(() => window.__town, null, { timeout: 20_000 });
  await page.getByRole('button', { name: '设置', exact: true }).first().click();
  await page.waitForSelector('dialog[open]', { timeout: 8_000 });
  report.check('失败卡片能用 Esc 关；网络恢复后点刷新，面板能打开', true);
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog[open]', { state: 'detached' });

  await page.route('**/TownMapModal-*.js', async (route) => { await sleep(2_000); await route.continue(); });
  await page.getByRole('button', { name: '地标地图' }).first().click();
  await page.waitForSelector('.lazy-fallback');
  await page.keyboard.press('Escape');
  await sleep(2_800);
  report.check('加载途中按 Esc：加载完也不再弹出', (await page.locator('dialog[open]').count()) === 0 && (await debug(w)).state.panel === 'none');
  await w.ctx.close();
};

const makeCup = (w, name) => w.page.evaluate((label) => {
  const town = window.__town;
  const before = new Set(town.debug().state.artifacts.map((a) => a.artifactId));
  const { x, z } = town.self.pos;
  const err = town.createArtifact({ name: label, stateText: 'idle', accessRule: 'public', portable: true, pos: { x: x + 0.6, y: 0, z } });
  if (err) throw new Error(err);
  return town.debug().state.artifacts.find((a) => !before.has(a.artifactId)).artifactId;
}, name);
const has = async (w, id) => (await debug(w)).state.artifacts.some((a) => a.artifactId === id && !a.dismantled);
const target = async (w, id) => {
  await until(w, (artId) => window.__town.debug().state.nearbyId === artId, id, 6_000);
};

const toastAndDismantle = async () => {
  const w = await openTown(browser, roomUrl(), { init });
  const { page } = w;
  await page.evaluate(() => window.__town.teleport('3_3'));
  await until(w, () => window.__town.debug().chunk === '3_3');
  await sleep(500);
  const cup = await makeCup(w, '撤销杯');
  await target(w, cup);
  await page.keyboard.press('Delete');
  await page.waitForSelector('.toast-action');
  await page.getByRole('button', { name: '设置', exact: true }).first().click();
  await page.waitForSelector('dialog[open]');
  await page.locator('.toast-action').click({ timeout: 1_500 });
  await sleep(3_500);
  report.check('弹窗盖上来后，“撤销”仍然点得到', await has(w, cup));
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog[open]', { state: 'detached' });
  await target(w, cup);
  await page.keyboard.press('Delete');
  await page.waitForSelector('.toast-action');
  await sleep(500);
  await page.reload();
  await page.waitForFunction(() => window.__town, null, { timeout: 20_000 });
  await sleep(4_000);
  report.check('拆除后 0.5 秒刷新，东西不会回来', !(await has(w, cup)));
  await w.ctx.close();
};

const observer = async () => {
  const url = roomUrl();
  const old = await openTown(browser, url, { init });
  await old.page.evaluate(() => {
    const town = window.__town;
    town.debugGive('stone', 3);
    town.dropItem(town.debug().state.inventory.slots.findIndex((s) => s?.itemId === 'stone'), 3);
  });
  const ground = (await debug(old)).state.groundItems.at(-1).id;
  const page = await old.ctx.newPage();
  await page.goto(url);
  await page.getByRole('button', { name: '在此标签页接管角色' }).click({ timeout: 20_000 });
  await until(old, () => window.__town.debug().state.tabLeaseMode === 'observer');
  const denied = await old.page.evaluate((id) => [
    window.__town.pickupGroundItem(id), window.__town.gatherNode('x'), window.__town.damageContainer('x'), window.__town.strikeActor('x'), window.__town.cancelHaul('x'),
  ], ground);
  report.check('被接管的旧标签页捡不走、砸不了东西', denied.every((r) => r === '当前窗口是只读观察者，无法操作'), denied[0]);
  await old.ctx.close();
};

const unreadableSave = async () => {
  const url = roomUrl();
  const w = await openTown(browser, url, { init });
  await w.page.evaluate(() => window.__town.debugGive('stone', 7));
  await sleep(1_500);
  const readSave = () => w.page.evaluate(() => new Promise((ok, no) => {
    const req = indexedDB.open('symbiotic-town', 1);
    req.onerror = () => no(req.error);
    req.onsuccess = () => {
      const store = req.result.transaction('kv').objectStore('kv');
      const all = store.getAllKeys();
      all.onsuccess = () => {
        const key = all.result.find((k) => String(k).startsWith('tabtown-player-v2'));
        const got = IDBObjectStore.prototype.getAll.call(store, IDBKeyRange.only(key));
        got.onsuccess = () => { req.result.close(); ok(got.result[0].inventory.slots.reduce((n, s) => n + (s?.itemId === 'stone' ? s.qty : 0), 0)); };
      };
    };
  }));
  const before = await readSave();
  await w.page.addInitScript(() => {
    Object.keys(localStorage).filter((k) => k.startsWith('tabtown-player-v2')).forEach((k) => localStorage.removeItem(k));
    const native = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function get(key) {
      if (String(key).startsWith('tabtown-player-v2')) throw new DOMException('disk', 'UnknownError');
      return native.call(this, key);
    };
  });
  await w.page.reload();
  await w.page.waitForFunction(() => window.__town, null, { timeout: 20_000 });
  const notice = await w.page.waitForSelector('.toast', { timeout: 6_000 }).then((el) => el.textContent());
  await w.page.evaluate(() => window.__town.debugGive('timber', 1));
  await sleep(1_500);
  const after = await readSave();
  report.check('存档读取失败：有提示，旧存档没被新手背包盖掉', before >= 7 && after === before && notice.includes('本次不会保存'), `${before} → ${after}`);
  await w.ctx.close();
};

await Promise.all([
  step('启动失败页', bootFailure),
  step('面板加载', panels),
  step('提示与拆除', toastAndDismantle),
  step('旧标签页', observer),
  step('存档读取失败', unreadableSave),
]);
await browser.close();
server.close();
report.end();
