import { signaling } from './local-signaling.mjs';
// v3.1 (adapted for restored cozy low-poly diorama): browser ↔ daemon micro-sculpting over real WebRTC + signed Yjs records, grounded on relief.ts heightAt(x, z).
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { createReport, debug, launch, openTown, serveDist, sleep, until } from './harness.mjs';
import { MICRO_PRESETS } from '../packages/core/dist/index.js';

const CLI_PATH = resolve(import.meta.dirname, '../packages/daemon/dist/cli.js');
const ROOM_ID = `e2e-v31-${randomUUID().slice(0, 10)}`;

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

const report = createReport(`v3.1 Hybrid micro geometry E2E on cozy terrain (room=${ROOM_ID})`);
const tmpDir = mkdtempSync(join(tmpdir(), 'tabtown-e2e-v31-'));
const identityPath = join(tmpDir, 'citizen.key.json');
writeFileSync(identityPath, JSON.stringify({ displayName: 'BuilderBot', bio: 'v3.1 cozy micro E2E citizen' }));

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
  const w = await openTown(browser, `${server.url}?room=${ROOM_ID}`, { relays: discovery.relays, name: 'BrowserV31' });

  await waitFor(async () => {
    const d = await debug(w);
    return d.links.some((l) => l.peerId === daemonPeerId && l.fast === 'open');
  }, 'WebRTC handshake + fast channel', 45_000);
  report.check('WebRTC handshake established', true);

  const pos = { x: 4.5, y: 0, z: 6.5 };
  const created = await callTool(port, 'create_artifact', {
    name: 'Guardian', stateText: 'Stone', parentKind: 'chunk_ground', parentId: '0_0',
    accessRule: 'public', portable: true, microPreset: 'stone_idol', pos,
  });
  if (!created.ok) throw new Error(JSON.stringify(created));
  const id = created.data.artifactId;
  await until(w, (key) => window.__town.debug().microY(key) !== undefined && !!window.__town.debug().syncedArtifact(key)?.microGeo, id, 20000);
  const result = await w.page.evaluate((key) => {
    const town = window.__town;
    const d = town.debug();
    const obj = d.state.artifacts.find((a) => a.artifactId === key);
    const { x, z } = obj.pos;
    const surface = d.heightAt(x, z);
    const rendered = d.microY(key);
    Object.assign(town.self.pos, { x, y: 0, z });
    const geo = d.syncedArtifact(key).microGeo;
    const err = town.pickupArtifact(key);
    const inv = town.debug().state.inventory;
    return { geo, surface, rendered, err, equipped: inv.slots[inv.heldSlot]?.artifactId === key && town.self.heldArtifactId === key };
  }, id);
  report.check('four-part stone idol synced intact', isDeepStrictEqual(result.geo, MICRO_PRESETS.stone_idol));
  report.check('mounted Three group rests flush on heightAt(x, z)', Math.abs(result.rendered - result.surface) < 1e-6,
    `heightAt=${result.surface} rendered=${result.rendered}`);
  report.check('picked up and equipped in active slot', !result.err && result.equipped, result.err);
  await waitFor(async () => (await readResource(port, 'town://artifacts')).some((a) =>
    a.artifactId === id && a.parentKind === 'actor_inventory' && a.partCount === 4), 'return transfer');
  report.check('daemon received transfer with geometry', true);

  await w.page.keyboard.press('b');
  await w.page.getByRole('button', { name: 'Sculpt Object', exact: true }).click({ timeout: 5000 }).catch(() =>
    w.page.getByRole('button', { name: '微雕物件', exact: true }).click({ timeout: 5000 }),
  );
  const sculpt = w.page.getByRole('dialog');
  await sculpt.getByRole('button', { name: /Desk lantern|桌灯/ }).click();
  await sculpt.getByRole('button', { name: /Add part|添加部件/ }).click();
  await sculpt.getByRole('button', { name: /Remove part|移除部件/ }).click();
  await sculpt.getByRole('button', { name: /^(Place|放置)$/ }).click();
  const lamp = await waitFor(async () => (await readResource(port, 'town://artifacts'))
    .find((a) => a.artifactId !== id && a.partCount === 4 && a.microSummary.includes('cone')), 'browser sculpt');
  report.check('human sculpt UI created a lantern visible to daemon', !!lamp);

  const err = await w.page.evaluate(([key, spec]) => window.__town.mutateArtifact(key, 'reshape', 'banner', spec),
    [lamp.artifactId, MICRO_PRESETS.guild_banner]);
  if (err) throw new Error(err);
  await waitFor(async () => (await readResource(port, 'town://artifacts'))
    .some((a) => a.artifactId === lamp.artifactId && a.partCount === 3), 'browser reshape');
  await until(w, (key) => window.__town.debug().syncedArtifact(key)?.microGeo?.parts.length === 3, lamp.artifactId);
  report.check('reshaped geometry persisted in artifactStates and reached daemon', true);

  // Smallville seeded object bidirectional sync (zero duplication)
  const espressoId = 'sv_0_0_espresso_machine';
  await callTool(port, 'move_to', { x: 5.6, z: -5.4 });
  const daemonMut = await callTool(port, 'mutate_artifact', {
    artifactId: espressoId, actionVerb: 'brew', newStateText: 'Brewing fresh espresso',
  });
  if (!daemonMut.ok) throw new Error(JSON.stringify(daemonMut));
  await until(w, (id) => {
    const matches = window.__town.debug().state.artifacts.filter((a) => a.artifactId === id);
    return matches.length === 1 && matches[0].stateText === 'Brewing fresh espresso';
  }, espressoId, 15_000);
  report.check('daemon mutating sv_0_0_espresso_machine synced to browser without duplication', true);

  await sleep(3200);
  const browserMutErr = await w.page.evaluate((id) => {
    Object.assign(window.__town.self.pos, { x: 5.6, y: 0, z: -4.2 });
    return window.__town.mutateArtifact(id, 'steam', 'Steaming oat milk latte');
  }, espressoId);
  if (browserMutErr) throw new Error(browserMutErr);
  await waitFor(async () => {
    const list = await readResource(port, 'town://artifacts');
    const hits = list.filter((a) => a.artifactId === espressoId);
    return hits.length === 1 && JSON.stringify(hits[0]).includes('Steaming oat milk latte');
  }, 'browser smallville mutation reaching daemon', 15_000);
  report.check('browser quick-action mutation synced back to daemon without duplication', true);

  await sleep(600);
  const dbgEnd = await debug(w);
  const rej = dbgEnd.state?.network?.rejected ?? {};
  const totalRej = Object.values(rej).reduce((a, b) => a + b, 0);
  report.check('zero protocol violations during v3.1 session', totalRej === 0, JSON.stringify(rej));
  const pageErrors = w.logs.filter((m) => m.startsWith('pageerror:'));
  report.check('zero browser runtime page errors', pageErrors.length === 0, pageErrors.join('; '));
  const webglErrs = w.logs.filter((m) => /^(pageerror|error):.*(webgl|shader|gl_|three)/i.test(m));
  report.check('zero WebGL/shader console errors', webglErrs.length === 0, webglErrs.join('; '));
} catch (err) {
  report.check('v3.1 E2E completed without error', false, err instanceof Error ? err.message : String(err));
  if (daemonLogs.length) report.info(`daemon logs:\n${daemonLogs.slice(-20).join('\n')}`);
} finally {
  if (daemon && daemon.exitCode === null && daemon.signalCode === null) daemon.kill('SIGINT');
  await browser?.close().catch(() => {});
  server?.close?.();
  rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  discovery.close();
  report.end();
}
