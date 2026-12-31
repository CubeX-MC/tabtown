import { spawn } from 'node:child_process';
import { openSync, closeSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { generateSecretKeyHex, publicKeyFromSecret, type TransportAdapter } from 'tabtown-core';
import { createFileStorage } from '../adapters/fileStorage.js';
import { createLlmGenerate } from '../adapters/llm.js';
import { createNostrTransportAdapter } from '../adapters/nostrRelay.js';
import { createLoopbackBus, createWsRelayAdapter } from '../adapters/transport.js';
import {
  buildRelayConfig,
  createWebRtcTransportAdapter,
  loadNodeWebRtcPlatform,
  parseIceServers,
  type LoadedNodeWebRtc,
} from '../adapters/webrtc.js';
import { createDaemonCitizen, type DaemonCitizen } from '../daemon.js';
import { startHttpMcp } from '../mcp/server.js';
import type { BudgetConfig } from '../sandbox/budgetGate.js';
import { buildAutonomousSnapshot, buildProxyReplyMessages, createAutonomousAgentLoop } from './agentLoop.js';
import { createConcurrencyQueue, INFERENCE_PRIORITY, preflightLlm } from './llmQueue.js';
import {
  citizenPaths,
  DEFAULT_STATE_DIR,
  ensureGitignore,
  type CitizenManifest,
  type FleetManifest,
} from './manifest.js';
import { createColorizer, formatPrefixLog } from './ui.js';

export interface FleetCitizenEntry {
  id: string;
  name: string;
  peerId: string;
  chunks: string[];
  mcpPort?: number;
  stateDir: string;
  citizen: DaemonCitizen;
  stopLoop: () => void;
  closeMcp: () => Promise<void>;
}

export interface RunningFleet {
  room: string;
  transport: string;
  stateRoot: string;
  citizens: FleetCitizenEntry[];
  maxConcurrent: number;
  maxActiveLlmObserved: () => number;
  stop: () => Promise<void>;
}

export interface StartFleetOptions {
  cwd?: string;
  skipPreflight?: boolean;
  /** Auto-assign free localhost HTTP MCP ports for citizens missing `mcpPort`. */
  enableMcp?: boolean;
  color?: boolean;
  log?: (line: string) => void;
  /** Optional custom transport factory for in-process unit testing (bypasses WebRTC). */
  transportFactory?: (citizen: CitizenManifest, peerId: string) => TransportAdapter;
  /** Optional custom LLM generate override for unit testing. */
  generateFactory?: (citizen: CitizenManifest) => (messages: Parameters<ReturnType<typeof createLlmGenerate>>[0], maxTokens: number) => Promise<string>;
}

const findFreePort = (): Promise<number> =>
  new Promise((ok, no) => {
    const srv = createServer();
    srv.once('error', no);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close(() => ok(typeof addr === 'object' && addr ? addr.port : 0));
    });
  });

const readJsonIfExists = async <T>(file: string): Promise<T | undefined> => {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw err;
  }
};

export interface PreflightResult {
  ok: boolean;
  messages: string[];
}

export const preflightFleet = async (manifest: FleetManifest, cwd: string = process.cwd()): Promise<PreflightResult> => {
  const messages: string[] = [];
  const stateRoot = resolve(cwd, manifest.stateDir);
  try {
    await mkdir(join(stateRoot, 'citizens'), { recursive: true });
    messages.push(`state dir writable (${stateRoot})`);
  } catch (err) {
    return { ok: false, messages: [`Cannot write state directory "${stateRoot}": ${err instanceof Error ? err.message : String(err)}`] };
  }

  const needsLlm = Boolean(manifest.llm && manifest.citizens.some((c) => c.autonomy || c.rental));
  if (needsLlm && manifest.llm) {
    const verdict = await preflightLlm(manifest.llm);
    messages.push(verdict.message);
    if (!verdict.ok) return { ok: false, messages };
  }

  return { ok: true, messages };
};

