// Recipe book: browse every way to make an item, walk to a station, auto-fill the grid, chain intermediates, load the stove.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createReport, launch, openTown, OUTPUT, serveDist, sleep, until } from './harness.mjs';
import { signaling } from './local-signaling.mjs';

const report = createReport('Recipe book E2E');
mkdirSync(OUTPUT, { recursive: true });
const discovery = await signaling();
let server;
let browser;
const countOf = (w, id) => w.page.evaluate((itemId) => window.__town.debug().state.inventory.slots
  .reduce((n, s) => n + (s?.kind === 'item' && s.itemId === itemId ? s.qty : 0), 0), id);
const shot = (w, name) => w.page.screenshot({ path: join(OUTPUT, `recipe-book-${name}.png`) });
const stand = (w, catalogId, dx = 0, dz = 1.8) => w.page.evaluate(([id, x, z]) => {
  const a = window.__town.debug().state.artifacts.find((v) => v.catalogId === id);
  window.__town.body.reset();
  Object.assign(window.__town.self.pos, { x: a.pos.x + x, z: a.pos.z + z });
  return a.artifactId;
}, [catalogId, dx, dz]);
/** The real 2.5D entry: Tab until the station is highlighted, then F. */
const openStation = async (w, id) => {
  for (let i = 0; i < 12; i += 1) {
    await sleep(260);
    if (await w.page.evaluate((v) => window.__town.debug().state.nearbyId === v, id)) break;
    await w.page.keyboard.press('Tab');
  }
  await w.page.keyboard.press('KeyF');
};

try {
  server = await serveDist();
  browser = await launch('chromium');
  const w = await openTown(browser, server.url, { relays: discovery.relays, name: 'Crafter' });
  const { page } = w;
  const book = page.locator('.recipe-book');
  const tile = (name) => book.locator('.recipe-tile', { hasText: name }).first();
  await page.evaluate(() => { for (const [id, n] of [['herb', 2], ['wool', 2], ['wheat', 4], ['timber', 4]]) window.__town.debugGive(id, n); });

  // 1. Anywhere: E opens the book and lists every way to make bread.
  await page.keyboard.press('KeyE');
  await book.waitFor();
  await tile('热面包').click();
  const ways = await book.locator('.recipe-ways button').allTextContents();
  report.check('bread lists bench, stove and flour routes', ways.length === 3, ways.join(' | '));
  await shot(w, 'backpack');
  await book.locator('input[type=search]').fill('小麦');
  const found = await book.locator('.recipe-tile').allTextContents();
  report.check('search matches ingredients', found.includes('热面包') && found.includes('面粉') && !found.includes('锤子'), found.join(','));
  await page.keyboard.press('Escape');
  report.check('Esc clears the search without closing the book', await book.isVisible() && await book.locator('input[type=search]').inputValue() === '');
  await book.locator('input[type=search]').blur();
  await tile('木箱').click();
  await book.locator('.recipe-ways button', { hasText: '徒手' }).click();
  await book.locator('.recipe-make').click();
  report.check('hand recipe crafts on the spot', await countOf(w, 'crate') === 1 && await countOf(w, 'timber') === 1);

  // 2. Out of reach: the book walks the player to the bench.
  await tile('绷带').click();
  await book.locator('.recipe-ways button').nth(1).click();
  const walk = book.locator('.recipe-walk');
  report.check('offers to walk to the workbench', /工作台/.test(await walk.textContent()), await walk.textContent());
  await walk.click();
  const arrived = await until(w, () => {
    const a = window.__town.debug().state.artifacts.find((v) => v.catalogId === 'craft_workbench');
    const p = window.__town.self.pos;
    return Math.hypot(a.pos.x - p.x, a.pos.z - p.z) < 2.6;
  }, null, 30_000).then(() => true, () => false);
  report.check('arrives within reach of the workbench', arrived);

  // 3. At the bench: pick fills the grid, missing cells are ghosts, one click also makes the cloth.
  const benchId = await stand(w, 'craft_workbench');
  await openStation(w, benchId);
  await book.waitFor();
  await tile('绷带').click();
  await book.locator('.recipe-ways button').nth(1).click();
  const cells = await page.locator('.craft-nine .item-svg').count();
  const ghosts = await page.locator('.craft-nine .ghost').count();
  report.check('grid auto-fills and marks the missing cloth', cells === 3 && ghosts === 1, `${cells} cells, ${ghosts} ghost`);
  const gridBox = await page.locator('.craft-nine').boundingBox();
  const panelBox = await page.locator('.station-panel').boundingBox();
  report.check('the whole grid is visible at the bench', gridBox.y + gridBox.height <= panelBox.y + panelBox.height);
  await shot(w, 'workbench');
  await book.locator('.recipe-make').click();
  await sleep(200);
  report.check('one click makes cloth, then the bandage', await countOf(w, 'bandage') === 1 && await countOf(w, 'wool') === 0);
  await tile('热面包').click();
  await page.keyboard.press('Space');
  await sleep(200);
  report.check('Space crafts the filled grid', await countOf(w, 'bread') === 1 && await countOf(w, 'wheat') === 1);
  await page.keyboard.press('Escape');

  // 4. Stove: one click loads the ingredient and the fuel.
  const stoveId = await stand(w, 'cooking_stove');
  await openStation(w, stoveId);
  await book.waitFor();
  await tile('热面包').click();
  await shot(w, 'stove');
  await book.locator('.recipe-make').click();
  await sleep(300);
  report.check('stove takes wheat and fuel together', await countOf(w, 'wheat') === 0 && await countOf(w, 'timber') === 0);
  await page.keyboard.press('Escape');

  // 5. Phone layout has no horizontal overflow.
  await page.setViewportSize({ width: 390, height: 780 });
  await page.locator('.hotbar-craft-btn').click();
  await book.waitFor();
  await tile('石斧').click();
  await shot(w, 'phone');
  const box = await book.boundingBox();
  report.check('fits a phone', box.x >= 0 && box.x + box.width <= 390 && await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), JSON.stringify(box));
  const walkBox = await walk.boundingBox();
  const searchBox = await book.locator('input[type=search]').boundingBox();
  report.check('phone: action button is not covered', walkBox.y + walkBox.height <= searchBox.y, JSON.stringify({ walkBox, searchBox }));
  const bad = w.logs.filter((l) => /pageerror|Unhandled|Error/i.test(l) && !/React DevTools/i.test(l));
  report.check('no page errors', bad.length === 0, bad.slice(0, 3).join(' | '));
} finally {
  await browser?.close().catch(() => {});
  await server?.close();
  await discovery?.close?.();
  report.end();
}
