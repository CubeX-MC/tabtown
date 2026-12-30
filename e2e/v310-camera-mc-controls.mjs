import { signaling } from './local-signaling.mjs';
// v3.10 Unified 4-Preset Camera (2.5D / 3D / 1P / Overview), MC Crosshair LMB/RMB, Mouse-Wheel Hotbar, Room-Scoped Chunk DB & Visual Screenshots
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { createReport, launch, OUTPUT, openTown, serveDist, sleep } from './harness.mjs';

const ROOM_A = `v310-a-${randomUUID().slice(0, 6)}`;
const ROOM_B = `v310-b-${randomUUID().slice(0, 6)}`;

const waitFor = async (fn, label, timeoutMs = 20_000, intervalMs = 150) => {
  const end = Date.now() + timeoutMs;
  let lastErr;
  while (Date.now() < end) {
    try {
      const val = await fn();
      if (val) return val;
    } catch (err) {
      lastErr = err;
    }
    await sleep(intervalMs);
  }
  throw new Error(`Timed out waiting for ${label}${lastErr ? `: ${lastErr.message}` : ''}`);
};

const buildStarterMidi = () => {
  const u16 = (v) => [(v >>> 8) & 0xff, v & 0xff];
  const u32 = (v) => [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
  const vlq = (v) => {
    let n = v;
    const out = [n & 0x7f];
    n >>>= 7;
    while (n > 0) { out.push((n & 0x7f) | 0x80); n >>>= 7; }
    return out.reverse();
  };
  const trk = [
    ...vlq(0), 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20,
    ...vlq(0), 0x90, 64, 92, ...vlq(480), 0x80, 64, 0,
    ...vlq(0), 0x90, 67, 92, ...vlq(480), 0x80, 67, 0,
    ...vlq(0), 0x90, 72, 96, ...vlq(480), 0x80, 72, 0,
    ...vlq(0), 0xff, 0x2f, 0x00,
  ];
  return [0x4d, 0x54, 0x68, 0x64, ...u32(6), ...u16(0), ...u16(1), ...u16(480), 0x4d, 0x54, 0x72, 0x6b, ...u32(trk.length), ...trk];
};

const report = createReport(`v3.10 unified camera, MC controls, wheel hotbar & room-scoped DB (rooms=${ROOM_A}, ${ROOM_B})`);
const discovery = await signaling(true);
let server;
let browser;

try {
  server = await serveDist({ isolateAppId: false });
  browser = await launch('chromium');
  const w = await openTown(browser, `${server.url}?room=${ROOM_A}`, {
    relays: discovery.relays,
    name: 'CraftPlayer',
    viewport: { width: 1280, height: 720 },
  });

  // Wait for starter Archive Corner artifacts & dismiss onboarding toast for crisp screenshots
  await waitFor(
    () => w.page.evaluate(() => !!window.__town.debug().state.artifacts.find((a) => a.artifactId === 'sv_0_0_gramophone')),
    'starter archive corner loaded',
    15_000,
  );
  await w.page.evaluate(() => {
    const okBtn = [...document.querySelectorAll('button')].find((b) => /知道了|Got it/.test(b.textContent ?? ''));
    if (okBtn) okBtn.click();
  });
  await sleep(120);

  // 1. Single unified camera switcher button + V key cycle: 2.5d -> 3d -> 1p -> overview -> 2.5d
  const camBtnCount = await w.page.locator('[data-testid="camera-mode-btn"]').count();
  const initialMode = await w.page.evaluate(() => window.__town.debug().state.cameraMode);
  const cycled = [initialMode];
  for (let i = 0; i < 4; i += 1) {
    await w.page.keyboard.press('KeyV');
    await sleep(180);
    cycled.push(await w.page.evaluate(() => window.__town.debug().state.cameraMode));
  }
  report.check(
    'single unified camera button + V cycles 2.5d -> 3d -> 1p -> overview -> 2.5d',
    camBtnCount === 1 && JSON.stringify(cycled) === JSON.stringify(['2.5d', '3d', '1p', 'overview', '2.5d']),
    JSON.stringify({ camBtnCount, cycled }),
  );

  // 2. Prepare items (mint disc + give timber/stone) and test dedicated mouse-wheel hotbar cycling
  const midiBytes = buildStarterMidi();
  await w.page.evaluate(async (arr) => {
    window.__town.debugGive('timber', 4);
    window.__town.debugGive('stone', 2);
    await window.__town.mintRelic({
      title: 'Sunset Vinyl',
      kind: 'midi',
      form: 'disc',
      ext: '.mid',
      bytes: new Uint8Array(arr),
      intoBackpack: true,
    });
    window.__town.equipSlot(0);
  }, midiBytes);
  await sleep(150);

  // Scroll wheel down twice -> 0 -> 1 -> 2
  await w.page.mouse.move(640, 360);
  await w.page.mouse.wheel(0, 120);
  await sleep(120);
  const slot1 = await w.page.evaluate(() => window.__town.debug().state.inventory.heldSlot);
  await w.page.mouse.wheel(0, 120);
  await sleep(120);
  const slot2 = await w.page.evaluate(() => window.__town.debug().state.inventory.heldSlot);
  // Scroll up three times -> 2 -> 1 -> 0 -> 7 (wrap-around!)
  await w.page.mouse.wheel(0, -120);
  await sleep(120);
  await w.page.mouse.wheel(0, -120);
  await sleep(120);
  await w.page.mouse.wheel(0, -120);
  await sleep(120);
  const slotWrap = await w.page.evaluate(() => window.__town.debug().state.inventory.heldSlot);

  // Scrolling inside an open ArchiveMintModal must NOT change heldSlot!
  await w.page.evaluate(() => { window.__town.equipSlot(2); });
  await sleep(80);
  await w.page.getByRole('button', { name: /档案|Archive/ }).click();
  await w.page.waitForSelector('.archive-mint', { timeout: 5_000 });
  const modalBox = await w.page.locator('.archive-mint').boundingBox();
  await w.page.mouse.move(modalBox.x + modalBox.width / 2, modalBox.y + modalBox.height / 2);
  await w.page.mouse.wheel(0, 160);
  await sleep(120);
  const slotAfterModalScroll = await w.page.evaluate(() => window.__town.debug().state.inventory.heldSlot);
  await w.page.keyboard.press('Escape');
  await sleep(120);
  await w.page.evaluate(() => {
    const closeBtn = document.querySelector('.archive-mint .relic-close');
    if (closeBtn) closeBtn.click();
  });
  await sleep(150);

  report.check(
    'mouse wheel cycles hotbar 0->1->2, wraps 0->7, and ignores scroll inside modal',
    slot1 === 1 && slot2 === 2 && slotWrap === 7 && slotAfterModalScroll === 2,
    JSON.stringify({ slot1, slot2, slotWrap, slotAfterModalScroll }),
  );

  // 3. Switch to 3D over-shoulder, equip vinyl disc & capture screenshot with floating name pill + crosshair
  await w.page.keyboard.press('KeyV'); // 2.5d -> 3d
  await sleep(400);
  await w.page.evaluate(() => {
    const bench = window.__town.debug().state.artifacts.find((a) => a.artifactId === 'world_0_0_bench_1');
    if (bench?.pos) {
      window.__town.self.pos.x = bench.pos.x + 1.8;
      window.__town.self.pos.z = bench.pos.z + 1.8;
      window.__town.self.rotY = -Math.PI * 0.75;
    }
  });
  // Trigger hotbar wheel switch onto disc_relic (slot 2) so floating name pill renders cleanly
  await w.page.evaluate(() => { window.__town.equipSlot(1); });
  await sleep(80);
  await w.page.mouse.move(640, 360);
  await w.page.mouse.wheel(0, 120);
  await sleep(220);
  const hasReticle3d = await w.page.locator('.reticle').isVisible();
  const hasPill3d = await w.page.locator('.item-name-pill').isVisible();
  await w.page.screenshot({ path: join(OUTPUT, 'v310-3d-shoulder.png') });
  report.check('3D mode renders center crosshair and wheel hotbar floating pill', hasReticle3d && hasPill3d, JSON.stringify({ hasReticle3d, hasPill3d }));

  // Verify RMB suppresses contextmenu cleanly in 3D mode
  const ctxSuppressed = await w.page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    const evt = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
    return !canvas.dispatchEvent(evt);
  });
  report.check('contextmenu suppressed on 3D canvas', ctxSuppressed);

  // 4. Switch to 1P mode in Archive Corner looking dead-center at Gramophone holding Sunset Vinyl disc
  await w.page.keyboard.press('KeyV'); // 3d -> 1p
  await sleep(280);
  await w.page.evaluate(() => {
    const gram = window.__town.debug().state.artifacts.find((a) => a.artifactId === 'sv_0_0_gramophone');
    const inv = window.__town.debug().state.inventory.slots;
    const discIdx = inv.findIndex((s) => s?.kind === 'item' && s.itemId === 'disc_relic');
    if (discIdx >= 0) window.__town.equipSlot(discIdx);
    if (gram?.pos) {
      // Initial yaw = PI/4 looks northwest (-0.707, -0.707), so +1.1/+1.1 faces dead-center at the Gramophone!
      window.__town.self.pos.x = gram.pos.x + 1.05;
      window.__town.self.pos.z = gram.pos.z + 1.05;
    }
  });
  await sleep(450);
  const fpState = await w.page.evaluate(() => ({
    cameraMode: window.__town.debug().state.cameraMode,
    isFirstPerson: window.__town.debug().state.isFirstPerson,
    reticle: !!document.querySelector('.reticle'),
    hint: document.querySelector('.crosshair-hint')?.textContent ?? '',
  }));
  await w.page.screenshot({ path: join(OUTPUT, 'v310-1p-archive.png') });
  report.check('1P mode activates with center crosshair and FirstPersonHand', fpState.cameraMode === '1p' && fpState.isFirstPerson && fpState.reticle, JSON.stringify(fpState));

  // Verify LMB haul-safety (and that clicking in 1P does NOT open Bookshelf/station modal!)
  const haulSafety = await w.page.evaluate(() => {
    const bench = window.__town.debug().state.artifacts.find((a) => a.artifactId === 'world_0_0_bench_1');
    const d0 = bench?.physics?.durability ?? 100;
    window.__town.self.pos.x = bench.pos.x;
    window.__town.self.pos.z = bench.pos.z + 1.4;
    window.__town.startHaul('world_0_0_bench_1');
    return { d0, leading: window.__town.debug().activeHauls.length };
  });
  await w.page.mouse.click(640, 360);
  await sleep(150);
  const afterHaulClick = await w.page.evaluate(() => {
    const bench = window.__town.debug().state.artifacts.find((a) => a.artifactId === 'world_0_0_bench_1');
    const modalOpen = !!window.__town.debug().state.mediaStationId || !!window.__town.debug().state.inspectedArtifactId;
    window.__town.finishHaul('world_0_0_bench_1');
    return { d: bench?.physics?.durability ?? 100, modalOpen };
  });
  report.check('hauling safely blocks LMB damage and R3F modal popup', haulSafety.d0 === afterHaulClick.d && !afterHaulClick.modalOpen, JSON.stringify({ before: haulSafety.d0, after: afterHaulClick }));

  // 5. Switch to Overview mode & capture screenshot showing single unified camera pill
  await w.page.keyboard.press('KeyV'); // 1p -> overview
  await sleep(600);
  const ovLabel = await w.page.locator('[data-testid="camera-mode-btn"]').innerText();
  await w.page.screenshot({ path: join(OUTPUT, 'v310-overview.png') });
  report.check('Overview mode shows unified camera button label', /俯瞰|Overview/.test(ovLabel), ovLabel.replace(/\s+/g, ' '));

  // 6. Verify Room-Scoped Chunk IndexedDB isolation across ROOM_A and ROOM_B
  const dbsA = await w.page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name ?? ''));
  const wB = await openTown(browser, `${server.url}?room=${ROOM_B}`, {
    relays: discovery.relays,
    name: 'RoomBPlayer',
    viewport: { width: 1280, height: 720 },
  });
  await sleep(500);
  const dbsB = await wB.page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name ?? ''));
  report.check(
    'room-scoped chunk DBs isolate custom rooms cleanly',
    dbsA.some((n) => n.startsWith(`town-v1-room-${ROOM_A}-chunk-`)) &&
    dbsB.some((n) => n.startsWith(`town-v1-room-${ROOM_B}-chunk-`)),
    JSON.stringify({ roomA: dbsA.filter((n) => n.includes(ROOM_A)).slice(0, 2), roomB: dbsB.filter((n) => n.includes(ROOM_B)).slice(0, 2) }),
  );
  await wB.ctx.close();

  // 7. Mobile 390x844 overflow check
  const wm = await openTown(browser, `${server.url}?room=${ROOM_A}-m`, {
    relays: discovery.relays,
    name: 'MobilePlayer',
    viewport: { width: 390, height: 844 },
    device: { hasTouch: true, isMobile: true },
  });
  await sleep(600);
  const mobileOverflow = await wm.page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  report.check('mobile 390x844 has zero horizontal overflow', !mobileOverflow, `overflow=${mobileOverflow}`);
  await wm.ctx.close();

  // 8. Check zero protocol, console, WebGL, or pointer-lock unhandled rejections
  const rej = await w.page.evaluate(() => window.__town.debug().state.network?.rejected ?? {});
  const totalRej = Object.values(rej).reduce((a, b) => a + Number(b), 0);
  report.check('zero protocol violations', totalRej === 0, JSON.stringify(rej));
  const badLogs = w.logs.filter((line) => /pageerror|THREE\.WebGL|Unhandled|Error/i.test(line) && !/Download the React DevTools/i.test(line));
  report.check('zero console, WebGL, or PointerLock errors', badLogs.length === 0, badLogs.slice(0, 4).join(' | '));
} finally {
  try { await browser?.close(); } catch { /* ignore */ }
  try { await server?.close(); } catch { /* ignore */ }
  try { await discovery?.close(); } catch { /* ignore */ }
  report.end();
}
