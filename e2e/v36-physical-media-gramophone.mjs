import { signaling } from './local-signaling.mjs';
// v3.6 / v3.7.1 Unified Physical Media: real-world Format 1 Running-Status MIDI, direct Minecraft-style [E] Gramophone interaction (zero modal), Lectern, Bookshelf & loose artifact pickup.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createReport, debug, launch, openTown, serveDist, sleep } from './harness.mjs';

const CLI_PATH = resolve(import.meta.dirname, '../packages/daemon/dist/cli.js');
const ROOM_ID = `e2e-v36-${randomUUID().slice(0, 10)}`;

const freePort = () => new Promise((ok, no) => {
  const s = createServer();
  s.once('error', no);
  s.listen(0, '127.0.0.1', () => {
    const addr = s.address();
    s.close(() => ok(addr.port));
  });
});

const waitFor = async (fn, label, timeoutMs = 30_000, intervalMs = 300) => {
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

const mcpPost = async (port, method, params = {}) => {
  const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method, params }),
  });
  if (!res.ok) throw new Error(`MCP HTTP ${res.status}`);
  const body = await res.json();
  if (body.error) throw new Error(`MCP error ${body.error.code}: ${body.error.message}`);
  return body.result;
};

const readResource = async (port, uri) => JSON.parse((await mcpPost(port, 'resources/read', { uri })).contents[0].text);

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
    ...vlq(0), 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20, // 120 BPM
    ...vlq(960), 0xff, 0x51, 0x03, 0x0b, 0x71, 0xb0, // 80 BPM mid-song
    ...vlq(0), 0xff, 0x2f, 0x00,
  ];
  // Running status + Note On vel=0 as Note Off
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

const report = createReport(`v3.6/v3.7.1 physical media & direct gramophone E2E (room=${ROOM_ID})`);
const tmpDir = mkdtempSync(join(tmpdir(), 'tabtown-e2e-v36-'));
const archiveDir = join(tmpDir, 'archive');
const identityPath = join(tmpDir, 'citizen.key.json');
writeFileSync(identityPath, JSON.stringify({ displayName: 'DjArchivist', bio: 'v3.6/v3.7.1 Gramophone E2E peer' }));

const discovery = await signaling(true);
let server;
let browser;
let daemon;

