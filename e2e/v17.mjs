// 多语言验收：自动识别浏览器语言、手动切换，英文界面里不残留中文。用法：node e2e/v17.mjs
import { join } from 'node:path';
import { createReport, launch, OUTPUT, serveDist, sleep } from './harness.mjs';

const site = await serveDist();
const report = createReport('v1.7：多语言');
const browser = await launch();
const HAN = /[\u3001-\u303f\u4e00-\u9fff\uff01-\uff5e]/;
const open = async (locale) => {
  const ctx = await browser.newContext({ locale, viewport: { width: 1280, height: 760 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(site.url);
  await page.waitForFunction(() => window.__town, null, { timeout: 30_000 });
  await sleep(1500);
  return { page, ctx, errors };
};
/** 可见文字与无障碍标签里的中文；语言名“简体中文”本来就该是中文 */
const leftovers = (page) => page.evaluate(() => [...document.querySelectorAll('.hud, .hud *')].flatMap((el) => [
  ...[...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent), el.title, el.getAttribute('aria-label'), el.getAttribute('placeholder')]).filter(Boolean)).then((all) => [...new Set(all.filter((s) => HAN.test(s) && s !== '简体中文'))]);

try {
  const zh = await open('zh-TW');
  report.check('中文浏览器进来是中文', await zh.page.getByRole('button', { name: '设置' }).count() === 1);
  await zh.ctx.close();
  const { page, ctx, errors } = await open('fr-FR');
  report.check('其他语言进来是英文', await page.getByRole('button', { name: 'Settings' }).count() === 1 && await page.evaluate(() => document.documentElement.lang) === 'en');
  await page.screenshot({ path: join(OUTPUT, 'v17-welcome.png') });
  await page.getByRole('button', { name: 'Got it' }).click();
  const left = new Set(await leftovers(page));
  const look = async (name) => { await sleep(350); (await leftovers(page)).forEach((s) => left.add(`${name}: ${s}`)); await page.screenshot({ path: join(OUTPUT, `v17-${name}.png`) }); };
  await page.getByRole('button', { name: 'Settings' }).click();
  for (const tab of await page.locator('.tabs button').allInnerTexts()) { await page.locator('.tabs').getByRole('button', { name: tab, exact: true }).click(); await look(`settings-${tab.split(' ')[0].toLowerCase()}`); }
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Promises', exact: true }).click(); await look('promises'); await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /TabTown/ }).click();
  await page.getByRole('button', { name: 'Debug', exact: true }).click(); await look('debug'); await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Debug', exact: true }).click();
  const seen = new Set();
  for (const [kind, x, z] of [['bell', -8.5, 9.6], ['portal', 0, -16.5], ['library', -16.5, -9], ['turing', -8.5, -5.5], ['bulletin', 7, -7], ['notebox', 10, 8]]) {
    await page.evaluate(([px, pz]) => { window.__town.body.reset(); Object.assign(window.__town.self.pos, { x: px, z: pz }); }, [x, z]);
    if (!await page.waitForFunction((k) => window.__town.debug().state.nearby === k, kind, { timeout: 5000 }).catch(() => null)) continue;
    seen.add(kind); await page.keyboard.press('e'); await look(kind); await page.keyboard.press('Escape');
  }
  report.check('六种设施的面板都看过', seen.size === 6, [...seen].join('、'));
  await page.getByRole('button', { name: 'Build' }).click(); await look('build');
  await page.getByRole('tab', { name: 'Plot Blocks', exact: true }).click(); await look('blocks');
  await page.keyboard.press('Escape');
  await page.keyboard.press('x'); await look('poses'); await page.keyboard.press('Escape');
  report.check('英文界面没有残留中文', left.size === 0, [...left].slice(0, 12).join(' | '));
  // 上面为了看“调试”展开过状态卡，量宽高前收起来
  await page.getByRole('button', { name: /TabTown/ }).click(); await sleep(350);
  const wide = await page.evaluate(() => [...document.querySelectorAll('.toolbar, .status')].map((el) => el.getBoundingClientRect()).every((r) => r.right <= innerWidth && r.height < 90));
  report.check('英文工具栏没有撑破', wide);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.locator('.tabs').getByRole('button', { name: 'View & controls' }).click();
  await page.getByRole('radio', { name: '简体中文' }).click();
  await page.waitForFunction(() => document.documentElement.lang === 'zh-CN' && window.__town, null, { timeout: 20_000 });
  report.check('手动切换后记住选择', await page.getByRole('button', { name: '设置' }).count() === 1);
  report.check('没有报错', !errors.length, errors.join(' | '));
  await ctx.close();
} finally {
  report.end();
  await browser.close();
  site.close();
}
