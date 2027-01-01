import { signaling } from './local-signaling.mjs';
// v3.2 Protocol Hardening E2E: Browser <-> Daemon WebRTC Commit-Reveal ballot sync, checkpoint & read-only chronicle.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createReport, debug, launch, openTown, serveDist, sleep } from './harness.mjs';

const CLI_PATH = resolve(import.meta.dirname, '../packages/daemon/dist/cli.js');
const ROOM_ID = `e2e-v32-${randomUUID().slice(0, 10)}`;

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

const report = createReport(`v3.2 Protocol Hardening E2E (room=${ROOM_ID})`);
const tmpDir = mkdtempSync(join(tmpdir(), 'tabtown-e2e-v32-'));
const identityPath = join(tmpDir, 'citizen.key.json');
writeFileSync(identityPath, JSON.stringify({ displayName: 'HardenedBot', bio: 'v3.2 E2E citizen' }));

const discovery = await signaling(true);
let server;
let browser;
let daemon;

try {
  const port = await freePort();
  daemon = spawn(process.execPath, [
    CLI_PATH, ...discovery.args, '--identity', identityPath, '--chunks', '0_0', '--room', ROOM_ID, '--mcp-port', String(port),
  ], {
    // 难度用默认值：浏览器读不到环境变量，只给 daemon 降难度会让它的选票被浏览器按难度不足丢弃
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  await waitFor(() => mcpPost(port, 'initialize', {}), 'daemon MCP ready', 20_000);
  const daemonPeerId = (await readResource(port, 'town://self')).peerId;

  server = await serveDist({ isolateAppId: false });
  browser = await launch('chromium');
  const w = await openTown(browser, `${server.url}?room=${ROOM_ID}`, { relays: discovery.relays, name: 'BrowserV32' });

  await waitFor(async () => {
    const d = await debug(w);
    return d.links.some((l) => l.peerId === daemonPeerId && l.fast === 'open');
  }, 'WebRTC handshake + fast channel', 45_000);
  report.check('WebRTC handshake established', true);

  // 1. Cross-signed DeviceCert emitted cleanly by browser
  const certOk = await w.page.evaluate(() => {
    const c = window.__town.getDeviceCert();
    return c && c.masterPub === window.__town.debug().peerId && c.masterSig.length === 128;
  });
  report.check('browser issues valid cross-signed DeviceCert', certOk);

  // 2. Daemon creates Commit-Reveal ballot poll -> browser receives & seals vote -> daemon reveals -> synced tally
  const pollRes = await callTool(port, 'ballot_create', {
    question: 'Build lantern pier?',
    options: ['Yes', 'Wait'],
    commitDurationMs: 5_000,
    revealDurationMs: 10_000,
  });
  report.check('daemon created PoW-backed secret ballot', pollRes.ok === true);
  const pollId = pollRes.data.poll.pollId;

  await waitFor(async () => {
    const d = await debug(w);
    return d.state.ballots.some((b) => b.pollId === pollId);
  }, 'browser received ballot_create over WebRTC', 15_000);
  report.check('browser received ballot_create over WebRTC', true);

  const daemonVote = await callTool(port, 'ballot_commit', { pollId, choice: 0 });
  report.check('daemon committed sealed vote', daemonVote.ok === true);

  const browserCommit = await w.page.evaluate(async (id) => {
    const c = await window.__town.commitBallotVote(id, 0);
    return Boolean(c?.commitHash?.length === 64);
  }, pollId);
  report.check('browser committed sealed vote', browserCommit);

  await waitFor(async () => {
    const d = await debug(w);
    return d.state.ballotCommits.filter((c) => c.pollId === pollId).length >= 2;
  }, 'browser sees both sealed commits', 15_000);
  report.check('browser sees both sealed commits (choices still hidden)', true);

  // Wait for commit window? Reveal immediately verifies on daemon side against commitDeadline+1
  const daemonReveal = await callTool(port, 'ballot_reveal', { pollId });
  report.check('daemon revealed vote with deterministic tally', daemonReveal.ok === true && daemonReveal.data?.tally?.revealedCount >= 1);

  await waitFor(async () => {
    const d = await debug(w);
    return d.state.ballotReveals.some((r) => r.pollId === pollId && r.masterId === daemonPeerId);
  }, 'browser received daemon reveal', 15_000);
  report.check('browser received daemon reveal over WebRTC', true);

  // 3. Merkle Chunk Checkpoint + Read-Only Chronicle on both sides
  const browserCp = await w.page.evaluate(async () => {
    const cp = await window.__town.publishCheckpoint();
    return { merkleRoot: cp.merkleRoot, itemCount: cp.itemCount, sigs: Object.keys(cp.signatures).length };
  });
  report.check('browser signed & published Merkle checkpoint', browserCp.merkleRoot.length === 64 && browserCp.sigs === 1);

  const cpRes = await waitFor(async () => {
    const res = await readResource(port, 'town://checkpoint');
    return res.latest?.merkleRoot === browserCp.merkleRoot ? res : null;
  }, 'daemon verified browser checkpoint via town://checkpoint', 15_000);
  report.check('daemon exposes verified town://checkpoint', cpRes.latest?.merkleRoot === browserCp.merkleRoot);

  const chronRes = await readResource(port, 'town://chronicle');
  report.check('daemon exposes read-only town://chronicle', chronRes.readOnly === true && chronRes.count >= 2);

  const browserChron = await w.page.evaluate(() => window.__town.getChronicle().length);
  report.check('browser read-only chronicle populated', browserChron >= 2);

  const dEnd = await debug(w);
  report.check('zero protocol violations during v3.2 session', Object.keys(dEnd.state.network.rejected ?? {}).length === 0, JSON.stringify(dEnd.state.network.rejected));
} finally {
  if (browser) await browser.close();
  if (server) server.close();
  if (daemon) daemon.kill('SIGINT');
  if (discovery?.close) await discovery.close();
  rmSync(tmpDir, { recursive: true, force: true });
}
report.end();
