import { signaling } from './local-signaling.mjs';
// Real Browser <-> tabtown-daemon WebRTC P2P Mesh acceptance test.
// Uses a random isolated --room so the live public town is never touched.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createReport, debug, launch, openTown, serveDist, sleep, until } from './harness.mjs';

const CLI_PATH = resolve(import.meta.dirname, '../packages/daemon/dist/cli.js');
const ROOM_ID = `e2e-${randomUUID().slice(0, 12)}`;
const DAEMON_NAME = 'DaemonWebRTC';
const BROWSER_NAME = 'BrowserVisitor';

const freePort = () => new Promise((ok, no) => {
  const s = createServer();
  s.once('error', no);
  s.listen(0, '127.0.0.1', () => {
    const addr = s.address();
    s.close(() => ok(addr.port));
  });
});

const waitFor = async (fn, label, timeoutMs = 25_000, intervalMs = 300) => {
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

const readResource = async (port, uri) => {
  const res = await mcpPost(port, 'resources/read', { uri });
  return JSON.parse(res.contents[0].text);
};

const callTool = async (port, name, args = {}) => {
  const res = await mcpPost(port, 'tools/call', { name, arguments: args });
  return res.structuredContent;
};

const report = createReport(`Browser <-> tabtown-daemon WebRTC P2P Mesh (room=${ROOM_ID})`);
const tmpDir = mkdtempSync(join(tmpdir(), 'tabtown-e2e-daemon-'));
const identityPath = join(tmpDir, 'citizen.key.json');
writeFileSync(identityPath, JSON.stringify({ displayName: DAEMON_NAME, bio: 'Headless WebRTC E2E citizen' }));

const discovery = await signaling();
let server;
let browser;
let daemon;
const daemonLogs = [];

try {
  const port = await freePort();
  // Default --transport is webrtc (no --transport flag passed intentionally!)
  daemon = spawn(process.execPath, [
    CLI_PATH, ...discovery.args,
    '--identity', identityPath,
    '--chunks', '0_0',
    '--room', ROOM_ID,
    '--mcp-port', String(port),
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  daemon.stdout.on('data', (d) => daemonLogs.push(`[out] ${String(d).trim()}`));
  daemon.stderr.on('data', (d) => daemonLogs.push(`[err] ${String(d).trim()}`));

  const exitPromise = new Promise((resolveExit) => {
    daemon.once('exit', (code, signal) => resolveExit({ code, signal }));
  });

  await waitFor(() => mcpPost(port, 'initialize', {}), 'daemon MCP HTTP ready', 20_000);
  const selfInfo = await readResource(port, 'town://self');
  report.check('daemon started in default WebRTC mode with MCP HTTP', !!selfInfo.peerId, selfInfo.peerId.slice(0, 12));

  server = await serveDist({ isolateAppId: false });
  browser = await launch('chromium');
  const w = await openTown(browser, `${server.url}?room=${ROOM_ID}`, { relays: discovery.relays, name: BROWSER_NAME });
  const browserDbg0 = await debug(w);
  const browserPeerId = browserDbg0.peerId;
  const daemonPeerId = selfInfo.peerId;

  // 1. Handshake & mutual presence in 0_0
  report.info(discovery.relays ? 'waiting for WebRTC P2P handshake over local signaling...' : 'waiting for WebRTC P2P handshake over public signaling...');
  await waitFor(async () => {
    const d = await debug(w);
    return d.links.some((l) => l.peerId === daemonPeerId && l.fast === 'open');
  }, 'browser sees daemon WebRTC link + open fast channel', 45_000);

  await until(w, (pid) => window.__town.debug().actors.some((a) => a.id.startsWith(pid.slice(0, 24) + ':')), daemonPeerId, 15_000);
  const nearbyBefore = await waitFor(async () => {
    const list = await readResource(port, 'town://nearby');
    return list.find((p) => p.peerId === browserPeerId && p.pos) ? list : null;
  }, 'daemon town://nearby sees browser visitor', 20_000);
  report.check('WebRTC handshake complete and both peers visible in 0_0', true, `daemon sees ${nearbyBefore.length} peer(s)`);

  // Ensure browser is standing within earshot (0, 8) and clear of the signpost spot
  await w.page.evaluate(() => {
    window.__town.self.pos.x = 0;
    window.__town.self.pos.z = 8;
  });

  // 2. Daemon executes move_to, say, build_blueprint -> browser observes all three
  const moveRes = await callTool(port, 'move_to', { x: 4, z: 9 });
  report.check('daemon move_to succeeded', moveRes.ok === true);
  await until(w, (pid) => {
    const actor = window.__town.debug().actors.find((a) => a.id.startsWith(pid.slice(0, 24) + ':'));
    return actor && Math.hypot(actor.pos.x - 4, actor.pos.z - 9) < 0.8;
  }, daemonPeerId, 15_000);
  report.check('browser observed daemon moving over fast channel', true);

  const daemonLine = 'Hello from headless WebRTC daemon!';
  const sayRes = await callTool(port, 'say', { text: daemonLine, channel: 'proximity' });
  report.check('daemon say succeeded', sayRes.ok === true);
  await until(w, ([pid, text]) => window.__town.debug().state.chat.some((c) => c.peerId === pid && c.text.includes(text)), [daemonPeerId, daemonLine], 15_000);
  report.check('browser received daemon signed chat message', true);

  const bpRes = await callTool(port, 'build_blueprint', { blueprintId: 'signpost', x: 10, z: 10, label: 'DaemonSign' });
  report.check('daemon build_blueprint succeeded', bpRes.ok === true);
  const propId = bpRes.data?.propId;
  await until(w, (id) => window.__town.debug().state.props.some((p) => p.id === id && p.label === 'DaemonSign'), propId, 15_000);
  report.check('browser received daemon blueprint prop via Yjs sync', true);

  // 3. Browser sends chat, places a prop, posts a note -> daemon MCP resources reflect them
  const browserLine = 'Hello from browser visitor!';
  await w.page.evaluate((text) => window.__town.say(text), browserLine);
  await waitFor(async () => {
    const chat = await readResource(port, 'town://chat');
    return chat.some((c) => c.peerId === browserPeerId && c.text === browserLine);
  }, 'daemon town://chat sees browser message', 15_000);
  report.check('daemon town://chat reflects browser chat', true);

  const placeErr = await w.page.evaluate(() =>
    window.__town.builder.place(window.__town.self, { prefabId: 'bench', colorHex: '#a8683f', label: 'BrowserBench', rotY: 0 }, 12, 12),
  );
  const noteErr = await w.page.evaluate(() =>
    window.__town.post('notes', { title: 'BrowserNote', body: 'Synced via WebRTC Yjs', tags: ['e2e'] }),
  );
  report.check('browser placed prop and posted note', placeErr === null && noteErr === null, `place=${placeErr} note=${noteErr}`);

  await waitFor(async () => {
    const board = await readResource(port, 'town://board');
    return board.some((n) => n.title === 'BrowserNote' && n.authorPeerId === browserPeerId);
  }, 'daemon town://board sees browser note', 15_000);
  report.check('daemon town://board reflects browser note via Yjs', true);

  await waitFor(async () => {
    const worldMap = await readResource(port, 'town://world-map');
    return worldMap.props.some((p) => p.kind === 'bench' && p.chunk === '0_0');
  }, 'daemon town://world-map sees browser prop', 15_000);
  report.check('daemon town://world-map reflects browser prop via Yjs', true);

  // 4. Full v2.1 SemanticArtifact, SignedClaim & v2.2 WorldNativeAgent parity over WebRTC
  const daemonArt = await callTool(port, 'create_artifact', {
    name: 'DaemonTeapot',
    stateText: 'warming',
    accessRule: 'public',
    portable: true,
  });
  report.check('daemon create_artifact succeeded', daemonArt.ok === true);
  const daemonArtId = daemonArt.data?.artifactId;
  await until(w, (id) => window.__town.debug().state.artifacts.some((a) => a.artifactId === id && a.stateText === 'warming'), daemonArtId, 15_000);
  const daemonMut = await callTool(port, 'mutate_artifact', {
    artifactId: daemonArtId,
    actionVerb: 'pour',
    newStateText: 'freshly poured',
  });
  report.check('daemon mutate_artifact succeeded', daemonMut.ok === true);
  await until(w, (id) => window.__town.debug().state.artifacts.some((a) => a.artifactId === id && a.stateText === 'freshly poured'), daemonArtId, 15_000);
  report.check('browser observed daemon artifact create + mutate via WebRTC', true);

  const browserArtErr = await w.page.evaluate(() =>
    window.__town.createArtifact({
      name: 'BrowserScroll', stateText: 'sealed', accessRule: 'public', portable: true,
      traits: ['signboard'], interactionRadius: 5.5,
    }),
  );
  report.check('browser createArtifact succeeded', browserArtErr === null, browserArtErr ?? '');
  const browserArt = await waitFor(async () => {
    const list = await readResource(port, 'town://artifacts');
    return list.find((a) => String(a.name).includes('BrowserScroll')) ?? null;
  }, 'daemon town://artifacts sees browser artifact', 15_000);
  const browserMutErr = await w.page.evaluate((id) =>
    window.__town.mutateArtifact(id, 'unroll', 'opened in plaza'),
  browserArt.artifactId);
  report.check('browser mutateArtifact succeeded', browserMutErr === null, browserMutErr ?? '');
  await waitFor(async () => {
    const list = await readResource(port, 'town://artifacts');
    return list.some((a) => a.artifactId === browserArt.artifactId && String(a.stateText).includes('opened in plaza'));
  }, 'daemon town://artifacts sees browser mutation', 15_000);
  report.check('daemon observed browser artifact create + mutate via WebRTC', true);

  // A custom sign, outside the default 2.8 m reach, must retain its traits on replay.
  const scroll = { artifactId: browserArt.artifactId };
  const speech = 'Meet by the bell at noon';
  const wrote = await callTool(port, 'artifact_action', { ...scroll, action: 'leave_message', speech });
  report.check('daemon used browser-defined sign and reach', wrote.ok && wrote.data?.changed, wrote.error ?? '');
  await until(w, ([id, message]) => window.__town.debug().state.artifacts.some((a) =>
    a.artifactId === id && a.interactionRadius === 5.5 && a.production?.message === message,
  ), [scroll.artifactId, speech], 15_000);
  const read = await callTool(port, 'artifact_action', { ...scroll, action: 'read_sign' });
  report.check('browser received full message and MCP fenced the read receipt',
    read.ok && read.data?.receipt?.startsWith('<<<UNTRUSTED_WORLD_TEXT') && read.data.receipt.includes(speech));

  const claimRes = await callTool(port, 'issue_claim', {
    beneficiaryPeerId: browserPeerId,
    serviceKind: 'proxy_inference',
    priorityWeight: 2,
    description: 'E2E WebRTC claim',
    transferable: true,
    burnOnRedeem: true,
  });
  report.check('daemon issue_claim succeeded', claimRes.ok === true);
  const claimId = claimRes.data?.claimId;
  await until(w, (id) => window.__town.debug().state.exchange.holdings.some((h) => h.claim.terms.claimId === id), claimId, 15_000);
  report.check('browser received daemon SignedClaim over WebRTC', true);

  const nativeRes = await callTool(port, 'create_native', {
    name: 'Willow',
    temperament: 'curious and gentle',
    coreValues: ['kindness'],
    goal: 'welcome visitors',
    ticks: 3,
  });
  report.check('daemon create_native succeeded', nativeRes.ok === true);
  const nativeId = nativeRes.data?.nativeId;
  await until(w, (id) => window.__town.debug().state.natives.some((n) => n.nativeId === id), nativeId, 15_000);
  report.check('browser synced daemon WorldNativeAgent via Yjs nativeAgents', true);

  await w.page.evaluate(() => window.__town.say('Fresh chat for echo!'));
  await waitFor(async () => {
    const chatList = await readResource(port, 'town://chat');
    return chatList.some((c) => c.peerId === browserPeerId && c.text === 'Fresh chat for echo!');
  }, 'daemon town://chat sees fresh echo message', 10_000);
  const freshSeq = await readResource(port, 'town://chat').then((list) =>
    list.find((c) => c.peerId === browserPeerId && c.text === 'Fresh chat for echo!')?.seq,
  );
  const boardNotes = await readResource(port, 'town://board');
  const browserNoteId = boardNotes.find((n) => n.title === 'BrowserNote' && n.authorPeerId === browserPeerId)?.id;
  const echoRes = await callTool(port, 'echo_chat', { targetPeerId: browserPeerId, targetSeq: freshSeq });
  const freshPropCooldown = await callTool(port, 'restore_ruin', { targetKind: 'prop', targetId: propId });
  const restoreRes = await callTool(port, 'restore_ruin', { targetKind: 'note', targetId: browserNoteId });
  report.check('daemon echo_chat and restore_ruin succeeded', echoRes.ok === true && restoreRes.ok === true && (freshPropCooldown.error === 'witness_cooldown' || freshPropCooldown.error === 'too_far'), JSON.stringify({ echoRes, freshPropCooldown, restoreRes }));
  await sleep(600);

  const finalDbg = await debug(w);
  const rej = finalDbg.state.network.rejected ?? {};
  const totalRej = Object.values(rej).reduce((a, b) => a + b, 0);
  report.check('zero protocol violations during session', totalRej === 0, JSON.stringify(rej));

  // 5. Killing daemon with SIGINT terminates cleanly within 3s
  const killStart = Date.now();
  daemon.kill('SIGINT');
  const exitResult = await Promise.race([
    exitPromise,
    sleep(3_000).then(() => ({ timeout: true })),
  ]);
  const elapsedMs = Date.now() - killStart;
  report.check('daemon exits within 3s on SIGINT', !exitResult.timeout, `${elapsedMs}ms code=${exitResult.code} signal=${exitResult.signal}`);
} catch (err) {
  report.check('E2E run completed without error', false, err instanceof Error ? err.message : String(err));
  if (daemonLogs.length) report.info(`daemon logs:\n${daemonLogs.slice(-20).join('\n')}`);
} finally {
  if (daemon && daemon.exitCode === null && daemon.signalCode === null) {
    daemon.kill('SIGKILL');
  }
  await browser?.close();
  server?.close();
  rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  discovery.close();
  report.end();
}
