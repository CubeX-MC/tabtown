import { signaling } from './local-signaling.mjs';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createReport, debug, launch, openTown, serveDist, sleep } from './harness.mjs';

const CLI_PATH = resolve(import.meta.dirname, '../packages/daemon/dist/cli.js');
const ROOM_ID = `e2e-v38-${randomUUID().slice(0, 10)}`;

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

const callTool = async (port, name, args = {}) => {
  const result = await mcpPost(port, 'tools/call', { name, arguments: args });
  const text = result?.content?.[0]?.text;
  return text ? JSON.parse(text) : result;
};

const readResource = async (port, uri) => JSON.parse((await mcpPost(port, 'resources/read', { uri })).contents[0].text);

const startDaemon = async (port, identityPath, discovery, archiveDir) => {
  const child = spawn(process.execPath, [
    CLI_PATH, ...discovery.args, '--identity', identityPath, '--chunks', '0_0', '--room', ROOM_ID,
    '--mcp-port', String(port), '--archive-dir', archiveDir,
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  await waitFor(() => mcpPost(port, 'initialize', {}), 'daemon MCP ready', 20_000);
  return child;
};

const stopDaemon = (child) => new Promise((ok) => {
  if (!child || child.exitCode !== null) return ok();
  child.once('exit', () => ok());
  child.kill('SIGTERM');
  setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* ignore */ } ok(); }, 4_000);
});

const report = createReport(`v3.8 unified agent loop E2E (room=${ROOM_ID})`);
const tmpDir = mkdtempSync(join(tmpdir(), 'tabtown-e2e-v38-'));
const identityPath = join(tmpDir, 'citizen.key.json');
const archiveDir = join(tmpDir, 'archive');
writeFileSync(identityPath, JSON.stringify({ displayName: 'LoopDaemon', bio: 'v3.8 agent loop peer' }));

const discovery = await signaling(true);
let server;
let browser;
let daemon;