export const startFleet = async (manifest: FleetManifest, opts: StartFleetOptions = {}): Promise<RunningFleet> => {
  const cwd = opts.cwd ?? process.cwd();
  const stateRoot = resolve(cwd, manifest.stateDir);
  const log = opts.log ?? ((line: string) => console.error(line));
  const color = createColorizer(Boolean(opts.color));

  await mkdir(join(stateRoot, 'citizens'), { recursive: true });
  await ensureGitignore(cwd, manifest.stateDir);

  if (!opts.skipPreflight && !opts.generateFactory) {
    const check = await preflightFleet(manifest, cwd);
    if (!check.ok) {
      throw new Error(check.messages[check.messages.length - 1] ?? 'Preflight failed');
    }
  }

  const llmQueue = createConcurrencyQueue(manifest.llm?.maxConcurrent ?? 1);
  const loopback = manifest.transport === 'relay' && !manifest.relays?.nostr?.length && !manifest.relays?.relay
    ? createLoopbackBus()
    : null;

  let sharedWebRtc: LoadedNodeWebRtc | undefined;
  let sharedRelays: ReturnType<typeof buildRelayConfig> | undefined;
  let sharedIceServers: Awaited<ReturnType<typeof parseIceServers>> | undefined;
  if (!opts.transportFactory && manifest.transport === 'webrtc') {
    sharedWebRtc = await loadNodeWebRtcPlatform();
    sharedRelays = buildRelayConfig({
      nostr: manifest.relays?.nostr,
      mqtt: manifest.relays?.mqtt,
      torrent: manifest.relays?.torrent,
    });
    sharedIceServers = await parseIceServers(manifest.iceServers);
  }

  const entries: FleetCitizenEntry[] = [];
  let stopped = false;

  const stopAll = async () => {
    if (stopped) return;
    stopped = true;
    for (const entry of entries) entry.stopLoop();
    await Promise.allSettled(entries.map((e) => e.closeMcp()));
    await Promise.allSettled(entries.map((e) => e.citizen.stop()));
    if (sharedWebRtc) await sharedWebRtc.cleanup().catch(() => {});
  };

  try {
    const total = manifest.citizens.length;
    for (let i = 0; i < total; i += 1) {
      const cfg = manifest.citizens[i]!;
      const paths = citizenPaths(stateRoot, cfg.id);
      await mkdir(paths.dir, { recursive: true });
      await mkdir(paths.archiveDir, { recursive: true });

      const existingIdentity = await readJsonIfExists<{ secretKeyHex?: string; displayName?: string; bio?: string }>(paths.identityFile);
      const storage = createFileStorage(paths.dir);
      const storedKey = await storage.get<string>('identity:secretKeyHex');
      const secretKeyHex = existingIdentity?.secretKeyHex ?? storedKey ?? generateSecretKeyHex();
      if (!existingIdentity) {
        await writeFile(
          paths.identityFile,
          `${JSON.stringify({ secretKeyHex, displayName: cfg.name, bio: cfg.persona }, null, 2)}\n`,
          { encoding: 'utf8', mode: 0o600 },
        );
      }
      const peerId = publicKeyFromSecret(secretKeyHex);
      const diskBudget = await readJsonIfExists<Partial<BudgetConfig>>(paths.budgetFile);
      const mergedBudget: Partial<BudgetConfig> | undefined = diskBudget || cfg.budget
        ? { ...diskBudget, ...cfg.budget }
        : undefined;

      let transport: TransportAdapter;
      if (opts.transportFactory) {
        transport = opts.transportFactory(cfg, peerId);
      } else if (manifest.transport === 'webrtc' && sharedWebRtc) {
        transport = createWebRtcTransportAdapter({
          secretKeyHex,
          roomId: manifest.room,
          relays: sharedRelays,
          iceServers: sharedIceServers,
          platform: sharedWebRtc.platform,
        });
      } else if (manifest.relays?.nostr?.length) {
        transport = createNostrTransportAdapter(peerId, manifest.relays.nostr, { roomId: manifest.room });
      } else if (manifest.relays?.relay) {
        transport = createWsRelayAdapter(peerId, [manifest.relays.relay], { roomId: manifest.room });
      } else {
        transport = (loopback ?? createLoopbackBus()).connect(peerId);
      }

      const apiKey = manifest.llm?.apiKeyEnv ? process.env[manifest.llm.apiKeyEnv] : undefined;
      const baseGenerate = opts.generateFactory
        ? opts.generateFactory(cfg)
        : manifest.llm
          ? createLlmGenerate(manifest.llm.baseUrl, manifest.llm.model, apiKey, manifest.llm.timeoutSec * 1000)
          : undefined;

      const queuedGenerate = baseGenerate
        ? (msgs: Parameters<typeof baseGenerate>[0], maxTokens: number, priority: number = INFERENCE_PRIORITY.autonomous) =>
            llmQueue.run(() => baseGenerate(msgs, maxTokens), { priority })
        : undefined;

      let citizenRef: DaemonCitizen | undefined;
      const answerProxyPrompt = baseGenerate
        ? async (promptText: string, fromName: string, isSwarm: boolean, maxTokens: number, priority: number = INFERENCE_PRIORITY.humanDirect) => {
            const snap = citizenRef
              ? buildAutonomousSnapshot(citizenRef)
              : {
                  self: { name: cfg.name, chunk: cfg.chunks[0] ?? '0_0', pos: { x: 0, z: 0 }, hp: 100, hunger: 100, vitalState: 'healthy', pose: 'stand', heldItemId: null },
                  nearbyPeers: [],
                  recentChat: [],
                  salientObjects: [],
                };
            const messages = buildProxyReplyMessages(cfg.persona, citizenRef?.displayName ?? cfg.name, fromName, promptText, snap, isSwarm);
            return llmQueue.run(() => baseGenerate(messages, Math.min(maxTokens, 260)), { priority });
          }
        : undefined;

      const citizen = await createDaemonCitizen({
        secretKeyHex,
        displayName: existingIdentity?.displayName ?? cfg.name,
        bio: existingIdentity?.bio ?? cfg.persona,
        chunks: cfg.chunks,
        lighthouse: cfg.lighthouse,
        budget: mergedBudget,
        storage,
        transport,
        dataDir: paths.dir,
        roomId: manifest.room,
        archiveDir: cfg.archiveDir ? resolve(cwd, cfg.archiveDir) : paths.archiveDir,
        ...(answerProxyPrompt ? {
          onProxyPrompt: (promptText, fromPeerId, claim, maxTokens) =>
            answerProxyPrompt(
              promptText,
              fromPeerId.slice(0, 8),
              false,
              maxTokens ?? 220,
              claim ? INFERENCE_PRIORITY.proxyService : INFERENCE_PRIORITY.humanDirect,
            ),
          onProxyRequest: (req) =>
            answerProxyPrompt(req.promptText, req.fromName, req.isSwarm, 220, INFERENCE_PRIORITY.humanDirect),
        } : {
          mcpOnlyProxyInbox: Boolean(cfg.mcpPort || opts.enableMcp),
        }),
        ...(manifest.llm ? { modelLabel: manifest.llm.model } : {}),
        ...(cfg.rental && queuedGenerate && manifest.llm ? {
          generate: (msgs, maxTokens) => queuedGenerate(msgs, maxTokens, INFERENCE_PRIORITY.autonomous),
          rental: {
            enabled: true,
            scope: cfg.rental.scope === 'global' ? 'global_market' as const : 'local_chunk' as const,
            pricingMode: ({ charity: 'public_charity', barter: 'witness_barter', claim: 'claim_backed' } as const)[cfg.rental.pricing],
            maxTicksPerHour: cfg.rental.maxTicksPerHour,
          },
        } : {}),
      });
      citizenRef = citizen;

      await citizen.start();

      let mcpPort = cfg.mcpPort;
      if (!mcpPort && opts.enableMcp) mcpPort = await findFreePort();
      const httpServer = mcpPort ? await startHttpMcp(citizen, mcpPort) : undefined;
      const closeMcp = () => new Promise<void>((res) => {
        if (!httpServer) return res();
        httpServer.closeAllConnections?.();
        httpServer.close(() => res());
      });

      let stopLoop = () => {};
      if (cfg.autonomy && baseGenerate) {
        const staggerStep = Math.max(1_500, Math.floor((cfg.intervalSec * 1000) / Math.max(1, total)));
        const loop = createAutonomousAgentLoop({
          citizen,
          persona: cfg.persona,
          intervalSec: cfg.intervalSec,
          initialDelayMs: 1_200 + i * staggerStep,
          handlesDirectQuestions: Boolean(answerProxyPrompt),
          llmQueue,
          generate: baseGenerate,
          onLog: (msg) => log(formatPrefixLog(color, i, citizen.displayName, msg)),
        });
        const offChat = citizen.onChat((evt) => {
          loop.notifyChat(evt);
        });
        loop.start();
        stopLoop = () => {
          offChat();
          loop.stop();
        };
      }

      entries.push({
        id: cfg.id,
        name: citizen.displayName,
        peerId: citizen.peerId,
        chunks: cfg.chunks,
        ...(mcpPort ? { mcpPort } : {}),
        stateDir: paths.dir,
        citizen,
        stopLoop,
        closeMcp,
      });

      const mcpHint = mcpPort ? ` · mcp=http://127.0.0.1:${mcpPort}/mcp` : '';
      log(formatPrefixLog(color, i, citizen.displayName, `online · id=${cfg.id} · room=${manifest.room} · chunks=${cfg.chunks.join(',')}${mcpHint}`));
    }
  } catch (err) {
    await stopAll();
    throw err;
  }

  return {
    room: manifest.room,
    transport: manifest.transport,
    stateRoot,
    citizens: entries,
    maxConcurrent: manifest.llm?.maxConcurrent ?? 1,
    maxActiveLlmObserved: () => llmQueue.maxActiveObserved(),
    stop: stopAll,
  };
};

