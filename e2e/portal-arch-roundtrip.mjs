// Real Chromium E2E: Portal Arch roundtrip (0_0 <-> 1_0) in 1P mode via center vortex crosshair + RMB
import { randomUUID } from 'node:crypto';
import { createReport, launch, openTown, serveDist, sleep } from './harness.mjs';
import { signaling } from './local-signaling.mjs';

const ROOM = `e2e-portal-${randomUUID().slice(0, 8)}`;
const report = createReport(`Portal Arch 1P roundtrip E2E (room=${ROOM})`);

const waitFor = async (fn, label, timeoutMs = 15_000, intervalMs = 140) => {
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

const discovery = await signaling(true);
let server;
let browser;

const aimPortal1P = async (page, chunk) => {
  await page.evaluate((targetChunk) => {
    const st = window.__town.debug().state;
    const p = st.artifacts.find((a) => a.artifactId === `world_${targetChunk}_portal` && a.propKind === 'portal_arch');
    if (!p?.pos) throw new Error(`Missing portal in ${targetChunk}`);
    // Default rig.yaw = PI/4 looks northwest (-0.707, -0.707); stand southeast looking dead-center through the glowing arch!
    window.__town.body?.reset?.();
    window.__town.self.pos.x = p.pos.x + 2.0;
    window.__town.self.pos.z = p.pos.z + 2.0;
  }, chunk);
  return waitFor(
    async () => {
      const hint = await page.evaluate(() => document.querySelector('.crosshair-hint')?.textContent ?? '');
      return /开启传送门|Open Portal/.test(hint) ? hint : null;
    },
    `1P crosshair hint on world_${chunk}_portal`,
    8_000,
    120,
  );
};

try {
  server = await serveDist({ isolateAppId: false });
  browser = await launch('chromium');
  const w = await openTown(browser, `${server.url}?room=${ROOM}`, {
    relays: discovery.relays,
    name: 'PortalQA',
    lang: 'zh',
    viewport: { width: 1280, height: 720 },
  });

  await w.page.waitForFunction(
    () => !!window.__town?.debug?.().state?.artifacts?.find((a) => a.artifactId === 'world_0_0_portal'),
    { timeout: 15_000 },
  );

  await w.page.evaluate(() => {
    const ok = [...document.querySelectorAll('button')].find((b) => /知道了|Got it/.test(b.textContent ?? ''));
    if (ok) ok.click();
  });
  await sleep(150);

  for (let i = 0; i < 6; i += 1) {
    const mode = await w.page.evaluate(() => window.__town.debug().state.cameraMode);
    if (mode === '1p') break;
    await w.page.keyboard.press('KeyV');
    await sleep(220);
  }
  const camMode = await w.page.evaluate(() => window.__town.debug().state.cameraMode);
  report.check('switched to 1P mode', camMode === '1p', camMode);

  // 1. Aim at center of 0_0 Portal Arch and open modal via RMB
  const hint0 = await aimPortal1P(w.page, '0_0');
  report.check('0_0 portal center crosshair shows [右键] 开启传送门', /\[右键\] 开启传送门|\[RMB\] Open Portal/.test(hint0), hint0);

  await w.page.mouse.click(640, 360, { button: 'right' });
  await w.page.waitForSelector('dialog.modal[open]', { timeout: 5_000 });
  const modal0 = await w.page.evaluate(() => ({
    panel: window.__town.debug().state.panel,
    hasCloseBadge: !!document.querySelector('dialog.modal .panel-close-btn kbd'),
  }));
  report.check('RMB opened Portal modal with × [Esc] badge in 0_0', modal0.panel === 'portal' && modal0.hasCloseBadge, JSON.stringify(modal0));

  // 2. Travel to chunk 1_0
  await w.page.locator('dialog.modal .heatmap button', { hasText: /^\s*1, 0(?:\D|$)/ }).click();
  const in1_0 = await waitFor(
    async () => {
      const s = await w.page.evaluate(() => ({
        chunk: window.__town.debug().chunk,
        hasPortal: window.__town.debug().state.artifacts.some((a) => a.artifactId === 'world_1_0_portal'),
      }));
      return s.chunk === '1_0' && s.hasPortal ? s : null;
    },
    'arrived in chunk 1_0 with world_1_0_portal',
    10_000,
    180,
  );
  report.check('teleported cleanly to remote chunk 1_0', in1_0.chunk === '1_0' && in1_0.hasPortal, JSON.stringify(in1_0));

  // 3. Wait past portal cooldown (PORTAL_COOLDOWN_MS = 5_000), aim at 1_0 Portal Arch center, RMB -> travel back to 0_0
  await sleep(5_400);
  const hint1 = await aimPortal1P(w.page, '1_0');
  report.check('1_0 portal center crosshair shows [右键] 开启传送门', /\[右键\] 开启传送门|\[RMB\] Open Portal/.test(hint1), hint1);

  await w.page.mouse.click(640, 360, { button: 'right' });
  await w.page.waitForSelector('dialog.modal[open]', { timeout: 5_000 });
  await w.page.locator('dialog.modal .heatmap button', { hasText: /广场|Square/ }).click();
  const back0_0 = await waitFor(
    async () => {
      const chunk = await w.page.evaluate(() => window.__town.debug().chunk);
      return chunk === '0_0' ? chunk : null;
    },
    'returned cleanly to 0_0',
    10_000,
    180,
  );
  report.check('returned cleanly to 0_0 via remote chunk portal arch', back0_0 === '0_0', back0_0);

  const rej = await w.page.evaluate(() => window.__town.debug().state.network?.rejected ?? {});
  const totalRej = Object.values(rej).reduce((a, b) => a + Number(b), 0);
  report.check('zero protocol violations', totalRej === 0, JSON.stringify(rej));
  const badLogs = w.logs.filter((line) => /pageerror|THREE\.WebGL|Unhandled|Error/i.test(line) && !/Download the React DevTools|favicon|404/i.test(line));
  report.check('zero console or WebGL errors', badLogs.length === 0, badLogs.slice(0, 4).join(' | '));
} catch (err) {
  report.check('roundtrip completed without uncaught error', false, err instanceof Error ? err.message : String(err));
  throw err;
} finally {
  try { await browser?.close(); } catch { /* ignore */ }
  try { await server?.close(); } catch { /* ignore */ }
  try { await discovery?.close(); } catch { /* ignore */ }
  report.end();
}
