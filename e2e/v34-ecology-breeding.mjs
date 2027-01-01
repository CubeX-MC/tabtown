import { signaling } from './local-signaling.mjs';
// v3.4 ecology: browser plants/waters/harvests, breeds sheep with the daemon shepherd, then cooks hunt/collect produce.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createReport, debug, launch, openTown, serveDist, sleep } from './harness.mjs';

const CLI_PATH = resolve(import.meta.dirname, '../packages/daemon/dist/cli.js');
const ROOM_ID = `e2e-v34e-${randomUUID().slice(0, 10)}`;
/** 有人同屏时，收割和打猎的所得要等共享写入确认后才到账 */
const SETTLE_MS = 600;
const PLANT = { x: 9.4, z: 16.2 };
const SHEEP_A = { id: 'animal_0_0_sheep_1', x: 20.4, z: 15.6 };
const SHEEP_B = { id: 'animal_0_0_sheep_2', x: 22.0, z: 16.8 };
const CHICKEN = { id: 'animal_0_0_chicken_1', x: 16.2, z: 16.4 };
const STOVE = { x: 8.8, z: -4.2 };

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
const callTool = async (port, name, args = {}) => (await mcpPost(port, 'tools/call', { name, arguments: args })).structuredContent;
const countItem = (inv, itemId) => (inv?.slots ?? []).reduce((n, s) => n + (s?.kind === 'item' && s.itemId === itemId ? s.qty : 0), 0);

const report = createReport(`v3.4 ecology breeding E2E (room=${ROOM_ID})`);
const tmpDir = mkdtempSync(join(tmpdir(), 'tabtown-e2e-v34e-'));
const identityPath = join(tmpDir, 'citizen.key.json');
writeFileSync(identityPath, JSON.stringify({ displayName: 'ShepherdBot', bio: 'v3.4 ecology citizen' }));

const discovery = await signaling(true);
let server;
let browser;
let daemon;
const daemonLogs = [];

