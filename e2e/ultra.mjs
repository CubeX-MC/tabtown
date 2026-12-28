// 超高画质与手机布局复查：帧率、第一人称、分身拍照。用法：node e2e/ultra.mjs
import { join } from 'node:path';
import { createReport, frameStats, launch, openTown, OUTPUT, serveDist, sleep } from './harness.mjs';
const site = await serveDist(); const browser = await launch(); const report = createReport('超高画质与手机布局');
try {
  const w = await openTown(browser, site.url, { name: '甲', viewport: { width: 1600, height: 900 }, init: () => { localStorage.setItem('tabtown-quality', 'ultra'); localStorage.setItem('tabtown-controls', 'mc'); localStorage.setItem('tabtown-onboarded-v2', '1'); } });
  await w.page.evaluate(() => { const c = window.__town.clock; c.seconds = () => 90; c.weather = () => 'sunny'; Object.assign(window.__town.self.pos, { x: 3, z: 10 }); });
  await w.page.evaluate(() => window.__town.body.strike('dance')); await sleep(3000);
  const third = await frameStats(w, 2500); report.check('超高画质第三人称 60 帧', third.fps >= 59 && third.p95 < 18, JSON.stringify(third));
  await w.page.screenshot({ path: join(OUTPUT, 'ultra-third.png') });
  await w.page.evaluate(() => window.__town.body.reset()); await w.page.keyboard.press('v'); await sleep(900);
  const first = await frameStats(w, 2500); report.check('超高画质第一人称 60 帧', first.fps >= 59 && first.p95 < 18, JSON.stringify(first));
  await w.page.screenshot({ path: join(OUTPUT, 'ultra-first.png') });
  report.check('着色器没有警告', !w.logs.some((l) => l.includes('X3595')));
  report.info(`控制台：${w.logs.filter((l) => /^(pageerror|error|warn)/.test(l) && !/WebSocket|ERR_/.test(l)).slice(0, 4).join(' | ').slice(0, 600)}`);
  await w.ctx.close();
  const ctx = await browser.newContext({ locale: 'en-US', viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true }); const page = await ctx.newPage();
  await page.goto(site.url); await page.waitForFunction(() => window.__town); await sleep(2000); await page.screenshot({ path: join(OUTPUT, 'mobile-welcome.png') });
  await page.getByRole('button', { name: 'Got it' }).tap(); await page.getByRole('button', { name: 'Poses' }).tap(); await sleep(500); await page.screenshot({ path: join(OUTPUT, 'mobile-poses.png') });
  await page.keyboard.press('Escape'); await page.getByRole('button', { name: 'Settings' }).tap(); await sleep(400); await page.screenshot({ path: join(OUTPUT, 'mobile-settings.png') });
  const clash = await page.evaluate(() => { const box = (s) => document.querySelector(s).getBoundingClientRect(); const a = box('.touch-actions'); return [box('.joystick'), box('.chat')].some((b) => !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom)); });
  report.check('手机上按钮与摇杆、聊天框不重叠', !clash);
} finally { report.end(); await browser.close(); site.close(); }