// ---------------- Detached fleet lifecycle (`up -d`, `status`, `logs`, `down`) ----------------

export interface FleetPidRecord {
  pid: number;
  manifestPath: string;
  room: string;
  transport: string;
  startedAt: string;
  logPath: string;
  citizens: Array<{ id: string; name: string; chunks: string[]; mcpPort?: number }>;
}

const pidFilePath = (cwd: string, stateDir = DEFAULT_STATE_DIR) => resolve(cwd, stateDir, 'fleet.json');
const logFilePath = (cwd: string, stateDir = DEFAULT_STATE_DIR) => resolve(cwd, stateDir, 'logs', 'fleet.log');

export const isProcessAlive = (pid: number): boolean => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

export const startDetachedFleet = async (
  cliScriptPath: string,
  manifestPath: string,
  manifest: FleetManifest,
  opts: { cwd?: string; enableMcp?: boolean } = {},
): Promise<FleetPidRecord> => {
  const cwd = opts.cwd ?? process.cwd();
  const logPath = logFilePath(cwd, manifest.stateDir);
  const pidPath = pidFilePath(cwd, manifest.stateDir);
  await mkdir(dirname(logPath), { recursive: true });
  await ensureGitignore(cwd, manifest.stateDir);

  const existing = await readJsonIfExists<FleetPidRecord>(pidPath);
  if (existing && isProcessAlive(existing.pid)) {
    throw new Error(`Fleet is already running (pid=${existing.pid}). Run "tabtown down" first.`);
  }

  const fd = openSync(logPath, 'a');
  const args = [
    cliScriptPath,
    '__fleet-worker',
    '--file',
    resolve(manifestPath),
    ...(opts.enableMcp ? ['--mcp'] : []),
  ];
  const child = spawn(process.execPath, args, {
    cwd,
    detached: true,
    stdio: ['ignore', fd, fd],
    env: { ...process.env, NO_COLOR: '1' },
  });
  closeSync(fd);
  if (!child.pid) throw new Error('Failed to spawn detached fleet worker.');
  child.unref();

  const record: FleetPidRecord = {
    pid: child.pid,
    manifestPath: resolve(manifestPath),
    room: manifest.room,
    transport: manifest.transport,
    startedAt: new Date().toISOString(),
    logPath,
    citizens: manifest.citizens.map((c) => ({
      id: c.id,
      name: c.name,
      chunks: c.chunks,
      ...(c.mcpPort ? { mcpPort: c.mcpPort } : {}),
    })),
  };
  await writeFile(pidPath, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
  return record;
};

export interface FleetStatusInfo {
  running: boolean;
  record: FleetPidRecord | null;
}

export const getFleetStatus = async (cwd: string = process.cwd(), stateDir = DEFAULT_STATE_DIR): Promise<FleetStatusInfo> => {
  const record = await readJsonIfExists<FleetPidRecord>(pidFilePath(cwd, stateDir));
  if (!record) return { running: false, record: null };
  return { running: isProcessAlive(record.pid), record };
};

export const stopDetachedFleet = async (cwd: string = process.cwd(), stateDir = DEFAULT_STATE_DIR): Promise<{ stopped: boolean; pid?: number; message: string }> => {
  const pidPath = pidFilePath(cwd, stateDir);
  const record = await readJsonIfExists<FleetPidRecord>(pidPath);
  if (!record) return { stopped: false, message: 'No running fleet found.' };
  if (!isProcessAlive(record.pid)) {
    await rm(pidPath, { force: true });
    return { stopped: false, pid: record.pid, message: `Cleaned stale fleet record (pid=${record.pid} already exited).` };
  }
  try {
    process.kill(record.pid, 'SIGTERM');
  } catch {
    /* ignore race */
  }
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline && isProcessAlive(record.pid)) {
    await new Promise((r) => setTimeout(r, 120));
  }
  if (isProcessAlive(record.pid)) {
    try { process.kill(record.pid, 'SIGKILL'); } catch { /* ignore */ }
  }
  await rm(pidPath, { force: true });
  return { stopped: true, pid: record.pid, message: `Stopped fleet (pid=${record.pid}).` };
};

export const readFleetLogs = async (
  cwd: string = process.cwd(),
  opts: { stateDir?: string; lines?: number } = {},
): Promise<{ path: string; text: string }> => {
  const logPath = logFilePath(cwd, opts.stateDir ?? DEFAULT_STATE_DIR);
  const maxLines = Math.max(1, opts.lines ?? 80);
  try {
    const raw = await readFile(logPath, 'utf8');
    const split = raw.split(/\r?\n/);
    return { path: logPath, text: split.slice(-maxLines).join('\n') };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return { path: logPath, text: '' };
    }
    throw err;
  }
};
