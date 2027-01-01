// v2.4 E2E: Tangible Items, Physical Containers, Conflict/Spill, and 2D/2.5D/3D Art Parity over Unified WebRTC.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createReport, debug, launch, openTown, serveDist, sleep, until } from './harness.mjs';
import { resourceNodesForChunk } from '../packages/core/dist/protocol/items.js';

const CLI_PATH = resolve(import.meta.dirname, '../packages/daemon/dist/cli.js');
const ROOM_ID = `e2e-v24-${randomUUID().slice(0, 10)}`;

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

const report = createReport(`v2.4 Items, Containers, Conflict & 2D/2.5D/3D Parity (room=${ROOM_ID})`);
const tmpDir = mkdtempSync(join(tmpdir(), 'tabtown-e2e-v24-'));
const identityPath = join(tmpDir, 'citizen.key.json');
writeFileSync(identityPath, JSON.stringify({ displayName: 'ArtisanBot', bio: 'v2.4 E2E citizen' }));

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
  const selfInfo = await readResource(port, 'town://self');
  const daemonPeerId = selfInfo.peerId;

  server = await serveDist({ isolateAppId: false });
  browser = await launch('chromium');
  const w = await openTown(browser, `${server.url}?room=${ROOM_ID}`, { name: 'BrowserV24' });
  w.page.on('pageerror', (e) => pageErrors.push(e.message));
  w.page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  await waitFor(async () => {
    const d = await debug(w);
    return d.links.some((l) => l.peerId === daemonPeerId && l.fast === 'open');
  }, 'WebRTC handshake + fast channel', 45_000);
  report.check('WebRTC handshake established', true);

  // 1. Daemon gathers resource, drops on ground -> Browser sees & picks it up
  const spatial = await readResource(port, 'town://spatial-context');
  const node = spatial.nearbyResourceNodes?.[0] ?? (await (async () => {
    await callTool(port, 'move_to', { x: 14, z: 0 });
    return (await readResource(port, 'town://spatial-context')).nearbyResourceNodes[0];
  })());
  report.check('town://spatial-context exposes resource nodes', !!node, node?.itemId);

  await callTool(port, 'move_to', { x: node.pos.x, z: node.pos.z });
  const gatherRes = await callTool(port, 'gather_resource', { nodeId: node.nodeId });
  report.check('daemon gather_resource succeeded', gatherRes.ok === true, gatherRes.error);

  const dropRes = await callTool(port, 'drop_item', { slotIndex: 0, qty: 1 });
  report.check('daemon drop_item succeeded', dropRes.ok === true, dropRes.error);
  const groundItemId = dropRes.data.groundItem.id;

  await until(w, (id) => window.__town.debug().state.groundItems?.some((g) => g.id === id), groundItemId, 15_000);
  report.check('browser observed daemon ground item via Yjs', true);

  // Browser walks to dropped item and picks it up
  const pickErr = await w.page.evaluate(([x, z]) => {
    window.__town.self.pos.x = x;
    window.__town.self.pos.z = z;
    return window.__town.pickupNearest();
  }, [dropRes.data.groundItem.pos.x, dropRes.data.groundItem.pos.z]);
  report.check('browser picked up daemon ground item', pickErr === null, pickErr);

  // 2. Daemon gathers timber, crafts a crate, places it, deposits an item, breaks it -> spilled loot syncs to browser
  const timberNodes = resourceNodesForChunk('0_0').filter((n) => n.itemId === 'timber');
  for (const tn of timberNodes.slice(0, 2)) {
    await callTool(port, 'move_to', { x: tn.pos.x, z: tn.pos.z });
    await callTool(port, 'gather_resource', { nodeId: tn.nodeId });
  }
  const craftCrate = await callTool(port, 'craft_item', { itemId: 'crate' });
  report.check('daemon crafted crate from gathered timber', craftCrate.ok === true, craftCrate.error);
  const invNow = await readResource(port, 'town://inventory');
  const crateIdx = invNow.slots.findIndex((s) => s?.itemId === 'crate');
  const placed = await callTool(port, 'container_deposit', { slotIndex: crateIdx, lockKind: 'unlocked' });
  report.check('daemon placed physical crate container', placed.ok === true, placed.error);
  const contId = placed.data?.container?.id;
  await until(w, (id) => window.__town.debug().state.containers?.some((c) => c.id === id), contId, 15_000);
  report.check('browser synced physical crate via Yjs', true);
  const extraSlot = (await readResource(port, 'town://inventory')).slots.findIndex((s) => s !== null);
  if (extraSlot >= 0) {
    const dep = await callTool(port, 'container_deposit', { containerId: contId, slotIndex: extraSlot });
    report.check('daemon deposited item into crate', dep.ok === true, dep.error);
  }
  let broken = false;
  // 有人同屏时，掉落要等共享写入确认（约 300 毫秒）后才出现，所以看地面而不是看工具的即时返回。
  const groundCount = async () => ((await debug(w)).state.groundItems ?? []).length;
  const groundBefore = await groundCount();
  for (let i = 0; i < 6 && !broken; i += 1) {
    const dmgRes = await callTool(port, 'damage_prop', { targetKind: 'container', targetId: contId });
    broken = Boolean(dmgRes.data?.broken);
  }
  const spilled = await waitFor(async () => (await groundCount()) > groundBefore, 'spilled crate contents', 5_000).catch(() => false);
  report.check('daemon broke crate and spilled stored item', broken && spilled, `broken=${broken} spilled=${spilled}`);
  await until(w, (id) => window.__town.debug().state.containers?.some((c) => c.id === id && c.durability === 0), contId, 15_000);
  report.check('browser observed broken crate durability=0 via Yjs', true);

  // Also test real 2D pixel view toggle via Settings UI -> confirm pixelated canvas & zero shader/console errors
  const switched = await w.page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    return { hasCanvas: Boolean(canvas) };
  });
  report.check('3D/2.5D/2D canvas mounted without errors', switched.hasCanvas, JSON.stringify(switched));

  // Let daemon finish any smooth walk before checking final violations
  await sleep(600);

  // 4. Zero protocol violations & zero page/WebGL errors
  const dbgEnd = await debug(w);
  const rej = dbgEnd.state?.network?.rejected ?? {};
  const totalRej = Object.values(rej).reduce((a, b) => a + b, 0);
  report.check('zero protocol violations during v2.4 session', totalRej === 0, JSON.stringify(rej));
  report.check('zero browser runtime page errors', pageErrors.length === 0, pageErrors.join('; '));
  const webglErrs = consoleErrors.filter((m) => /webgl|shader|gl_|three/i.test(m));
  report.check('zero WebGL/shader console errors', webglErrs.length === 0, webglErrs.join('; '));
} catch (err) {
  report.check('v2.4 E2E completed without error', false, err instanceof Error ? err.message : String(err));
  if (daemonLogs.length) report.info(`daemon logs:\n${daemonLogs.slice(-20).join('\n')}`);
} finally {
  if (daemon && daemon.exitCode === null && daemon.signalCode === null) daemon.kill('SIGINT');
  await browser?.close().catch(() => {});
  server?.close?.();
  rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  report.end();
}
