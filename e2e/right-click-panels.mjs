// 右键统一互动：3D / 1P 真实右键逐个打开物件面板、浏览器菜单不弹出、Tab 开关连接透视。用法：node e2e/right-click-panels.mjs
import { join } from 'node:path';
import { createReport, launch, openTown, OUTPUT, serveDist, sleep } from './harness.mjs';

const report = createReport('right-click opens panels; Tab opens the connection overlay');
const server = await serveDist();
const browser = await launch('chromium');
// 每个物件右键后应打开的面板，对应 store 里的字段
const TARGETS = [
  ['sv_0_0_upright_piano', 'inspectedArtifactId', '街角立式钢琴'],
  ['sv_0_0_ballot_box', 'inspectedArtifactId', '公投意见箱'],
  ['sv_0_0_espresso_machine', 'inspectedArtifactId', '意式咖啡机'],
  ['sv_0_0_campfire_hearth', 'inspectedArtifactId', '暖炉篝火'],
  ['sv_0_0_garden_bed', 'inspectedArtifactId', '香草花圃'],
  ['sv_0_0_public_chalkboard', 'inspectedArtifactId', '公共黑板'],
  ['sv_0_0_painting_easel', 'inspectedArtifactId', '写生画架'],
  ['sv_0_0_plaza_microphone', 'inspectedArtifactId', '广场麦克风'],
  ['sv_0_0_craft_workbench', 'stationModalId', '工匠工作台'],
  ['sv_0_0_lectern', 'mediaStationId', '讲台'],
  ['world_0_0_portal', 'panel', '传送门'],
  ['world_0_0_board', 'panel', '右键 看公告板'],
];
const CONTROLS = process.argv[2] ?? 'mc';
/** 锁定鼠标时任何移动都会转视角：低头之后光标一直停在这个高度 */
const MOUSE_Y = CONTROLS === 'mc' ? 440 : 360;

const openPanel = (page) => page.evaluate(() => {
  const s = window.__town.debug().state;
  return { inspectedArtifactId: s.inspectedArtifactId, stationModalId: s.stationModalId, mediaStationId: s.mediaStationId, panel: s.panel === 'none' ? null : s.panel, isLocked: s.isLocked };
});
const isOpen = (p) => Boolean(p.inspectedArtifactId || p.stationModalId || p.mediaStationId || p.panel);

const closeAll = async (page) => {
  for (let i = 0; i < 4 && isOpen(await openPanel(page)); i += 1) { await page.keyboard.press('Escape'); await sleep(250); }
};

const lock = async (page, y = MOUSE_Y) => {
  if (CONTROLS !== 'mc' || (await openPanel(page)).isLocked) return;
  for (let i = 0; i < 6 && !(await openPanel(page)).isLocked; i += 1) { await sleep(700); if (!(await openPanel(page)).isLocked) await page.mouse.click(640, y); await sleep(150); }
};

/** 水平转约 90 度：锁定鼠标时移动即转，拖动模式按住左键拖 */
const turn = async (page) => {
  await page.mouse.move(900, MOUSE_Y);
  if (CONTROLS === 'mc') { await lock(page); await page.mouse.move(900, MOUSE_Y); await page.mouse.move(573, MOUSE_Y); await page.mouse.move(246, MOUSE_Y); }
  else { await page.mouse.down(); await page.mouse.move(638, MOUSE_Y, { steps: 4 }); await page.mouse.up(); }
  await sleep(200);
};
/** 背对视线方向站开几步，直到准星提示说的就是它；被别的东西挡住就换个方向 */
const aimAt = async (page, id, title) => {
  for (let side = 0; side < 4; side += 1) {
    for (const r of [1.5, 2, 2.6, 3.4]) for (const slide of [0, 0.35, -0.35]) {
      await page.evaluate(([artifactId, radius, offset]) => {
        const town = window.__town;
        const art = town.debug().state.artifacts.find((a) => a.artifactId === artifactId);
        const [fx, fz] = [Math.sin(town.self.rotY), Math.cos(town.self.rotY)];
        town.body.reset();
        Object.assign(town.self.pos, { x: art.pos.x - fx * radius + fz * offset, z: art.pos.z - fz * radius - fx * offset });
      }, [id, r, slide]);
      await sleep(120);
      const hint = await page.evaluate(() => document.querySelector('.crosshair-hint:not(.muted)')?.textContent ?? '');
      if (hint.startsWith(title) && hint.includes('右键')) return hint;
    }
    await turn(page);
  }
  return null;
};

