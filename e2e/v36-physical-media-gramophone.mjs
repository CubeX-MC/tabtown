import { signaling } from './local-signaling.mjs';
// v3.6 Unified Physical Media: non-stackable disc/book items, Gramophone synchronized playback, Lectern, Bookshelf & loose artifact pickup.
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

const report = createReport(`v3.6 unified physical media & gramophone E2E (room=${ROOM_ID})`);
const tmpDir = mkdtempSync(join(tmpdir(), 'tabtown-e2e-v36-'));
const archiveDir = join(tmpDir, 'archive');
const identityPath = join(tmpDir, 'citizen.key.json');
writeFileSync(identityPath, JSON.stringify({ displayName: 'DjArchivist', bio: 'v3.6 Gramophone E2E peer' }));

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

  // 1. Mint a non-stackable Vinyl Disc (.mid) and Book (.md) into backpack
  const minted = await w.page.evaluate(async () => {
    const starterMid = window.__town.debug().state.relics.find((r) => r.kind === 'midi');
    const midBytes = starterMid?.cid ? await window.__town.fetchRelicBytes(starterMid.cid) : null;
    const e1 = midBytes
      ? await window.__town.mintRelic({ title: 'Plaza Groove', kind: 'midi', form: 'disc', ext: '.mid', bytes: midBytes, intoBackpack: true })
      : 'no_mid';
    const e2 = await window.__town.mintRelic({
      title: 'Archive Handbook',
      kind: 'text',
      form: 'book',
      ext: '.md',
      bytes: new TextEncoder().encode('# Archive Handbook\nKeep the discs spinning.'),
      intoBackpack: true,
    });
    const inv = window.__town.debug().state.inventory.slots;
    const discIdx = inv.findIndex((s) => s?.kind === 'item' && s.itemId === 'disc_relic' && s.relic?.title === 'Plaza Groove');
    const bookIdx = inv.findIndex((s) => s?.kind === 'item' && s.itemId === 'book_relic' && s.relic?.title === 'Archive Handbook');
    return {
      e1, e2, discIdx, bookIdx,
      discQty: discIdx >= 0 ? inv[discIdx].qty : 0,
      bookQty: bookIdx >= 0 ? inv[bookIdx].qty : 0,
    };
  });
  report.check('minted non-stackable disc_relic & book_relic into backpack (qty=1)', !minted.e1 && !minted.e2 && minted.discQty === 1 && minted.bookQty === 1, JSON.stringify(minted));

  // 2. Eject starter disc from Gramophone, insert new disc -> synchronized playing state
  const gramRes = await w.page.evaluate(async (discIdx) => {
    const ej = window.__town.gramophoneEject('sv_0_0_gramophone');
    // Re-find our minted disc index
    const inv = window.__town.debug().state.inventory.slots;
    const idx = inv.findIndex((s) => s?.kind === 'item' && s.itemId === 'disc_relic' && s.relic?.title === 'Plaza Groove');
    const ins = await window.__town.gramophoneInsert('sv_0_0_gramophone', idx);
    const gram = window.__town.debug().state.artifacts.find((a) => a.artifactId === 'sv_0_0_gramophone');
    return { ej, ins, playing: gram?.station?.gramophone?.playing, title: gram?.station?.gramophone?.disc?.title };
  }, minted.discIdx);
  report.check('inserted disc into Gramophone and started pure-timestamp playback', !gramRes.ej && !gramRes.ins && gramRes.playing === true && gramRes.title === 'Plaza Groove', JSON.stringify(gramRes));

  // 3. Place book onto Lectern (after taking starter) & test loose artifact place + pickup
  const shelfRes = await w.page.evaluate(() => {
    const takeStarter = window.__town.shelfTake('sv_0_0_lectern', 0);
    const inv1 = window.__town.debug().state.inventory.slots;
    const bookIdx = inv1.findIndex((s) => s?.kind === 'item' && s.itemId === 'book_relic' && s.relic?.title === 'Archive Handbook');
    const putLectern = window.__town.shelfInsert('sv_0_0_lectern', bookIdx, 0);

    // Put starter book into Bookshelf
    const inv2 = window.__town.debug().state.inventory.slots;
    const starterIdx = inv2.findIndex((s) => s?.kind === 'item' && s.itemId === 'book_relic');
    const putShelf = window.__town.shelfInsert('sv_0_0_bookshelf', starterIdx);
    const shelf = window.__town.debug().state.artifacts.find((a) => a.artifactId === 'sv_0_0_bookshelf');
    const shelfCount = shelf?.station?.bookshelf?.slots?.filter(Boolean).length ?? 0;
    return { takeStarter, putLectern, putShelf, shelfCount };
  });
  report.check('stocked Lectern and Bookshelf cleanly', !shelfRes.takeStarter && !shelfRes.putLectern && !shelfRes.putShelf && shelfRes.shelfCount === 1, JSON.stringify(shelfRes));

  // 4. Eject disc -> place on ground as loose SemanticArtifact -> pick back up
  const looseRes = await w.page.evaluate(() => {
    const ej = window.__town.gramophoneEject('sv_0_0_gramophone');
    const inv = window.__town.debug().state.inventory.slots;
    const idx = inv.findIndex((s) => s?.kind === 'item' && s.itemId === 'disc_relic' && s.relic?.title === 'Plaza Groove');
    const placed = window.__town.placeRelicArtifact(idx, -9.0, -9.0);
    const loose = window.__town.debug().state.artifacts.find((a) => a.relic?.title === 'Plaza Groove');
    const picked = loose ? window.__town.pickupRelicArtifact(loose.artifactId) : 'missing_loose';
    const invAfter = window.__town.debug().state.inventory.slots;
    const backInPack = invAfter.some((s) => s?.kind === 'item' && s.itemId === 'disc_relic' && s.relic?.title === 'Plaza Groove');
    return { ej, placed, foundLoose: !!loose, picked, backInPack };
  });
  report.check('ejected disc, placed as loose SemanticArtifact, and picked back up', !looseRes.ej && !looseRes.placed && looseRes.foundLoose && !looseRes.picked && looseRes.backInPack, JSON.stringify(looseRes));

  const rej = (await debug(w)).state.network?.rejected ?? {};
  const totalRej = Object.values(rej).reduce((a, b) => a + Number(b), 0);
  report.check('zero protocol violations', totalRej === 0, JSON.stringify(rej));
} finally {
  try { daemon?.kill(); } catch { /* ignore */ }
  try { await browser?.close(); } catch { /* ignore */ }
  try { await server?.close(); } catch { /* ignore */ }
  try { await discovery?.close(); } catch { /* ignore */ }
  try { rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* ignore */ }
  report.end();
}
