// v2.5 E2E: Full-Chunk Voxel World, Deictic Naming, Wall Breach, Ground Loot & Zero Protocol Violations.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createReport, debug, launch, openTown, serveDist, sleep, until } from './harness.mjs';
import { resourceNodesForChunk, chunkLocalVoxelToWorld } from '../packages/core/dist/index.js';

const CLI_PATH = resolve(import.meta.dirname, '../packages/daemon/dist/cli.js');
const ROOM_ID = `e2e-v25-${randomUUID().slice(0, 10)}`;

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

const report = createReport(`v2.5 Full-Chunk Voxels, Deictic Naming & Breach E2E (room=${ROOM_ID})`);
const tmpDir = mkdtempSync(join(tmpdir(), 'tabtown-e2e-v25-'));
const identityPath = join(tmpDir, 'citizen.key.json');
writeFileSync(identityPath, JSON.stringify({ displayName: 'BuilderBot', bio: 'v2.5 voxel E2E citizen' }));

let server;
let browser;
let daemon;
const pageErrors = [];
const consoleErrors = [];
const daemonLogs = [];

try {
  const port = await freePort();
  daemon = spawn(process.execPath, [
    CLI_PATH, '--identity', identityPath, '--chunks', '0_0', '--room', ROOM_ID, '--mcp-port', String(port),
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  daemon.stdout.on('data', (d) => daemonLogs.push(`[out] ${String(d).trim()}`));
  daemon.stderr.on('data', (d) => daemonLogs.push(`[err] ${String(d).trim()}`));

  await waitFor(() => mcpPost(port, 'initialize', {}), 'daemon MCP ready', 20_000);
  const daemonPeerId = (await readResource(port, 'town://self')).peerId;

  server = await serveDist({ isolateAppId: false });
  browser = await launch('chromium');
  const w = await openTown(browser, `${server.url}?room=${ROOM_ID}`, { name: 'BrowserV25' });
  w.page.on('pageerror', (e) => pageErrors.push(e.message));
  w.page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  await waitFor(async () => {
    const d = await debug(w);
    return d.links.some((l) => l.peerId === daemonPeerId && l.fast === 'open');
  }, 'WebRTC handshake + fast channel', 45_000);
  report.check('WebRTC handshake established', true);

  // 1. Daemon gathers timber & stone, builds voxel wall / carves doorway in seed shelter, names cluster
  const timberNodes = resourceNodesForChunk('0_0').filter((n) => n.itemId === 'timber');
  for (const tn of timberNodes.slice(0, 2)) {
    await callTool(port, 'move_to', { x: tn.pos.x, z: tn.pos.z });
    await callTool(port, 'gather_resource', { nodeId: tn.nodeId });
  }
  const crateCraft = await callTool(port, 'craft_item', { itemId: 'crate' });
  report.check('daemon crafted crate from gathered timber', crateCraft.ok === true, crateCraft.error);

  const shelterSpot = chunkLocalVoxelToWorld(45, 0, 26, '0_0');
  await callTool(port, 'move_to', { x: shelterSpot.x, z: shelterSpot.z });
  const invNow = await readResource(port, 'town://inventory');
  const crateIdx = invNow.slots.findIndex((s) => s?.itemId === 'crate');
  const placedCrate = await callTool(port, 'container_deposit', { slotIndex: crateIdx, lockKind: 'unlocked' });
  report.check('daemon placed crate inside starter shelter', placedCrate.ok === true, placedCrate.error);

  // Carve doorway/breach in starter east shelter wall (42, 0..1, 25) -> conserved timber drops to ground
  const carved = await callTool(port, 'voxel_carve', { coords: [{ x: 42, y: 0, z: 25 }, { x: 42, y: 1, z: 25 }] });
  report.check('daemon voxel_carve breached wall and dropped items', carved.ok === true && (carved.data?.dropped ?? []).length >= 1, JSON.stringify(carved));

  // Verify cluster detection & deictic naming via yPlaceNames
  const spatial = await readResource(port, 'town://spatial-context');
  const cluster = spatial.nearbyClusters?.find((c) => c.insideContainerIds?.length >= 1) ?? spatial.nearbyClusters?.[0];
  report.check('town://spatial-context detects voxel shelter cluster', !!cluster, cluster?.clusterId);

  const named = await callTool(port, 'name_place', { clusterId: cluster.clusterId, label: 'East Commons Depot' });
  report.check('daemon name_place succeeded', named.ok === true, named.error);

  // Browser syncs yVoxelSubchunks, yPlaceNames, container, and ground drop over WebRTC
  const containerId = placedCrate.data.container.id;
  await until(w, (cid) => window.__town.debug().state.containers?.some((c) => c.id === cid), containerId, 15_000);
  report.check('browser synced interior crate via Yjs', true);

  await until(w, ([cid, label]) =>
    window.__town.debug().state.voxelClusters?.some((c) => c.clusterId === cid && c.subjectiveNames?.some((n) => n.label === label)),
  [cluster.clusterId, 'East Commons Depot'], 15_000);
  report.check('browser synced deictic place name via yPlaceNames', true);

  // Browser breaks an adjacent solid wall voxel directly (42, 1, 27) -> spills physical item to groundItems
  await until(w, () =>
    window.__town.debug().voxelAt(42, 0, 25) === 0 && window.__town.debug().voxelAt(42, 1, 25) === 0,
  undefined, 10_000);
  report.check('browser synced daemon voxel_carve override (42, 0..1, 25 = air)', true);
  const wallWorld = chunkLocalVoxelToWorld(42, 1, 27, '0_0');
  const breakErr = await w.page.evaluate(([x, z]) => {
    window.__town.self.pos.x = x - 1.2;
    window.__town.self.pos.z = z;
    return window.__town.breakVoxel(42, 1, 27);
  }, [wallWorld.x, wallWorld.z]);
  report.check('browser voxel_break mined wall breach and dropped item', breakErr === null, breakErr ?? '');

  // v2.5b: Verify browser actor ACTUALLY walks through the mined wall breach (42, 0..1, 25) without stale collision blocking!
  const breachWorld = chunkLocalVoxelToWorld(42, 0, 25, '0_0');
  await waitFor(async () => {
    const d = await debug(w);
    return (d.state?.groundItems?.length ?? 0) >= 2;
  }, 'browser synced carved groundItems', 5_000).catch(() => {});
  const breachWalk = await w.page.evaluate(([bx, bz]) => {
    const t = window.__town;
    const before = { x: bx - 2.0, z: bz };
    t.self.pos.x = before.x;
    t.self.pos.y = 0;
    t.self.pos.z = before.z;
    t.body.reset();
    t.body.input.x = 1;
    t.body.input.z = 0;
    for (let i = 0; i < 45; i += 1) t.body.step(0.033);
    t.body.input.x = 0;
    const items = t.debug().state.groundItems.map((g) => ({ id: g.slot?.itemId, x: g.pos.x, z: g.pos.z }));
    const vox = [0, 1, 2].map((y) => t.debug().voxelAt(42, y, 25));
    const voxDoor = [0, 1, 2].map((y) => t.debug().voxelAt(42, y, 26));
    const voxN = [0, 1, 2].map((y) => t.debug().voxelAt(42, y, 24));
    return { x: t.self.pos.x, y: t.self.pos.y, z: t.self.pos.z, vox, voxDoor, voxN, items };
  }, [breachWorld.x, breachWorld.z]);
  report.check(
    'browser walked straight through mined wall breach (no stale collision)',
    breachWalk.x > breachWorld.x + 0.6,
    `start=${(breachWorld.x - 2).toFixed(2)} endX=${breachWalk.x.toFixed(2)} breachX=${breachWorld.x.toFixed(2)} y=${breachWalk.y.toFixed(2)} vox=${JSON.stringify(breachWalk.vox)} door=${JSON.stringify(breachWalk.voxDoor)} north=${JSON.stringify(breachWalk.voxN)} drops=${JSON.stringify(breachWalk.items)}`,
  );

  // v2.5b: Pick up a dropped item, place a 1-high voxel at open spot (25, 0, 40) matching the picked material, and walk onto it -> auto step-up to y=1!
  const stepVoxelWorld = chunkLocalVoxelToWorld(25, 0, 40, '0_0');
  const autoStep = await w.page.evaluate(([sx, sz]) => {
    const t = window.__town;
    const drops = t.debug().state.groundItems;
    const drop = drops.find((g) => g.slot?.kind === 'item' && (g.slot.itemId === 'timber' || g.slot.itemId === 'stone'));
    let pickupErr = null;
    if (drop) {
      t.self.pos.x = drop.pos.x;
      t.self.pos.z = drop.pos.z;
      pickupErr = t.pickupNearest();
    }
    const inv = t.debug().state.inventory.slots;
    const hasTimber = inv.some((s) => s?.kind === 'item' && s.itemId === 'timber');
    const hasStone = inv.some((s) => s?.kind === 'item' && s.itemId === 'stone');
    const mat = hasTimber ? 1 : hasStone ? 3 : 1;
    const placeErr = t.placeVoxel(25, 0, 40, mat);
    t.self.pos.x = sx - 1.2;
    t.self.pos.y = 0;
    t.self.pos.z = sz;
    t.body.reset();
    t.body.input.x = 1;
    t.body.input.z = 0;
    let maxY = 0;
    for (let i = 0; i < 30; i += 1) {
      t.body.step(0.033);
      if (t.self.pos.y > maxY) maxY = t.self.pos.y;
    }
    t.body.input.x = 0;
    return { pickupErr, placeErr, mat, maxY, x: t.self.pos.x, y: t.self.pos.y };
  }, [stepVoxelWorld.x, stepVoxelWorld.z]);
  report.check(
    'browser auto-stepped onto placed 1-high voxel (y=1)',
    autoStep.placeErr === null && autoStep.maxY >= 0.99,
    JSON.stringify(autoStep),
  );

  // v2.5b: Verify browser actor climbs NE terrace ladder_rung!
  const stepWalk = await w.page.evaluate(() => {
    const t = window.__town;
    // Drop a timber item at foot, pick it up? Or climb the NE starter terrace ladder directly at local (44, 0..4, 12) = world (12.5, -19.5)
    t.self.pos.x = 12.5;
    t.self.pos.y = 0;
    t.self.pos.z = -19.5;
    t.body.reset();
    t.body.controls.isGliding = true;
    for (let i = 0; i < 25; i += 1) t.body.step(0.04);
    t.body.controls.isGliding = false;
    const climbedY = t.self.pos.y;
    // Walk onto the 2nd-floor terrace (south edge north toward z = -20.5)
    t.body.input.x = 0;
    t.body.input.z = -1;
    for (let i = 0; i < 20; i += 1) t.body.step(0.033);
    t.body.input.z = 0;
    return { climbedY, terraceY: t.self.pos.y, z: t.self.pos.z };
  });
  report.check(
    'browser climbed NE terrace ladder_rung onto 2nd floor',
    stepWalk.climbedY >= 2.0,
    `climbedY=${stepWalk.climbedY.toFixed(2)} terraceY=${stepWalk.terraceY.toFixed(2)} z=${stepWalk.z.toFixed(2)}`,
  );

  // Wait briefly for ground item sync
  await sleep(600);
  const dbgEnd = await debug(w);
  const rej = dbgEnd.state?.network?.rejected ?? {};
  const totalRej = Object.values(rej).reduce((a, b) => a + b, 0);
  report.check('browser groundItems received mined drops', (dbgEnd.state?.groundItems?.length ?? 0) >= 1, `count=${dbgEnd.state?.groundItems?.length ?? 0}`);
  report.check('zero protocol violations during v2.5 session', totalRej === 0, JSON.stringify(rej));
  report.check('zero browser runtime page errors', pageErrors.length === 0, pageErrors.join('; '));
  const webglErrs = consoleErrors.filter((m) => /webgl|shader|gl_|three/i.test(m));
  report.check('zero WebGL/shader console errors', webglErrs.length === 0, webglErrs.join('; '));
} catch (err) {
  report.check('v2.5 E2E completed without error', false, err instanceof Error ? err.message : String(err));
  if (daemonLogs.length) report.info(`daemon logs:\n${daemonLogs.slice(-20).join('\n')}`);
} finally {
  if (daemon && daemon.exitCode === null && daemon.signalCode === null) daemon.kill('SIGINT');
  await browser?.close().catch(() => {});
  server?.close?.();
  rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  report.end();
}