try {
  const w = await openTown(browser, server.url, {
    name: 'RightClicker', viewport: { width: 1280, height: 720 },
    init: `localStorage.setItem('tabtown-controls', '${CONTROLS}'); localStorage.setItem('tabtown-onboarded-v2', '1');
      window.__menus = []; window.addEventListener('contextmenu', (e) => setTimeout(() => window.__menus.push({ tag: e.target.tagName, blocked: e.defaultPrevented })), false);`,
  });
  const { page } = w;
  await page.waitForFunction(() => window.__town.debug().state.artifacts.some((a) => a.artifactId === 'world_0_0_portal'));
  await sleep(1500);
  const meshOn = () => page.evaluate(() => window.__town.debug().state.isMeshVisible);
  const menus = () => page.evaluate(() => window.__menus.splice(0));

  const tabToggles = async (label) => {
    const before = await meshOn();
    await page.keyboard.press('Tab'); await sleep(150);
    const on = await meshOn();
    await page.keyboard.press('Tab'); await sleep(150);
    report.check(`Tab opens and closes the connection overlay (${label})`, on === !before && await meshOn() === before);
  };
  await tabToggles('2.5D');
  // 鼠标点过按钮后焦点留在按钮上，再走动几步：Tab 仍应是游戏键
  await page.locator('[data-testid="camera-mode-btn"]').click();
  await page.keyboard.press('KeyW'); await sleep(300);
  await tabToggles('after clicking a toolbar button, 3D');
  await page.keyboard.press('KeyV'); await sleep(500);
  report.check('now in 1P', await page.evaluate(() => window.__town.debug().state.cameraMode) === '1p');

  // 稍微低头，像玩家看桌面上的东西那样
  await page.mouse.move(900, 300);
  if (CONTROLS === 'mc') { await lock(page, MOUSE_Y - 140); await page.mouse.move(640, MOUSE_Y); }
  else { await page.mouse.down(); await page.mouse.move(900, 375, { steps: 4 }); await page.mouse.up(); }
  for (const [id, field, title] of TARGETS) {
    await closeAll(page);
    const hint = await aimAt(page, id, title);
    if (!hint) { report.check(`${id}: crosshair reaches it`, false, await page.evaluate(() => document.querySelector('.crosshair-hint')?.textContent ?? 'no hint')); continue; }
    await lock(page);
    await menus();
    // 按住一小会儿再松开：面板会在松开之前就出现在光标下
    await page.mouse.move(640, MOUSE_Y);
    await page.mouse.down({ button: 'right' }); await sleep(250); await page.mouse.up({ button: 'right' });
    await sleep(250);
    const open = await openPanel(page);
    const seen = await menus();
    report.check(`${id}: right-click opens ${field}`, field === 'panel' ? Boolean(open.panel) : open[field] === id, JSON.stringify({ hint, open }));
    report.check(`${id}: browser menu stays closed`, seen.every((m) => m.blocked), JSON.stringify(seen));
    if (id === 'sv_0_0_upright_piano') {
      report.check('piano keyboard is shown', await page.locator('.piano-keys').isVisible());
      await page.keyboard.press('KeyA'); await sleep(100);
      await page.screenshot({ path: join(OUTPUT, 'right-click-piano.png') });
    }
    if (id === 'world_0_0_portal') {
      const box = await page.locator('dialog[open], .panel, [role=dialog]').first().boundingBox();
      await page.screenshot({ path: join(OUTPUT, 'right-click-portal.png') });
      if (box) await page.mouse.click(box.x + box.width / 2, box.y + 12, { button: 'right' });
      await sleep(100);
      const inPanel = await menus();
      report.check('right-click inside the portal panel stays quiet too', inPanel.every((m) => m.blocked), JSON.stringify(inPanel));
    }
  }
  const bad = w.logs.filter((l) => /pageerror|Unhandled/i.test(l));
  report.check('no page errors', bad.length === 0, bad.slice(0, 3).join(' | '));
} catch (e) {
  report.check('run', false, e.stack);
} finally {
  await browser.close().catch(() => {});
  await server.close();
  report.end();
}