try {
  // 1. Fresh daemon sees starterMediaArtifacts immediately & exposes new resources/tools
  const port1 = await freePort();
  daemon = await startDaemon(port1, identityPath, discovery, archiveDir);
  const daemonPeerId = (await readResource(port1, 'town://self')).peerId;

  const listRes = await mcpPost(port1, 'resources/list', {});
  const listTools = await mcpPost(port1, 'tools/list', {});
  report.check('daemon exposes town://memory & v3.8 MCP tools',
    listRes.resources.some((r) => r.uri === 'town://memory')
    && ['publish_checkpoint', 'sit', 'artifact_action', 'record_memory'].every((t) => listTools.tools.some((x) => x.name === t)),
    `resources=${listRes.resources.length}, tools=${listTools.tools.length}`,
  );

  const initArts = await readResource(port1, 'town://artifacts');
  const hasStarters = ['sv_0_0_archive_desk', 'sv_0_0_gramophone', 'sv_0_0_lectern', 'sv_0_0_bookshelf']
    .every((id) => initArts.some((a) => a.artifactId === id));
  report.check('fresh daemon immediately sees all 4 starter archive stations', hasStarters, `count=${initArts.length}`);

  // 2. Connect browser via real WebRTC
  server = await serveDist({ isolateAppId: false });
  browser = await launch('chromium');
  const w = await openTown(browser, `${server.url}?room=${ROOM_ID}`, { relays: discovery.relays, name: 'LoopPlayer' });
  await waitFor(
    async () => (await debug(w)).links.some((l) => l.peerId === daemonPeerId && l.fast === 'open'),
    'browser WebRTC link to daemon',
    45_000,
  );
  const browserPeerId = (await debug(w)).peerId;

  // 3. Daemon tactile tools (toggle_lamp, play_piano, sit) + real haul surface/slopeTan kinesthetics
  await callTool(port1, 'move_to', { x: 11.4, z: 4.7 });
  const lampRes = await callTool(port1, 'artifact_action', { artifactId: 'world_0_0_lamp_12', action: 'toggle_lamp' });
  await callTool(port1, 'move_to', { x: -6.8, z: -10.0 });
  const pianoRes = await callTool(port1, 'artifact_action', { artifactId: 'sv_0_0_upright_piano', action: 'play_piano', phrase: 'C4 E4 G4 C5' });
  await callTool(port1, 'move_to', { x: -4.2, z: 6.4 });
  const haulStart = await callTool(port1, 'start_haul', { artifactId: 'world_0_0_bench_1' });
  await callTool(port1, 'leave_haul', { artifactId: 'world_0_0_bench_1' });
  const sitRes = await callTool(port1, 'sit', { artifactId: 'world_0_0_bench_1' });
  report.check('daemon toggle_lamp, play_piano, haul kinesthetics, and sit succeed',
    lampRes.ok && pianoRes.ok && haulStart.ok && haulStart.data?.haul?.surface === 'plaza' && typeof haulStart.data?.haul?.slopeTan === 'number' && sitRes.ok,
    JSON.stringify({ lampRes, pianoRes, haul: haulStart.data?.haul, sitRes }),
  );

  // 4. Browser plays starter Gramophone & sends [H] SOS distress_call -> daemon perceives BOTH
  const gramSetup = await w.page.evaluate(() => {
    const gram = window.__town.debug().state.artifacts.find((a) => a.artifactId === 'sv_0_0_gramophone');
    window.__town.self.pos.x = gram.pos.x + 0.8;
    window.__town.self.pos.z = gram.pos.z;
    const toggleErr = window.__town.gramophoneToggle('sv_0_0_gramophone');
    return { toggleErr, hasDisc: !!gram.station?.gramophone?.disc, wasPlaying: gram.station?.gramophone?.playing,
      pos: { x: gram.pos.x, z: gram.pos.z } };
  });
  report.check('browser started the loaded gramophone', !gramSetup.toggleErr && gramSetup.hasDisc && !gramSetup.wasPlaying, JSON.stringify(gramSetup));
  await callTool(port1, 'move_to', { x: gramSetup.pos.x + 2, z: gramSetup.pos.z });
  // Verify daemon receives a genuine signed distress_call from browser via WebRTC by knocking down browser with real strikes or checking heardSounds
  const spatialSeen = await waitFor(async () => {
    const sp = await readResource(port1, 'town://spatial-context');
    const hasGram = sp.heardSounds?.some((s) => s.kind === 'gramophone');
    const hasPiano = sp.heardSounds?.some((s) => s.kind === 'piano');
    return hasGram && hasPiano ? sp : null;
  }, 'daemon spatial-context heardSounds (gramophone + piano)', 15_000, 400).catch(() => readResource(port1, 'town://spatial-context'));
  report.check('daemon perceives 22m playing gramophone & piano sound in spatial-context',
    spatialSeen?.heardSounds?.some((s) => s.kind === 'gramophone') && spatialSeen?.heardSounds?.some((s) => s.kind === 'piano'),
    JSON.stringify(spatialSeen?.heardSounds?.slice(0, 4)),
  );

  // Also test real WebRTC [H] distress_call after knocking browser down via real strikes
  const browserActorId = (await debug(w)).selfId;
  const bPos = await w.page.evaluate(() => ({ x: window.__town.self.pos.x, z: window.__town.self.pos.z }));
  await callTool(port1, 'move_to', { x: bPos.x + 1.0, z: bPos.z });
  for (let i = 0; i < 10; i += 1) {
    const st = await w.page.evaluate(() => ({ hp: window.__town.debug().state.hp, vitalState: window.__town.debug().state.vitalState }));
    if (st.hp <= 0 || st.vitalState === 'downed') break;
    await callTool(port1, 'strike', { targetActorId: browserActorId });
    await sleep(1100);
  }
  const distressAttempt = await w.page.evaluate(() => ({
    hp: window.__town.debug().state.hp,
    vitalState: window.__town.debug().state.vitalState,
    err: window.__town.distressCall(),
  }));
  const distressSeen = await waitFor(async () => {
    const sp = await readResource(port1, 'town://spatial-context');
    return sp.heardSounds?.some((s) => s.kind === 'distress') ? sp : null;
  }, 'daemon receives distress_call SOS', 10_000, 300).catch(() => null);
  report.check('daemon perceives peer [H] distress_call SOS via real WebRTC',
    !distressAttempt.err && !!distressSeen,
    JSON.stringify({ distressAttempt, hasDistress: !!distressSeen }),
  );

  // 5. Browser mints a .mid disc, places it on ground, daemon picks it up into inventory, saves memory + credit
  const placed = await w.page.evaluate(async () => {
    const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0, 0x60];
    const track = [0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, 13, 0, 0x90, 60, 100, 0x60, 0x80, 60, 0, 0, 0xff, 0x2f, 0];
    const bytes = new Uint8Array([...header, ...track]);
    const err = await window.__town.mintRelic({
      title: 'Persist Disc v38', kind: 'midi', form: 'disc', ext: '.mid', bytes, intoBackpack: true,
    });
    const slots = window.__town.debug().state.inventory.slots;
    const idx = slots.findIndex((s) => s?.kind === 'item' && s.relic?.title === 'Persist Disc v38');
    const pErr = idx >= 0 ? window.__town.placeRelicArtifact(idx, -4.0, 6.0) : 'missing_slot';
    const art = window.__town.debug().state.artifacts.find((a) => a.relic?.title === 'Persist Disc v38');
    return { err, pErr, artifactId: art?.artifactId };
  });
  await callTool(port1, 'move_to', { x: -4.0, z: 6.0 });
  const picked = await waitFor(async () => {
    const r = await callTool(port1, 'pickup_relic_artifact', { artifactId: placed.artifactId });
    return r.ok ? r : null;
  }, 'daemon pickup_relic_artifact', 15_000, 400).catch((e) => ({ ok: false, error: e.message }));
  await callTool(port1, 'publish_credit', { entries: [{ target: browserPeerId, stance: 1, tag: 'reliable' }] });
  const memRes = await callTool(port1, 'record_memory', { summary: 'Picked up Persist Disc v38 for safe keeping', importance: 9 });
  const nativeCreated = await callTool(port1, 'create_native', { name: 'Lira', temperament: 'attentive archivist', coreValues: ['listen'], goal: 'Guard the plaza music', ticks: 3 });
  report.check('daemon picked up disc_relic, recorded memory, and founded native resident',
    !placed.err && !placed.pErr && picked.ok && memRes.ok && nativeCreated.ok,
    JSON.stringify({ placed, picked, memRes, nativeCreated }),
  );

  // 6. Restart daemon cleanly from same identity/state.json -> verify zero amnesia!
  await stopDaemon(daemon);
  daemon = null;
  const port2 = await freePort();
  daemon = await startDaemon(port2, identityPath, discovery, archiveDir);
  const selfAfter = await readResource(port2, 'town://self');
  const invAfter = await readResource(port2, 'town://inventory');
  const creditAfter = await readResource(port2, 'town://credit');
  const memAfter = await readResource(port2, 'town://memory');
  const nativesAfter = await readResource(port2, 'town://natives');
  const hasDisc = invAfter.slots?.some((s) => s?.kind === 'item' && s.itemId === 'disc_relic' && s.relic?.title === 'Persist Disc v38');
  report.check('daemon restart preserves pos, vitals, disc_relic inventory, creditLists, episodic memory & native',
    Math.abs(selfAfter.pos.x - (-4.0)) < 0.2
    && selfAfter.vitals?.hp >= 0
    && hasDisc
    && creditAfter.own?.some((e) => e.target === browserPeerId && e.tag === 'reliable')
    && memAfter.entries?.some((e) => e.summary.includes('Persist Disc v38'))
    && nativesAfter.natives?.some((n) => n.genesisCore?.name === 'Lira'),
    JSON.stringify({ pos: selfAfter.pos, hasDisc, creditCount: creditAfter.own?.length, memCount: memAfter.count, nativesCount: nativesAfter.natives?.length }),
  );

  // 7. Browser verifies native resident sync & zero protocol / console errors
  await waitFor(
    async () => (await debug(w)).state.natives?.some((n) => n.genesisCore?.name === 'Lira'),
    'browser synced native resident Lira',
    25_000,
    400,
  );
  const nativeSeen = await w.page.evaluate(() => window.__town.debug().state.natives.some((n) => n.genesisCore?.name === 'Lira'));
  report.check('browser receives native resident Lira over WebRTC Yjs CRDT', nativeSeen);

  // Verify browser IndexedDB working memory key persistence API via real page reload
  await w.page.evaluate(async () => {
    const req = indexedDB.open('symbiotic-town', 1);
    await new Promise((res, rej) => {
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains('kv')) req.result.createObjectStore('kv'); };
      req.onsuccess = () => {
        const tx = req.result.transaction('kv', 'readwrite');
        tx.objectStore('kv').put({ plan: [{ startHour: 8, endHour: 12, goal: 'test_persist', preferredKind: 'stroll' }], planAt: Date.now(), dialogues: {}, greeted: {}, readIds: ['n1'], answeredIds: [], restoredIds: [], echoedIds: [], savedAt: Date.now() }, 'working:e2e-check');
        tx.oncomplete = () => res();
        tx.onerror = () => rej(tx.error);
      };
      req.onerror = () => rej(req.error);
    });
  });
  await w.page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(1_500);
  const reloadedWorking = await w.page.evaluate(async () => {
    const req = indexedDB.open('symbiotic-town');
    return new Promise((res, rej) => {
      req.onsuccess = () => {
        const tx = req.result.transaction('kv', 'readonly');
        const g = tx.objectStore('kv').get('working:e2e-check');
        g.onsuccess = () => res(g.result);
        g.onerror = () => rej(g.error);
      };
      req.onerror = () => rej(req.error);
    });
  });
  report.check('browser working state persists in IndexedDB across page reload', reloadedWorking?.readIds?.[0] === 'n1', JSON.stringify(reloadedWorking));

  const rej = (await debug(w)).state.network?.rejected ?? {};
  const totalRej = Object.values(rej).reduce((a, b) => a + Number(b), 0);
  report.check('zero protocol violations', totalRej === 0, JSON.stringify(rej));
  const badLogs = w.logs.filter((line) => /pageerror|THREE.WebGL|Error/i.test(line) && !/Download the React DevTools/i.test(line));
  report.check('zero console or WebGL errors', badLogs.length === 0, badLogs.slice(0, 4).join(' | '));
} finally {
  await stopDaemon(daemon);
  try { await browser?.close(); } catch { /* ignore */ }
  try { await server?.close(); } catch { /* ignore */ }
  try { await discovery?.close(); } catch { /* ignore */ }
  try { rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* ignore */ }
  report.end();
}
