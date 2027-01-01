import { signaling } from './local-signaling.mjs';
// v3.96 Browser Human-Player Inventory & Vitals Persistence Across Reloads + Local Vault Recovery
import { randomUUID } from 'node:crypto';
import { createReport, launch, openTown, serveDist, sleep } from './harness.mjs';

const ROOM_ID = `e2e-v396-${randomUUID().slice(0, 10)}`;

const waitFor = async (fn, label, timeoutMs = 25_000, intervalMs = 200) => {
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

const buildFormat1RunningStatusMidiBytes = () => {
  const u16 = (v) => [(v >>> 8) & 0xff, v & 0xff];
  const u32 = (v) => [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
  const vlq = (v) => {
    let n = v;
    const out = [n & 0x7f];
    n >>>= 7;
    while (n > 0) { out.push((n & 0x7f) | 0x80); n >>>= 7; }
    return out.reverse();
  };
  const trk = (e) => [0x4d, 0x54, 0x72, 0x6b, ...u32(e.length), ...e];
  const t0 = [
    ...vlq(0), 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20,
    ...vlq(960), 0xff, 0x51, 0x03, 0x0b, 0x71, 0xb0,
    ...vlq(0), 0xff, 0x2f, 0x00,
  ];
  const t1 = [
    ...vlq(0), 0xc0, 0x04,
    ...vlq(0), 0x90, 64, 96,
    ...vlq(480), 64, 0,
    ...vlq(0), 67, 94,
    ...vlq(480), 67, 0,
    ...vlq(0), 72, 98,
    ...vlq(480), 72, 0,
    ...vlq(0), 71, 90,
    ...vlq(480), 71, 0,
    ...vlq(0), 0xff, 0x2f, 0x00,
  ];
  const t2 = [
    ...vlq(0), 0xff, 0x05, 0x02, 0x68, 0x69,
    ...vlq(0), 0xf0, 0x03, 0x7e, 0x7f, 0xf7,
    ...vlq(0), 0x91, 48, 70,
    ...vlq(960), 0x81, 48, 0,
    ...vlq(0), 0x91, 55, 70,
    ...vlq(960), 0x81, 55, 0,
    ...vlq(0), 0xff, 0x2f, 0x00,
  ];
  return [0x4d, 0x54, 0x68, 0x64, ...u32(6), ...u16(1), ...u16(3), ...u16(480), ...trk(t0), ...trk(t1), ...trk(t2)];
};

const report = createReport(`v3.96 player inventory & vitals reload persistence E2E (room=${ROOM_ID})`);
const discovery = await signaling(true);
let server;
let browser;

try {
  server = await serveDist({ isolateAppId: false });
  browser = await launch('chromium');
  const w = await openTown(browser, `${server.url}?room=${ROOM_ID}`, { relays: discovery.relays, name: 'ReloadKeeper' });

  // 1. Mint a real Format-1 .mid disc_relic into the player's hotbar + add stackable timber & non-zero vitals
  const midiArr = buildFormat1RunningStatusMidiBytes();
  const setup = await w.page.evaluate(async (arr) => {
    const midBytes = new Uint8Array(arr);
    window.__town.debugGive('timber', 5);
    const err = await window.__town.mintRelic({
      title: 'Reload Persist Groove',
      kind: 'midi',
      form: 'disc',
      ext: '.mid',
      bytes: midBytes,
      intoBackpack: true,
    });
    const inv = window.__town.debug().state.inventory.slots;
    const discIdx = inv.findIndex((s) => s?.kind === 'item' && s.itemId === 'disc_relic' && s.relic?.title === 'Reload Persist Groove');
    if (discIdx >= 0) window.__town.equipSlot(discIdx);
    window.__town.debugSetVitals(83, 64);
    const gram = window.__town.debug().state.artifacts.find((a) => a.artifactId === 'sv_0_0_gramophone');
    if (gram?.pos) {
      window.__town.self.pos.x = gram.pos.x;
      window.__town.self.pos.z = gram.pos.z + 1.4;
    }
    const slot = discIdx >= 0 ? inv[discIdx] : null;
    return {
      err,
      discIdx,
      cid: slot?.relic?.cid ?? null,
      title: slot?.relic?.title ?? null,
      peerId: window.__town.peerId,
    };
  }, midiArr);
  report.check('minted Format-1 disc_relic into hotbar', !setup.err && setup.discIdx >= 0 && !!setup.cid, JSON.stringify(setup));

  // Wait for debounced persistence (150ms) to write snapshot before reload
  const rawCheck = await waitFor(async () => {
    const res = await w.page.evaluate(({ room, actorId }) => {
      // Keep in sync with playerStateKey(roomId, stableActorId) in src/state/playerPersistence.ts.
      const key = `tabtown-player-v2:${room}:${actorId}`;
      const raw = localStorage.getItem(key);
      return raw ? { exists: true, hasRawBytes: /rawBytes|bytes":\[/.test(raw), len: raw.length, key, allKeys: Object.keys(localStorage) } : null;
    }, { room: ROOM_ID, actorId: setup.peerId });
    return res;
  }, 'debounced player snapshot in localStorage', 5_000, 100);
  report.check('persisted snapshot is compact with zero raw bytes', rawCheck.exists && !rawCheck.hasRawBytes && rawCheck.len < 4096, JSON.stringify(rawCheck));

  // 2. Reload the browser page and wait for re-hydration
  await w.page.reload();
  await w.page.waitForFunction(() => window.__town && window.__town.debug().state.status === 'ready', null, { timeout: 25_000 });
  await waitFor(
    async () => w.page.evaluate((cid) =>
      window.__town.debug().state.inventory.slots.some((s) => s?.kind === 'item' && s.itemId === 'disc_relic' && s.relic?.cid === cid),
    setup.cid),
    'reloaded disc_relic in hotbar',
    10_000,
    150,
  );

  const afterReload = await w.page.evaluate((expectedCid) => {
    const st = window.__town.debug().state;
    const discIdx = st.inventory.slots.findIndex((s) => s?.kind === 'item' && s.itemId === 'disc_relic' && s.relic?.cid === expectedCid);
    const disc = discIdx >= 0 ? st.inventory.slots[discIdx] : null;
    const timber = st.inventory.slots.find((s) => s?.kind === 'item' && s.itemId === 'timber');
    return {
      discIdx,
      heldSlot: st.inventory.heldSlot,
      title: disc?.relic?.title ?? null,
      cid: disc?.relic?.cid ?? null,
      qty: disc?.qty ?? 0,
      timberQty: timber?.qty ?? 0,
      hp: Math.round(st.hp),
      hunger: Math.round(st.hunger),
      vitalState: st.vitalState,
      pos: { x: +window.__town.self.pos.x.toFixed(2), z: +window.__town.self.pos.z.toFixed(2) },
    };
  }, setup.cid);
  report.check(
    'after reload exact disc_relic (cid + title + qty=1), selectedSlot, timber×5, and vitals survived',
    afterReload.cid === setup.cid
      && afterReload.title === 'Reload Persist Groove'
      && afterReload.qty === 1
      && afterReload.heldSlot === afterReload.discIdx
      && afterReload.timberQty === 5
      && afterReload.hp === 83
      && afterReload.hunger >= 60 && afterReload.hunger <= 64
      && afterReload.vitalState === 'healthy',
    JSON.stringify(afterReload),
  );

  // 3. Play reloaded disc directly on Plaza Gramophone via [E] (zero modal!)
  await waitFor(
    async () => w.page.evaluate(() => {
      const gram = window.__town.debug().state.artifacts.find((a) => a.artifactId === 'sv_0_0_gramophone');
      if (!gram?.pos) return false;
      window.__town.self.pos.x = gram.pos.x;
      window.__town.self.pos.z = gram.pos.z + 1.4;
      return true;
    }),
    'sv_0_0_gramophone loaded after reload',
    10_000,
    150,
  );
  await waitFor(
    async () => (await w.page.evaluate(() => window.__town.debug().state.nearbyId)) === 'sv_0_0_gramophone',
    'nearby gramophone prompt after reload',
    8_000,
    150,
  );
  await w.page.keyboard.press('KeyF');
  const playing = await waitFor(async () => {
    const snap = await w.page.evaluate(() => {
      const g = window.__town.debug().state.artifacts.find((a) => a.artifactId === 'sv_0_0_gramophone');
      const gs = window.__town.debug().gramophoneStatus();
      return {
        playing: g?.station?.gramophone?.playing ?? false,
        title: g?.station?.gramophone?.disc?.title ?? null,
        cid: g?.station?.gramophone?.disc?.cid ?? null,
        durationSec: g?.station?.gramophone?.durationSec ?? 0,
        noteCount: gs.noteCount,
        lastError: gs.lastError,
        modalCount: document.querySelectorAll('.media-station-modal').length,
      };
    });
    return snap.cid === setup.cid && snap.noteCount === 6 ? snap : null;
  }, 'reloaded disc playing on gramophone via [F]', 8_000, 150);
  report.check(
    'reloaded disc played directly on Plaza Gramophone via [F] with zero modal',
    playing.playing && playing.title === 'Reload Persist Groove' && playing.durationSec > 2 && playing.modalCount === 0 && !playing.lastError,
    JSON.stringify(playing),
  );

  // 4. Open ArchiveMintModal -> Local Vault tab -> Re-mint to Backpack
  await w.page.evaluate(() => {
    const storeBtn = [...document.querySelectorAll('button')].find((b) => /档案|Archive/.test(b.textContent ?? ''));
    if (storeBtn) storeBtn.click();
  });
  await w.page.waitForSelector('.archive-mint', { timeout: 5_000 });
  await w.page.getByRole('tab', { name: /本地保种库|Local Vault/ }).click();
  await w.page.waitForSelector('.vault-row', { timeout: 5_000 });
  const vaultRow = w.page.locator('.vault-row', { hasText: 'Reload Persist Groove' });
  const vaultVisible = await vaultRow.isVisible();
  await vaultRow.getByRole('button', { name: /重新刻录到背包|Re-mint to Backpack/ }).click();
  const reminted = await waitFor(async () => {
    const count = await w.page.evaluate((cid) =>
      window.__town.debug().state.inventory.slots.filter((s) => s?.kind === 'item' && s.itemId === 'disc_relic' && s.relic?.cid === cid).length,
    setup.cid);
    return count >= 1 ? count : null;
  }, 're-minted disc from Local Vault', 5_000, 150);
  report.check('Local Vault lists blob and 1-click re-mints disc_relic to backpack', vaultVisible && reminted >= 1, JSON.stringify({ vaultVisible, reminted }));

  const rej = await w.page.evaluate(() => window.__town.debug().state.network?.rejected ?? {});
  const totalRej = Object.values(rej).reduce((a, b) => a + Number(b), 0);
  report.check('zero protocol violations', totalRej === 0, JSON.stringify(rej));
  const badLogs = w.logs.filter((line) => /pageerror|THREE.WebGL|Error/i.test(line) && !/Download the React DevTools/i.test(line));
  report.check('zero console or WebGL errors', badLogs.length === 0, badLogs.slice(0, 4).join(' | '));
} finally {
  try { await browser?.close(); } catch { /* ignore */ }
  try { await server?.close(); } catch { /* ignore */ }
  try { await discovery?.close(); } catch { /* ignore */ }
  report.end();
}
