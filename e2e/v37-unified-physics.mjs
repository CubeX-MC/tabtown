import { signaling } from './local-signaling.mjs';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createReport, debug, launch, openTown, serveDist, sleep } from './harness.mjs';

const CLI_PATH = resolve(import.meta.dirname, '../packages/daemon/dist/cli.js');
const ROOM_ID = `e2e-v37-${randomUUID().slice(0, 10)}`;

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

const report = createReport(`v3.7 unified physics E2E (room=${ROOM_ID})`);
const tmpDir = mkdtempSync(join(tmpdir(), 'tabtown-e2e-v37-'));
const identityPath = join(tmpDir, 'citizen.key.json');
writeFileSync(identityPath, JSON.stringify({ displayName: 'HaulDaemon', bio: 'v3.7 physics peer' }));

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
  const w = await openTown(browser, `${server.url}?room=${ROOM_ID}`, { relays: discovery.relays, name: 'Hauler' });
  await waitFor(
    async () => (await debug(w)).links.some((l) => l.peerId === daemonPeerId && l.fast === 'open'),
    'browser WebRTC link to daemon',
    45_000,
  );

  const seeds = await w.page.evaluate(() => {
    const arts = window.__town.debug().state.artifacts;
    const bench = arts.find((a) => a.artifactId === 'world_0_0_bench_1');
    const piano = arts.find((a) => a.artifactId === 'sv_0_0_upright_piano');
    const hall = arts.find((a) => a.buildingKind === 'town_hall');
    return {
      benchMass: bench?.physics?.massKg, benchHp: bench?.physics?.durability,
      pianoMass: piano?.physics?.massKg, hallMass: hall?.physics?.massKg, hallId: hall?.artifactId,
    };
  });
  report.check('starter bench, piano, and town hall are unified artifacts with mass', seeds.benchMass > 5 && seeds.pianoMass === 260 && seeds.hallMass > 10_000, JSON.stringify(seeds));

  const daemonArts = await readResource(port, 'town://artifacts');
  const daemonBench = daemonArts.find((a) => a.artifactId === 'world_0_0_bench_1');
  report.check('daemon town://artifacts lists continuous physics', !!daemonBench?.physics?.massKg && !!daemonBench?.physics?.durability, JSON.stringify(daemonBench?.physics));

  const haul = await w.page.evaluate(async () => {
    const piano = window.__town.debug().state.artifacts.find((a) => a.artifactId === 'sv_0_0_upright_piano');
    window.__town.self.pos.x = piano.pos.x + 0.8;
    window.__town.self.pos.z = piano.pos.z;
    const writes0 = window.__town.haulYjsWrites();
    const err = window.__town.startHaul('sv_0_0_upright_piano');
    const before = window.__town.debug().activeHauls.find((h) => h.artifactId === 'sv_0_0_upright_piano');
    return { err, writes0, aloneForce: before?.totalForce ?? 0, aloneSpeed: before?.speedMultiplier ?? 0, x: piano.pos.x, z: piano.pos.z };
  });
  report.check('browser started hauling the piano', !haul.err, JSON.stringify(haul));

  await callTool(port, 'move_to', { x: haul.x + 1.1, z: haul.z });
  const assisted = await callTool(port, 'assist_haul', { artifactId: 'sv_0_0_upright_piano' });
  const afterAssist = await waitFor(async () => {
    const live = await w.page.evaluate(() => window.__town.debug().activeHauls.find((h) => h.artifactId === 'sv_0_0_upright_piano'));
    return live && live.helperIds.length >= 1 && live.totalForce > haul.aloneForce ? live : null;
  }, 'assisted haul force', 8_000, 200).catch(() => null);
  report.check('daemon assist raises total force', assisted.ok && !!afterAssist, JSON.stringify({ assisted, afterAssist }));

  const moved = await w.page.evaluate(async (start) => {
    const writesBefore = window.__town.haulYjsWrites();
    const t0 = performance.now();
    while (performance.now() - t0 < 2500) {
      window.__town.self.pos.x += 0.08;
      await new Promise((r) => setTimeout(r, 40));
    }
    const haulNow = window.__town.debug().activeHauls.find((h) => h.artifactId === 'sv_0_0_upright_piano');
    return { writesBefore, writesAfter: window.__town.haulYjsWrites(), dx: (haulNow?.x ?? start.x) - start.x, x: haulNow?.x, z: haulNow?.z };
  }, { x: haul.x, z: haul.z });
  report.check('haul moved without Yjs tick spam', moved.writesAfter === moved.writesBefore && moved.dx > 0.4, JSON.stringify(moved));

  const finishErr = await w.page.evaluate(() => window.__town.finishHaul('sv_0_0_upright_piano'));
  const finished = await waitFor(async () => {
    const snap = await w.page.evaluate((pose) => {
      const synced = window.__town.debug().syncedArtifact('sv_0_0_upright_piano');
      return { x: synced?.pos?.x, writes: window.__town.haulYjsWrites(), pose };
    }, moved);
    return snap.x != null && Math.abs(snap.x - (moved.x ?? 0)) < 0.2 ? snap : null;
  }, 'finished piano pose', 5_000, 100).catch(async () => w.page.evaluate(() => ({ x: window.__town.debug().syncedArtifact('sv_0_0_upright_piano')?.pos?.x, writes: window.__town.haulYjsWrites() })));
  report.check('finish_haul writes the final pose once', !finishErr && Math.abs((finished.x ?? 0) - (moved.x ?? 0)) < 0.2 && finished.writes === moved.writesAfter + 1, JSON.stringify({ finishErr, finished }));

  const strain = await w.page.evaluate(async (hallId) => {
    const hall = window.__town.debug().state.artifacts.find((a) => a.artifactId === hallId);
    window.__town.self.pos.x = hall.pos.x + 1.2;
    window.__town.self.pos.z = hall.pos.z;
    const err = window.__town.startHaul(hallId);
    await new Promise((r) => setTimeout(r, 200));
    const live = window.__town.debug().activeHauls.find((h) => h.artifactId === hallId);
    const x0 = live?.x;
    window.__town.self.pos.x += 2;
    await new Promise((r) => setTimeout(r, 250));
    const after = window.__town.debug().activeHauls.find((h) => h.artifactId === hallId);
    window.__town.finishHaul(hallId);
    return { err, canMove: after?.canMove, strain01: after?.strain01, anchored: Math.abs((after?.x ?? 0) - (x0 ?? 0)) < 0.05 };
  }, seeds.hallId);
  report.check('one actor cannot budge a town building', !strain.err && strain.canMove === false && strain.strain01 === 1 && strain.anchored, JSON.stringify(strain));

  const damage = await w.page.evaluate(async () => {
    const bench = window.__town.debug().state.artifacts.find((a) => a.artifactId === 'world_0_0_bench_1');
    window.__town.self.pos.x = bench.pos.x + 0.6;
    window.__town.self.pos.z = bench.pos.z;
    const before = bench.physics.durability;
    const err = window.__town.damageArtifact('world_0_0_bench_1');
    const started = performance.now();
    let after = before;
    while (performance.now() - started < 1500) {
      after = window.__town.debug().state.artifacts.find((a) => a.artifactId === 'world_0_0_bench_1')?.physics?.durability ?? after;
      if (after < before) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    return { err, before, after, x: bench.pos.x, z: bench.pos.z };
  });
  report.check('browser damaged the wooden bench', !damage.err && damage.after < damage.before, JSON.stringify(damage));
  await sleep(600);
  await callTool(port, 'move_to', { x: damage.x + 0.7, z: damage.z });
  const repaired = await callTool(port, 'repair_artifact', { artifactId: 'world_0_0_bench_1', itemId: 'timber' });
  report.check('daemon repaired the bench', repaired.ok === true, JSON.stringify(repaired));

  const smashed = await w.page.evaluate(async () => {
    const minted = await window.__town.mintRelic({
      title: 'Shelf Note', kind: 'text', form: 'book', ext: '.md',
      bytes: new TextEncoder().encode('# Shelf Note\nKeep the pointer.'),
      intoBackpack: true,
    });
    const inv = window.__town.debug().state.inventory.slots;
    const idx = inv.findIndex((s) => s?.kind === 'item' && s.relic?.title === 'Shelf Note');
    const target = window.__town.debug().state.artifacts.find(a => a.artifactId === 'sv_0_0_bookshelf');
    Object.assign(window.__town.self.pos, { x: target.pos.x + 0.6, z: target.pos.z });
    const put = window.__town.shelfInsert('sv_0_0_bookshelf', idx);
    const shelf = window.__town.debug().state.artifacts.find((a) => a.artifactId === 'sv_0_0_bookshelf');
    const cid = shelf?.station?.bookshelf?.slots?.find(Boolean)?.cid;
    window.__town.self.pos.x = shelf.pos.x + 0.6;
    window.__town.self.pos.z = shelf.pos.z;
    let guard = 0;
    while (guard < 40) {
      const live = window.__town.debug().state.artifacts.find((a) => a.artifactId === 'sv_0_0_bookshelf');
      if (!live || (live.physics?.durability ?? 0) <= 0) break;
      window.__town.self.pos.x = shelf.pos.x + 0.6;
      window.__town.self.pos.z = shelf.pos.z;
      window.__town.damageArtifact('sv_0_0_bookshelf');
      guard += 1;
      await new Promise((r) => setTimeout(r, 480));
    }
    const gone = !window.__town.debug().state.artifacts.some((a) => a.artifactId === 'sv_0_0_bookshelf');
    const ejected = window.__town.debug().state.artifacts.find((a) => a.relic?.cid === cid);
    const incidents = window.__town.debug().state.incidents ?? [];
    const log = window.__town.debug().state.worldLog ?? [];
    return { minted, put, cid, gone, ejected: ejected?.relic?.cid, incidents: incidents.length, log: log.some((e) => String(e.text).includes('Bookshelf') || String(e.text).includes('书架')) };
  });
  report.check('smashed bookshelf ejected the book and recorded an incident', !smashed.minted && !smashed.put && !!smashed.cid && smashed.gone && smashed.ejected === smashed.cid && smashed.incidents > 0 && smashed.log, JSON.stringify(smashed));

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