try {
  const port = await freePort();
  daemon = spawn(process.execPath, [
    CLI_PATH, ...discovery.args, '--identity', identityPath, '--chunks', '0_0', '--room', ROOM_ID, '--mcp-port', String(port),
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  daemon.stdout.on('data', (d) => daemonLogs.push(`[out] ${String(d).trim()}`));
  daemon.stderr.on('data', (d) => daemonLogs.push(`[err] ${String(d).trim()}`));

  await waitFor(() => mcpPost(port, 'initialize', {}), 'daemon MCP ready', 20_000);
  const daemonPeerId = (await readResource(port, 'town://self')).peerId;

  server = await serveDist({ isolateAppId: false });
  browser = await launch('chromium');
  const w = await openTown(browser, `${server.url}?room=${ROOM_ID}`, { relays: discovery.relays, name: 'BrowserFarmer' });
  const browserPeerId = (await debug(w)).peerId;

  await waitFor(async () => (await debug(w)).links.some((l) => l.peerId === daemonPeerId && l.fast === 'open'), 'browser WebRTC link', 45_000);
  await waitFor(async () => (await readResource(port, 'town://nearby')).some((p) => p.peerId === browserPeerId), 'daemon sees browser', 20_000);
  report.check('browser and daemon share the room', true);

  const eco0 = await waitFor(async () => {
    const eco = await readResource(port, 'town://ecology');
    return eco?.crops?.length >= 8 && eco?.animals?.length >= 6 ? eco : null;
  }, 'seed ecology visible', 20_000);
  report.check('deterministic starter crops and fauna', eco0.crops.length >= 8 && eco0.animals.length >= 6, JSON.stringify({ crops: eco0.crops.length, animals: eco0.animals.length }));
  report.check('carrying capacity is 14', eco0.capacity?.max === 14, JSON.stringify(eco0.capacity));
  report.check('daemon is preferred shepherd', eco0.shepherd === daemonPeerId, String(eco0.shepherd));

  await w.page.evaluate(([x, z]) => {
    window.__town.body.reset();
    Object.assign(window.__town.self.pos, { x, z });
    window.__town.debugGive('wheat_seed', 1);
  }, [PLANT.x, PLANT.z]);
  const planted = await w.page.evaluate(([x, z]) => window.__town.plantCrop(x, z, 'wheat'), [PLANT.x, PLANT.z]);
  report.check('browser planted wheat', planted == null, String(planted));
  const plotId = await waitFor(async () => {
    const crops = (await debug(w)).state.crops ?? [];
    return crops.find((c) => Math.hypot(c.x - PLANT.x, c.z - PLANT.z) < 0.2)?.id ?? null;
  }, 'planted plot id', 10_000);
  const watered = await w.page.evaluate((id) => window.__town.waterCrop(id), plotId);
  report.check('browser watered the plot', watered == null, String(watered));
  await w.page.evaluate((id) => window.__town.debugRipenCrop(id), plotId);
  const beforeSeeds = countItem((await debug(w)).state.inventory, 'wheat_seed');
  const harvested = await w.page.evaluate((id) => window.__town.harvestCrop(id), plotId);
  report.check('browser harvested ripe wheat', harvested == null, String(harvested));
  await sleep(SETTLE_MS);
  const after = (await debug(w)).state.inventory;
  report.check('harvest granted wheat and seeds once', countItem(after, 'wheat') >= 2 && countItem(after, 'wheat_seed') === beforeSeeds + 2, JSON.stringify({ wheat: countItem(after, 'wheat'), seeds: countItem(after, 'wheat_seed'), beforeSeeds }));
  const again = await w.page.evaluate((id) => window.__town.harvestCrop(id), plotId);
  report.check('second harvest rejected with no duplicate seeds', again != null && countItem((await debug(w)).state.inventory, 'wheat_seed') === beforeSeeds + 2, String(again));

  await waitFor(async () => {
    const eco = await readResource(port, 'town://ecology');
    return !eco.crops.some((c) => c.id === plotId);
  }, 'daemon sees harvested plot gone', 20_000);

  await w.page.evaluate(() => window.__town.debugGive('wheat', 2));
  const liveA = await w.page.evaluate((id) => window.__town.debug().animalsLive.find((a) => a.id === id), SHEEP_A.id);
  await w.page.evaluate((p) => Object.assign(window.__town.self.pos, { x: p.x, z: p.z }), liveA ?? SHEEP_A);
  const fedA = await w.page.evaluate((id) => window.__town.feedAnimal(id, 'wheat'), SHEEP_A.id);
  const liveB = await w.page.evaluate((id) => window.__town.debug().animalsLive.find((a) => a.id === id), SHEEP_B.id);
  await w.page.evaluate((p) => Object.assign(window.__town.self.pos, { x: p.x, z: p.z }), liveB ?? SHEEP_B);
  const fedB = await w.page.evaluate((id) => window.__town.feedAnimal(id, 'wheat'), SHEEP_B.id);
  report.check('browser fed both adult sheep', fedA == null && fedB == null, JSON.stringify({ fedA, fedB }));

  const baby = await waitFor(async () => {
    const browserBaby = ((await debug(w)).state.animals ?? []).find((a) => a.species === 'sheep' && a.bornAt > 1_000 && a.alive);
    const eco = await readResource(port, 'town://ecology');
    const daemonBaby = (eco.animals ?? []).find((a) => a.species === 'sheep' && a.bornAt > 1_000 && a.alive);
    return browserBaby && daemonBaby && browserBaby.id === daemonBaby.id ? { browserBaby, eco } : null;
  }, 'newborn sheep synced to both peers', 25_000);
  report.check('baby sheep synced browser and daemon', !!baby, JSON.stringify(baby?.browserBaby));
  report.check('chunk stays within carrying capacity', (baby?.eco.capacity?.count ?? 99) <= 14, JSON.stringify(baby?.eco.capacity));

  let meat = countItem((await debug(w)).state.inventory, 'raw_meat');
  for (let i = 0; i < 4 && meat < 1; i += 1) {
    const liveC = await w.page.evaluate((id) => window.__town.debug().animalsLive.find((a) => a.id === id && a.alive), CHICKEN.id);
    if (!liveC) break;
    await w.page.evaluate((p) => Object.assign(window.__town.self.pos, { x: p.x, z: p.z }), liveC);
    await w.page.evaluate((id) => window.__town.huntAnimal(id), CHICKEN.id);
    await sleep(SETTLE_MS);
    meat = countItem((await debug(w)).state.inventory, 'raw_meat');
  }
  report.check('hunting dropped raw meat', meat >= 1, String(meat));

  await w.page.evaluate(([x, z]) => {
    Object.assign(window.__town.self.pos, { x, z });
    window.__town.debugGive('timber', 1);
  }, [STOVE.x, STOVE.z]);
  const stoveId = await w.page.evaluate(() => window.__town.debug().state.artifacts.find((a) => a.catalogId === 'cooking_stove')?.artifactId);
  const cooked = await w.page.evaluate((id) => {
    const a = window.__town.stationInsert(id, 'input', 'raw_meat', 1);
    const b = window.__town.stationInsert(id, 'fuel', 'timber', 1);
    return a || b;
  }, stoveId);
  report.check('raw meat went into the cooking stove', cooked == null, String(cooked));
  await waitFor(async () => {
    const arts = await readResource(port, 'town://artifacts');
    return arts.find((a) => a.artifactId === stoveId)?.stationSummary?.includes('cooked_meat') || arts.find((a) => a.artifactId === stoveId)?.stationSummary?.includes('raw_meat');
  }, 'daemon observes stove cook', 20_000);
  report.check('ecology produce entered the workshop loop', true);

  const rej = (await debug(w)).state.network?.rejected ?? {};
  const totalRej = Object.values(rej).reduce((a, b) => a + Number(b), 0);
  report.check('zero protocol violations', totalRej === 0, JSON.stringify(rej));
} catch (err) {
  report.check('v3.4 ecology E2E completed without error', false, err instanceof Error ? err.message : String(err));
  if (daemonLogs.length) report.info(`daemon logs:\n${daemonLogs.slice(-20).join('\n')}`);
} finally {
  if (daemon && daemon.exitCode === null && daemon.signalCode === null) daemon.kill('SIGINT');
  await browser?.close().catch(() => {});
  server?.close?.();
  rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  discovery.close();
  report.end();
}
