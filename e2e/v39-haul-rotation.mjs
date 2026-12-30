import { signaling } from './local-signaling.mjs';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createReport, debug, launch, openTown, serveDist, sleep } from './harness.mjs';

const CLI_PATH = resolve(import.meta.dirname, '../packages/daemon/dist/cli.js');
const ROOM_ID = `e2e-v39-${randomUUID().slice(0, 10)}`;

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

const report = createReport(`v3.9 haul rotation & precision orientation E2E (room=${ROOM_ID})`);
const tmpDir = mkdtempSync(join(tmpdir(), 'tabtown-e2e-v39-'));
const identityPath = join(tmpDir, 'citizen.key.json');
writeFileSync(identityPath, JSON.stringify({ displayName: 'RotDaemon', bio: 'v3.9 haul rotation peer' }));

const discovery = await signaling(true);
let server;
let browser;
let daemon;

try {
  const port = await freePort();
  daemon = spawn(process.execPath, [
    CLI_PATH, ...discovery.args, '--identity', identityPath, '--chunks', '0_0', '--room', ROOM_ID,
    '--mcp-port', String(port), '--archive-dir', join(tmpDir, 'archive'),
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  await waitFor(() => mcpPost(port, 'initialize', {}), 'daemon MCP ready', 20_000);
  const daemonPeerId = (await readResource(port, 'town://self')).peerId;

  server = await serveDist({ isolateAppId: false });
  browser = await launch('chromium');
  const w = await openTown(browser, `${server.url}?room=${ROOM_ID}`, { relays: discovery.relays, name: 'Rotator' });
  await waitFor(
    async () => (await debug(w)).links.some((l) => l.peerId === daemonPeerId && l.fast === 'open'),
    'browser WebRTC link to daemon',
    45_000,
  );

  // 1. Start hauling bench, rotate +90° via Q/Q, nudge offset via ArrowUp, verify zero Yjs tick writes
  const start = await w.page.evaluate(() => {
    const bench = window.__town.debug().state.artifacts.find((a) => a.artifactId === 'world_0_0_bench_1');
    // Put player at safe distance south of bench (+Z) so ArrowUp nudges away cleanly
    window.__town.self.pos.x = bench.pos.x;
    window.__town.self.pos.z = bench.pos.z + 1.5;
    window.__town.self.rotY = Math.PI;
    const writes0 = window.__town.haulYjsWrites();
    const err = window.__town.startHaul('world_0_0_bench_1');
    return { err, writes0, x: bench.pos.x, z: bench.pos.z, rot0: bench.rot ?? 0 };
  });
  report.check('browser started hauling plaza bench', !start.err, JSON.stringify(start));

  await w.page.keyboard.press('q');
  await sleep(160);
  await w.page.keyboard.press('q');
  await sleep(160);
  await w.page.keyboard.press('ArrowUp');
  await sleep(220);

  const during = await w.page.evaluate(() => {
    const h = window.__town.debug().activeHauls.find((x) => x.artifactId === 'world_0_0_bench_1');
    return { rot: h?.rot, x: h?.x, z: h?.z, offset: h?.holdOffsetM, writes: window.__town.haulYjsWrites() };
  });
  report.check(
    'Q/Q rotated bench +90 deg and ArrowUp nudged offset with zero Yjs tick writes',
    Math.abs((during.rot ?? 0) - Math.PI / 2) < 0.05 && during.writes === start.writes0 && (during.z ?? 0) < start.z - 0.1,
    JSON.stringify({ start, during }),
  );

  // Confirm ephemeral haul_pose streamed updated rot to daemon town://artifacts
  const daemonHaul = await waitFor(async () => {
    const arts = await readResource(port, 'town://artifacts');
    const b = arts.find((a) => a.artifactId === 'world_0_0_bench_1');
    return b?.activeHaul && Math.abs((b.activeHaul.rot ?? 0) - Math.PI / 2) < 0.08 ? b.activeHaul : null;
  }, 'daemon ephemeral haul_pose rot', 10_000, 200).catch(() => null);
  report.check('daemon received ephemeral haul_pose with rotated angle', !!daemonHaul, JSON.stringify(daemonHaul));

  // 2. Press [E] to drop and commit once to Yjs + Daemon town://artifacts
  await w.page.keyboard.press('e');
  const synced = await waitFor(async () => {
    const s = await w.page.evaluate(() => {
      const art = window.__town.debug().syncedArtifact('world_0_0_bench_1');
      return { rot: art?.rot, x: art?.pos?.x, z: art?.pos?.z, writes: window.__town.haulYjsWrites() };
    });
    return s.rot !== undefined && Math.abs(s.rot - Math.PI / 2) < 0.05 ? s : null;
  }, 'bench rot committed to Yjs', 6_000, 100);
  report.check('finish_haul committed rot once to Yjs', synced.writes === start.writes0 + 1 && Math.abs(synced.rot - Math.PI / 2) < 0.05, JSON.stringify(synced));

  const daemonAfterDrop = await waitFor(async () => {
    const arts = await readResource(port, 'town://artifacts');
    const b = arts.find((a) => a.artifactId === 'world_0_0_bench_1');
    return b && !b.activeHaul && Math.abs((b.rot ?? 0) - Math.PI / 2) < 0.05 ? b : null;
  }, 'daemon committed bench rot', 12_000, 250).catch(() => null);
  report.check('daemon town://artifacts exposes committed bench rot', !!daemonAfterDrop, JSON.stringify(daemonAfterDrop?.rot));

  // Confirm live rotated OBB collider swaps axes cleanly
  const colCheck = await w.page.evaluate(() => {
    const cols = window.__town.getColliders().items;
    const benchCol = cols.find((c) => c.artifactId === 'world_0_0_bench_1');
    return { rot: benchCol?.rot, shape: benchCol?.collider?.shape, colRot: benchCol?.collider?.rot };
  });
  report.check('live OBB collider updated with rotated angle', colCheck.shape === 'obb' && Math.abs((colCheck.colRot ?? 0) - Math.PI / 2) < 0.05, JSON.stringify(colCheck));

  // Sit on newly rotated bench and verify actor sit yaw matches bench rot
  const sitCheck = await w.page.evaluate(async () => {
    const bench = window.__town.debug().state.artifacts.find((a) => a.artifactId === 'world_0_0_bench_1');
    window.__town.self.pos.x = bench.pos.x;
    window.__town.self.pos.z = bench.pos.z + 0.42;
    const sat = window.__town.sit();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return { sat, benchRot: bench.rot, sitYaw: window.__town.self.rotY, pose: window.__town.self.pose, seated: window.__town.body.isSeated() };
  });
  report.check('sitting on rotated bench aligns actor yaw to new rot', sitCheck.seated && sitCheck.pose === 'sit' && Math.abs(sitCheck.sitYaw - Math.PI / 2) < 0.05, JSON.stringify(sitCheck));
  await w.page.evaluate(() => window.__town.body.rise());

  // 3. Attempting to rotate 35,000 kg Town Hall alone keeps rot unchanged
  const hallCheck = await w.page.evaluate(() => {
    const hall = window.__town.debug().state.artifacts.find((a) => a.buildingKind === 'town_hall');
    window.__town.self.pos.x = hall.pos.x + 1.2;
    window.__town.self.pos.z = hall.pos.z;
    const rot0 = hall.rot ?? 0;
    const err = window.__town.startHaul(hall.artifactId);
    const before = window.__town.debug().activeHauls.find((h) => h.artifactId === hall.artifactId);
    const rotErr = window.__town.rotateHaul(Math.PI / 4);
    const after = window.__town.debug().activeHauls.find((h) => h.artifactId === hall.artifactId);
    window.__town.finishHaul(hall.artifactId);
    return { err, rotErr, rot0, canMove: before?.canMove, rotAfter: after?.rot, wobble: !!after?.strainWobbleUntil };
  });
  report.check(
    'cannot rotate 35t Town Hall alone (canMove === false keeps rot unchanged)',
    !hallCheck.err && hallCheck.canMove === false && hallCheck.rotErr === 'cannot_move' && Math.abs((hallCheck.rotAfter ?? 0) - hallCheck.rot0) < 1e-4 && hallCheck.wobble,
    JSON.stringify(hallCheck),
  );

  // 4. Zero protocol violations and zero console/WebGL errors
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