try {
  const port = await freePort();
  daemon = spawn(process.execPath, [
    CLI_PATH, ...discovery.args, '--identity', identityPath, '--chunks', '0_0', '--room', ROOM_ID,
    '--mcp-port', String(port), '--archive-dir', archiveDir,
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  await waitFor(() => mcpPost(port, 'initialize', {}), 'daemon MCP ready', 20_000);
  const daemonPeerId = (await readResource(port, 'town://self')).peerId;

  server = await serveDist({ isolateAppId: false });
  browser = await launch('chromium');
  const w = await openTown(browser, `${server.url}?room=${ROOM_ID}`, { relays: discovery.relays, name: 'VinylListener' });

  await waitFor(
    async () => (await debug(w)).links.some((l) => l.peerId === daemonPeerId && l.fast === 'open'),
    'browser WebRTC link to daemon',
    45_000,
  );
  report.check('browser and daemon connected over WebRTC', true);

  // 1. Mint a real Format 1 multi-track Running-Status .mid disc + book into backpack
  const midiArr = buildFormat1RunningStatusMidiBytes();
  const minted = await w.page.evaluate(async (arr) => {
    const midBytes = new Uint8Array(arr);
    const e1 = await window.__town.mintRelic({
      title: 'Format1 Groove',
      kind: 'midi',
      form: 'disc',
      ext: '.mid',
      bytes: midBytes,
      intoBackpack: true,
    });
    const e2 = await window.__town.mintRelic({
      title: 'Archive Handbook',
      kind: 'text',
      form: 'book',
      ext: '.md',
      bytes: new TextEncoder().encode('# Archive Handbook\nKeep the discs spinning.'),
      intoBackpack: true,
    });
    const inv = window.__town.debug().state.inventory.slots;
    const discIdx = inv.findIndex((s) => s?.kind === 'item' && s.itemId === 'disc_relic' && s.relic?.title === 'Format1 Groove');
    const bookIdx = inv.findIndex((s) => s?.kind === 'item' && s.itemId === 'book_relic' && s.relic?.title === 'Archive Handbook');
    return {
      e1, e2, discIdx, bookIdx,
      discQty: discIdx >= 0 ? inv[discIdx].qty : 0,
      bookQty: bookIdx >= 0 ? inv[bookIdx].qty : 0,
    };
  }, midiArr);
  report.check('minted Format 1 Running-Status disc_relic & book_relic into backpack (qty=1)', !minted.e1 && !minted.e2 && minted.discQty === 1 && minted.bookQty === 1, JSON.stringify(minted));

  // 2. Walk to Gramophone, eject starter disc with direct [E], select new disc & press [E] -> plays immediately with ZERO modal!
  const moveNear = await w.page.evaluate(() => {
    const gram = window.__town.debug().state.artifacts.find((a) => a.artifactId === 'sv_0_0_gramophone');
    window.__town.self.pos.x = gram.pos.x;
    window.__town.self.pos.z = gram.pos.z + 1.4;
    return { x: gram.pos.x, z: gram.pos.z };
  });
  await waitFor(
    async () => (await w.page.evaluate(() => window.__town.debug().state.nearbyId)) === 'sv_0_0_gramophone',
    'nearby gramophone prompt',
    8_000,
    150,
  );
  // First switch to an empty slot so [E] tests Case C (Eject starter disc), not Case B (Swap)
  const emptyBefore = await w.page.evaluate(() => window.__town.debug().state.inventory.slots.findIndex((s) => s === null));
  await w.page.evaluate((idx) => { window.__town.equipSlot(idx >= 0 ? idx : 7); }, emptyBefore);
  await sleep(150);
  await w.page.keyboard.press('KeyF');
  const afterStarterEject = await waitFor(async () => {
    const snap = await w.page.evaluate(() => {
      const g = window.__town.debug().state.artifacts.find((a) => a.artifactId === 'sv_0_0_gramophone');
      return { disc: g?.station?.gramophone?.disc?.title ?? null, modal: window.__town.debug().state.mediaStationId };
    });
    return snap.disc === null ? snap : null;
  }, 'starter disc ejected via [F]', 5_000, 100);
  report.check('direct [F] ejected starter disc with zero modal', afterStarterEject.modal === null, JSON.stringify(afterStarterEject));

  // Case A: Equip the newly minted Format 1 disc and press [F]
  await w.page.evaluate((idx) => { window.__town.equipSlot(idx); }, minted.discIdx);
  await sleep(150);
  await w.page.keyboard.press('KeyF');
  const inserted = await waitFor(async () => {
    const snap = await w.page.evaluate(() => {
      const g = window.__town.debug().state.artifacts.find((a) => a.artifactId === 'sv_0_0_gramophone');
      const st = window.__town.debug().state;
      const gs = window.__town.debug().gramophoneStatus();
      return {
        playing: g?.station?.gramophone?.playing ?? false,
        title: g?.station?.gramophone?.disc?.title ?? null,
        durationSec: g?.station?.gramophone?.durationSec ?? 0,
        mediaStationId: st.mediaStationId,
        noteCount: gs.noteCount,
        gsPlaying: gs.playing,
        lastError: gs.lastError,
        modalCount: document.querySelectorAll('.media-station-modal').length,
      };
    });
    return snap.title === 'Format1 Groove' && snap.noteCount >= 6 ? snap : null;
  }, 'Format 1 disc inserted & playing via [F]', 8_000, 150);
  report.check(
    'direct [F] inserted Format 1 MIDI, computed real duration (>0s), parsed real notes, zero modal',
    inserted.playing === true && inserted.durationSec > 2 && inserted.noteCount === 6 && inserted.mediaStationId === null && inserted.modalCount === 0 && !inserted.lastError,
    JSON.stringify({ ...inserted, moveNear }),
  );

  // Case C: Switch to an empty slot and press [F] again -> ejects Format 1 disc cleanly back to backpack
  const emptyIdx = await w.page.evaluate(() => window.__town.debug().state.inventory.slots.findIndex((s) => s === null));
  await w.page.evaluate((idx) => { window.__town.equipSlot(idx >= 0 ? idx : 7); }, emptyIdx);
  await sleep(150);
  await w.page.keyboard.press('KeyF');
  const ejected = await waitFor(async () => {
    const snap = await w.page.evaluate(() => {
      const g = window.__town.debug().state.artifacts.find((a) => a.artifactId === 'sv_0_0_gramophone');
      const inv = window.__town.debug().state.inventory.slots;
      return {
        disc: g?.station?.gramophone?.disc ?? null,
        backInPack: inv.some((s) => s?.kind === 'item' && s.itemId === 'disc_relic' && s.relic?.title === 'Format1 Groove'),
        modalCount: document.querySelectorAll('.media-station-modal').length,
      };
    });
    return snap.disc === null && snap.backInPack ? snap : null;
  }, 'Format 1 disc ejected back to backpack via [F]', 5_000, 100);
  report.check('second [F] ejected Format 1 disc cleanly back to backpack with zero modal', ejected.modalCount === 0, JSON.stringify(ejected));

  // Both transfers start before the first media lookup has resolved.
  const race = await w.page.evaluate(async () => {
    const town = window.__town;
    const id = 'sv_0_0_gramophone';
    const gram = () => town.debug().state.artifacts.find(a => a.artifactId === id);
    const active = () => gram().station.gramophone.disc?.id;
    const discs = () => town.debug().state.inventory.slots.flatMap((s, index) =>
      s?.itemId === 'disc_relic' ? [{ index, id: s.relic.id }] : []);
    const move = dx => {
      town.body.reset();
      Object.assign(town.self.pos, { x: gram().pos.x + dx, z: gram().pos.z + 1.4 });
    };
    move(0);
    const before = discs();
    if (before.length !== 2) return { before };
    const results = await Promise.all(before.map(d => town.gramophoneInsert(id, d.index)));
    const first = active();
    const remaining = discs();
    if (remaining.length !== 1) return { results, first, remaining };
    const other = remaining[0];
    move(12);
    const far = await town.gramophoneSwap(id, other.index);
    move(0);
    const pending = town.gramophoneSwap(id, other.index);
    move(12);
    const left = await pending;
    const intact = active() === first && discs()[0]?.id === other.id;
    move(0);
    const swap = await town.gramophoneSwap(id, other.index);
    const swapped = active() === other.id && discs()[0]?.id === first;
    const eject = town.gramophoneEject(id);
    const after = discs();
    const conserved = !active() && after.length === 2 && before.every(d => after.some(a => a.id === d.id));
    return { results, far, left, intact, swap, swapped, eject, conserved };
  });
  report.check('concurrent inserts preserve both discs and swaps recheck reach after loading',
    race.results?.filter(r => r === null).length === 1 && /走近|米内/.test(race.far) && /走近|米内/.test(race.left) &&
    race.intact && race.swap === null && race.swapped && race.eject === null && race.conserved, JSON.stringify(race));

  // 3. Place book onto Lectern & Bookshelf
  const shelfRes = await w.page.evaluate(() => {
    const approach = id => {
      const { pos } = window.__town.debug().state.artifacts.find(a => a.artifactId === id);
      Object.assign(window.__town.self.pos, { x: pos.x + 0.8, z: pos.z });
    };
    approach('sv_0_0_lectern');
    const takeStarter = window.__town.shelfTake('sv_0_0_lectern', 0);
    const inv1 = window.__town.debug().state.inventory.slots;
    const bookIdx = inv1.findIndex((s) => s?.kind === 'item' && s.itemId === 'book_relic' && s.relic?.title === 'Archive Handbook');
    const putLectern = window.__town.shelfInsert('sv_0_0_lectern', bookIdx, 0);
    const inv2 = window.__town.debug().state.inventory.slots;
    const starterIdx = inv2.findIndex((s) => s?.kind === 'item' && s.itemId === 'book_relic');
    approach('sv_0_0_bookshelf');
    const putShelf = window.__town.shelfInsert('sv_0_0_bookshelf', starterIdx);
    const shelf = window.__town.debug().state.artifacts.find((a) => a.artifactId === 'sv_0_0_bookshelf');
    const shelfCount = shelf?.station?.bookshelf?.slots?.filter(Boolean).length ?? 0;
    return { takeStarter, putLectern, putShelf, shelfCount };
  });
  report.check('stocked Lectern and Bookshelf cleanly', !shelfRes.takeStarter && !shelfRes.putLectern && !shelfRes.putShelf && shelfRes.shelfCount === 1, JSON.stringify(shelfRes));

  // 4. Place disc on ground as loose SemanticArtifact -> pick back up
  const looseRes = await w.page.evaluate(() => {
    const inv = window.__town.debug().state.inventory.slots;
    const idx = inv.findIndex((s) => s?.kind === 'item' && s.itemId === 'disc_relic' && s.relic?.title === 'Format1 Groove');
    const placed = window.__town.placeRelicArtifact(idx, -9.0, -9.0);
    const loose = window.__town.debug().state.artifacts.find((a) => a.relic?.title === 'Format1 Groove');
    const picked = loose ? window.__town.pickupRelicArtifact(loose.artifactId) : 'missing_loose';
    const invAfter = window.__town.debug().state.inventory.slots;
    const backInPack = invAfter.some((s) => s?.kind === 'item' && s.itemId === 'disc_relic' && s.relic?.title === 'Format1 Groove');
    return { placed, foundLoose: !!loose, picked, backInPack };
  });
  report.check('placed disc as loose SemanticArtifact and picked back up', !looseRes.placed && looseRes.foundLoose && !looseRes.picked && looseRes.backInPack, JSON.stringify(looseRes));

  const rej = (await debug(w)).state.network?.rejected ?? {};
  const totalRej = Object.values(rej).reduce((a, b) => a + Number(b), 0);
  report.check('zero protocol violations', totalRej === 0, JSON.stringify(rej));
  const badLogs = w.logs.filter((line) => /pageerror|THREE.WebGL|Error/i.test(line) && !/Download the React DevTools/i.test(line));
  report.check('zero console or WebGL errors', badLogs.length === 0, badLogs.slice(0, 4).join(' | '));
} finally {
  try { daemon?.kill(); } catch { /* ignore */ }
  try { await browser?.close(); } catch { /* ignore */ }
  try { await server?.close(); } catch { /* ignore */ }
  try { await discovery?.close(); } catch { /* ignore */ }
  try { rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* ignore */ }
  report.end();
}
