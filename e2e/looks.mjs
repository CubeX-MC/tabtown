// 把 16 种 MBTI 外观排成一排拍下来，供人工检查。用法：node e2e/looks.mjs
import { join } from 'node:path';
import { launch, openTown, OUTPUT, serveDist, sleep } from './harness.mjs';
const site = await serveDist(); const browser = await launch();
const w = await openTown(browser, site.url, { name: '模特', viewport: { width: 1100, height: 700 }, init: () => localStorage.setItem('tabtown-onboarded-v2', '1') });
await sleep(1500);
await w.page.evaluate(() => { Object.assign(window.__town.self.pos, { x: 0, z: 10 }); window.__town.clock.seconds = () => 200; });
await w.page.mouse.move(550, 350); for (let i = 0; i < 6; i += 1) await w.page.mouse.wheel(0, -160);
const shots = [];
for (let i = 0; i < 16; i += 1) {
  await w.page.evaluate((n) => { const t = window.__town; t.self.rotY = n % 2 ? 0.5 : -0.4; return t.updateProfile({ avatarSeed: 10_000_000 + n * 1_000_000 + n * 77 }); }, i);
  await sleep(650);
  const path = join(OUTPUT, `look-${i}.png`);
  await w.page.screenshot({ path, clip: { x: 430, y: 170, width: 240, height: 330 } }); shots.push(path);
}
await browser.close(); site.close();
