import { signaling } from './local-signaling.mjs';
// v3.3 survival workshop: browser loads a stove, daemon cooks/takes, downed movement is rejected, daemon revives.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { BAKE_BREAD_RECIPE } from 'tabtown-core';
import { createReport, debug, launch, openTown, serveDist, sleep } from './harness.mjs';

const CLI_PATH = resolve(import.meta.dirname, '../packages/daemon/dist/cli.js');
const ROOM_ID = `e2e-v33s-${randomUUID().slice(0, 10)}`;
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

const report = createReport(`v3.3 survival workshop E2E (room=${ROOM_ID})`);
const tmpDir = mkdtempSync(join(tmpdir(), 'tabtown-e2e-v33s-'));
const identityPath = join(tmpDir, 'citizen.key.json');
writeFileSync(identityPath, JSON.stringify({ displayName: 'RescueBot', bio: 'v3.3 survival workshop citizen' }));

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
  const w = await openTown(browser, `${server.url}?room=${ROOM_ID}`, { relays: discovery.relays, name: 'BrowserCook' });
  const browserPeerId = (await debug(w)).peerId;

  await waitFor(async () => (await debug(w)).links.some((l) => l.peerId === daemonPeerId && l.fast === 'open'), 'browser WebRTC link', 45_000);
  await waitFor(async () => (await readResource(port, 'town://nearby')).some((p) => p.peerId === browserPeerId), 'daemon sees browser', 20_000);
  report.check('browser and daemon share the room', true);

  const stoveId = await w.page.evaluate(() => window.__town.debug().state.artifacts.find((a) => a.catalogId === 'cooking_stove')?.artifactId);
  report.check('cooking stove is present', !!stoveId, stoveId);

  await w.page.evaluate(([x, z]) => {
    window.__town.body.reset();
    Object.assign(window.__town.self.pos, { x, z });
    window.__town.debugGive('raw_meat', 1);
    window.__town.debugGive('timber', 1);
  }, [STOVE.x, STOVE.z]);

  const insertErr = await w.page.evaluate((id) => {
    const a = window.__town.stationInsert(id, 'input', 'raw_meat', 1);
    const b = window.__town.stationInsert(id, 'fuel', 'timber', 1);
    return a || b;
  }, stoveId);
  report.check('browser inserted raw meat and timber', insertErr == null, String(insertErr));

  const cooking = await waitFor(async () => {
    const arts = await readResource(port, 'town://artifacts');
    const stove = arts.find((a) => a.artifactId === stoveId);
    const summary = stove?.stationSummary ?? '';
    return summary.includes('raw_meat') || summary.includes('burning') || summary.includes('cooked_meat') ? summary : null;
  }, 'daemon observes stove load', 20_000);
  report.check('daemon sees live stove state', /raw_meat|burning|cooked_meat/.test(cooking), cooking);

  await waitFor(async () => {
    const arts = await readResource(port, 'town://artifacts');
    return arts.find((a) => a.artifactId === stoveId)?.stationSummary?.includes('output=cooked_meat');
  }, 'cooked meat ready', 25_000);

  const moved = await callTool(port, 'move_to', STOVE);
  report.check('daemon walked to the stove', moved.ok === true);
  const browserStove = () => w.page.evaluate(id =>
    window.__town.debug().state.artifacts.find(a => a.artifactId === id), stoveId);
  const daemonStove = async () => (await readResource(port, 'town://artifacts')).find(a => a.artifactId === stoveId);
  const countInPack = async itemId => (await readResource(port, 'town://inventory')).slots
    .reduce((sum, slot) => sum + (slot?.itemId === itemId ? slot.qty : 0), 0);
  const takeOutput = async itemId => {
    const before = await countInPack(itemId);
    const took = await callTool(port, 'artifact_action', { artifactId: stoveId, action: 'station_take', slot: 'output' });
    // In a live room the receipt precedes the winning inventory update.
    report.check(`daemon submitted a claim for ${itemId}`, took.ok && took.data?.claimed && !!took.data.batchId
      && (took.data.pending ? took.data.took === null : took.data.took?.itemId === itemId), JSON.stringify(took));
    await waitFor(async () => {
      const stove = await browserStove();
      const daemon = await daemonStove();
      return stove?.lastActionVerb === 'take' && !stove.station?.smelter?.output && !stove.production?.output
        && daemon && !daemon.station?.smelter?.output && !daemon.production?.output && await countInPack(itemId) === before + 1;
    }, `one ${itemId} redeemed and both stove views cleared`, 15_000);
    const retry = await callTool(port, 'artifact_action', { artifactId: stoveId, action: 'take_output' });
    report.check(`daemon received exactly one ${itemId}`, !retry.ok && retry.error === 'not_available'
      && retry.data?.code === 'LOCKED_PRECONDITION'
      && await countInPack(itemId) === before + 1, JSON.stringify(retry));
  };
  await takeOutput('cooked_meat');

  const flourSlot = await w.page.evaluate(([x, z]) => {
    const town = window.__town;
    Object.assign(town.self.pos, { x, z: z + 1.4 });
    town.debugGive('flour', 2);
    return town.debug().state.inventory.slots.findIndex(s => s?.itemId === 'flour');
  }, [STOVE.x, STOVE.z]);
  await waitFor(async () => (await debug(w)).state.nearbyId === stoveId, 'stove interaction prompt', 10_000);
  await w.page.keyboard.press('KeyF');
  await w.page.locator('.station-panel .station-pack .station-slot').nth(flourSlot).click({ timeout: 8_000 });
  await waitFor(async () => (await daemonStove())?.station?.smelter?.output?.itemId === 'bread', 'daemon sees baked loaf', 15_000);
  await takeOutput('bread');
  await waitFor(async () => Date.now() >= (await browserStove()).production.lastBakedAt + BAKE_BREAD_RECIPE.cooldownMs,
    'baking cooldown', 10_000);
  await w.page.keyboard.press(`Digit${flourSlot + 1}`);
  await waitFor(async () => (await browserStove())?.station?.smelter?.output?.itemId === 'bread', 'keyboard bake', 8_000);
  await w.page.keyboard.press('Space');
  await waitFor(async () => !(await browserStove())?.station?.smelter?.output, 'player takes second loaf', 8_000);
  const slots = (await debug(w)).state.inventory.slots;
  report.check('number key bakes once and Space collects one loaf', slots.some(s => s?.itemId === 'bread' && s.qty === 1)
    && !slots.some(s => s?.itemId === 'flour'));
  await w.page.keyboard.press('Escape');

  await w.page.evaluate(() => window.__town.debugSetVitals(0, 12));
  await waitFor(async () => {
    const near = await readResource(port, 'town://nearby');
    return near.find((p) => p.peerId === browserPeerId && (p.vitalState === 'downed' || p.hp === 0));
  }, 'daemon sees downed browser', 25_000);
  const downedDbg = await debug(w);
  report.check('browser stays downed with no auto respawn', downedDbg.state.vitalState === 'downed' && downedDbg.state.hp === 0);

  const before = (await readResource(port, 'town://nearby')).find((p) => p.peerId === browserPeerId)?.pos;
  await w.page.evaluate(() => {
    window.__town.self.pos.x += 4;
  });
  await sleep(1200);
  const after = (await readResource(port, 'town://nearby')).find((p) => p.peerId === browserPeerId)?.pos;
  const drifted = before && after ? Math.hypot(after.x - before.x, after.z - before.z) : 99;
  report.check('downed movement rejected by validator', drifted < 0.6, `drift=${drifted.toFixed(2)}`);

  const targetId = (await readResource(port, 'town://nearby')).find((p) => p.peerId === browserPeerId)?.actorId;
  await w.page.evaluate(([x, z]) => {
    window.__town.self.pos.x = x;
    window.__town.self.pos.z = z;
  }, [STOVE.x, STOVE.z]);
  await callTool(port, 'move_to', { x: STOVE.x + 0.4, z: STOVE.z });
  const revived = await callTool(port, 'revive_actor', { targetId, itemId: 'cooked_meat' });
  report.check('daemon revive_actor succeeded', revived.ok === true, JSON.stringify(revived));
  await waitFor(async () => {
    const d = await debug(w);
    return d.state.vitalState !== 'downed' && d.state.hp >= 25;
  }, 'browser revived', 15_000);
  report.check('browser stood back up after rescue', true);

  const rej = (await debug(w)).state.network?.rejected ?? {};
  const totalRej = Object.values(rej).reduce((a, b) => a + Number(b), 0);
  report.check('zero protocol violations', totalRej === 0, JSON.stringify(rej));
} catch (err) {
  report.check('v3.3 survival E2E completed without error', false, err instanceof Error ? err.message : String(err));
  if (daemonLogs.length) report.info(`daemon logs:\n${daemonLogs.slice(-20).join('\n')}`);
} finally {
  if (daemon && daemon.exitCode === null && daemon.signalCode === null) daemon.kill('SIGINT');
  await browser?.close().catch(() => {});
  server?.close?.();
  rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  discovery.close();
  report.end();
}
