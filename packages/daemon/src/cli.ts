#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_ROOM_ID,
  exportChronicleJson,
  generateSecretKeyHex,
  normalizeRoomId,
  publicKeyFromSecret,
  type ChunkKey,
  type ChronicleEntry,
} from 'tabtown-core';
import { createFileStorage } from './adapters/fileStorage.js';
import { createLlmGenerate } from './adapters/llm.js';
import { buildAutonomousSnapshot, buildProxyReplyMessages } from './fleet/agentLoop.js';
import { createConcurrencyQueue, INFERENCE_PRIORITY } from './fleet/llmQueue.js';
import { createNostrTransportAdapter } from './adapters/nostrRelay.js';
import { createLoopbackBus, createWsRelayAdapter } from './adapters/transport.js';
import {
  buildRelayConfig,
  createWebRtcTransportAdapter,
  loadNodeWebRtcPlatform,
  parseIceServers,
} from './adapters/webrtc.js';
import { createDaemonCitizen } from './daemon.js';
import { formatDoctorReport, runDoctor } from './fleet/doctor.js';
import { runInit } from './fleet/initWizard.js';
import { probeLlmModels } from './fleet/llmQueue.js';
import {
  DEFAULT_OLLAMA_BASE_URL,
  DEFAULT_STATE_DIR,
  findManifestPath,
  loadManifest,
  slugifyCitizenId,
  type FleetManifest,
} from './fleet/manifest.js';
import {
  getFleetStatus,
  preflightFleet,
  readFleetLogs,
  startDetachedFleet,
  startFleet,
  stopDetachedFleet,
} from './fleet/runner.js';
import { createColorizer, shouldUseColor } from './fleet/ui.js';
import { startHttpMcp, startStdioMcp } from './mcp/server.js';
import type { BudgetConfig } from './sandbox/budgetGate.js';

const CLI_PATH = fileURLToPath(import.meta.url);

const readVersion = (): string => {
  try {
    const pkg = JSON.parse(readFileSync(resolve(dirname(CLI_PATH), '../package.json'), 'utf8')) as { version?: string };
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
};

const argv = process.argv.slice(2);

const hasFlag = (args: readonly string[], ...flags: string[]): boolean =>
  flags.some((f) => args.includes(f));

const argOf = (args: readonly string[], flag: string): string | undefined => {
  const idx = args.indexOf(flag);
  if (idx >= 0) return args[idx + 1];
  const prefix = `${flag}=`;
  const hit = args.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : undefined;
};

const listArgOf = (args: readonly string[], flag: string): string[] | undefined => {
  const raw = argOf(args, flag);
  if (raw === undefined) return undefined;
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
};

const readJson = async <T>(file: string | undefined): Promise<T | undefined> => {
  if (!file) return undefined;
  let text: string;
  try {
    text = await readFile(resolve(file), 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw err;
  }
  return JSON.parse(text) as T;
};

const MAIN_HELP = `TabTown CLI v${readVersion()} — Headless AI citizens & decentralized P2P fleet runner

Usage:
  tabtown <command> [options]
  tabtown-daemon [legacy-flags]   (direct single-citizen MCP daemon)

Commands:
  init       Interactive setup wizard; writes tabtown.yaml + .gitignore
  up         Launch the full fleet from tabtown.yaml (built-in staggered agent loop)
  run        Quickstart: launch 1 autonomous citizen with zero config file
  status     Show detached fleet status
  logs       Show detached fleet logs
  down       Gracefully stop a detached fleet
  doctor     Check Node, WebSocket, WebRTC, local LLM, relays, and STUN

Global options:
  -h, --help      Show help and exit
  -v, --version   Show version and exit
  --no-color      Disable ANSI colors (also respects NO_COLOR)

Legacy daemon flags (when no command is given):
  --identity <file>   Citizen key file (default: ./citizen.key.json)
  --budget <file>     Budget guardrail file (default: ./budget.json)
  --chunks <a,b>      Subscribed chunk keys (default: 0_0)
  --room <id>         Room id (default: town)
  --transport <mode>  webrtc | relay (default: webrtc)
  --mcp-port <port>   Start localhost HTTP MCP server on 127.0.0.1:<port>/mcp
  --stdio             Start stdio MCP server (default when --mcp-port is omitted)
  --archive-dir <dir> Disk directory for persistent Lost Media blobs
  --lighthouse        Advertise chunk_seeding capability
  --nostr/--mqtt/--torrent <urls>  Override signaling relays (comma-separated)
  --ice-servers <val> STUN URLs, JSON array, or .json path
  --rent local|global --llm <url> --model <name>  Enable compute rental for natives

Examples:
  npx tabtown init
  npx tabtown up
  npx tabtown run --name "阿麦" --persona "爱种浆果的面包师" --model qwen3.5:4b
  npx tabtown doctor
`;

const SUBCOMMAND_HELP: Record<string, string> = {
  init: `Usage: tabtown init [options]

Creates a Compose-style tabtown.yaml manifest and appends .tabtown/ & *.key.json to .gitignore.

Options:
  --yes               Skip prompts and write starter config immediately
  -f, --file <path>   Output file (tabtown.yaml or tabtown.json)
  --llm <url>         OpenAI-compatible base URL (default: ${DEFAULT_OLLAMA_BASE_URL})
  --model <name>      Preferred model name (auto-detected from Ollama if omitted)
  --room <id>         Default room id (default: ${DEFAULT_ROOM_ID})
`,
  up: `Usage: tabtown up [options]

Runs preflight checks, isolates each citizen under .tabtown/citizens/<id>/,
and starts the built-in staggered autonomous agent loop (llm.maxConcurrent defaults to 1).

Options:
  -f, --file <path>   Manifest path (auto-discovers tabtown.yaml / .yml / .json)
  -d, --detach        Run in the background (inspect via status/logs, stop via down)
  --mcp               Auto-assign localhost HTTP MCP ports (127.0.0.1) for citizens
  --skip-preflight    Skip LLM reachability check before launching
  --no-color          Disable ANSI colors
`,
  run: `Usage: tabtown run --name <name> [options]

Launches a single autonomous citizen immediately with zero config file.
State and keys are stored under .tabtown/citizens/<slug>/ (gitignored).

Options:
  --name <name>        Citizen display name (required)
  --persona <text>     Short persona / role description
  --model <name>       Model name (auto-detected from local Ollama if omitted)
  --llm <url>          OpenAI-compatible base URL (default: ${DEFAULT_OLLAMA_BASE_URL})
  --room <id>          Room id (default: ${DEFAULT_ROOM_ID})
  --chunks <a,b>       Chunk keys (default: 0_0)
  --interval <sec>     Think interval in seconds (default: 18)
  --mcp-port <port>    Optional localhost HTTP MCP port (127.0.0.1)
  --transport <mode>   webrtc | relay (default: webrtc)
  --no-llm             Connect without autonomous LLM loop
  --skip-preflight     Skip LLM reachability check
`,
  status: `Usage: tabtown status [--json] [--state-dir <dir>]

Prints whether a detached fleet is running and lists its citizens and MCP ports.
`,
  logs: `Usage: tabtown logs [-n <lines>] [-f|--follow] [--state-dir <dir>]

Displays recent lines from .tabtown/logs/fleet.log.
`,
  down: `Usage: tabtown down [--state-dir <dir>]

Sends SIGTERM to a detached fleet and waits cleanly for shutdown.
`,
  doctor: `Usage: tabtown doctor [options]

Checks Node version, WebSocket (native / ws fallback), node-datachannel WebRTC,
local LLM reachability & models, signaling relays, and STUN/UDP connectivity.

Options:
  --llm <url>      LLM base URL to probe (default: ${DEFAULT_OLLAMA_BASE_URL})
  --model <name>   Check whether this model is installed
  --skip-network   Skip relay and STUN probes (offline check)
  --json           Emit JSON report
  --no-color       Disable ANSI colors
`,
};

const runLegacyDaemon = async (args: readonly string[]) => {
  const identityFile = argOf(args, '--identity') ?? './citizen.key.json';
  const budgetFile = argOf(args, '--budget') ?? './budget.json';
  const chunks = (argOf(args, '--chunks') ?? '0_0').split(',').filter(Boolean) as ChunkKey[];
  const mcpPort = Number(argOf(args, '--mcp-port') ?? 0);
  const transportMode = argOf(args, '--transport') ?? 'webrtc';
  const rawRoomId = argOf(args, '--room')?.trim();
  if (rawRoomId && !/^[a-zA-Z0-9_-]{1,64}$/.test(rawRoomId)) {
    throw new Error('--room must match /^[a-zA-Z0-9_-]{1,64}$/');
  }
  const roomId = normalizeRoomId(rawRoomId ?? DEFAULT_ROOM_ID);
  const iceServersArg = argOf(args, '--ice-servers');
  const relayUrl = argOf(args, '--relay');
  const nostrUrls = listArgOf(args, '--nostr');
  const mqttUrls = listArgOf(args, '--mqtt');
  const torrentUrls = listArgOf(args, '--torrent');
  const isLighthouse = hasFlag(args, '--lighthouse');
  const useStdio = hasFlag(args, '--stdio') || !mcpPort;
  const chronicleOut = argOf(args, '--chronicle-out');
  const archiveDir = argOf(args, '--archive-dir') ?? process.env.TABTOWN_ARCHIVE_DIR;

  if (transportMode !== 'webrtc' && transportMode !== 'relay') {
    throw new Error('--transport expects webrtc | relay');
  }

  const rentScope = argOf(args, '--rent');
  const pricing = argOf(args, '--pricing') ?? 'charity';
  const llmUrl = argOf(args, '--llm');
  const llmModel = argOf(args, '--model');
  if (rentScope && !['local', 'global'].includes(rentScope)) throw new Error('--rent expects local | global');
  if (!['charity', 'barter', 'claim'].includes(pricing)) throw new Error('--pricing expects charity | barter | claim');
  if (rentScope && !(llmUrl && llmModel)) throw new Error('--rent needs --llm <OpenAI-compatible base url> and --model <name>');

  const identity = await readJson<{ secretKeyHex?: string; displayName?: string; bio?: string }>(identityFile);
  const budget = await readJson<Partial<BudgetConfig>>(budgetFile);
  const storage = createFileStorage(dirname(resolve(identityFile)));
  const secretKeyHex = identity?.secretKeyHex ?? (await storage.get<string>('identity:secretKeyHex')) ?? generateSecretKeyHex();
  const peerId = publicKeyFromSecret(secretKeyHex);

  let transport;
  if (transportMode === 'webrtc') {
    const webrtc = await loadNodeWebRtcPlatform();
    const relays = buildRelayConfig({ nostr: nostrUrls, mqtt: mqttUrls, torrent: torrentUrls });
    const iceServers = await parseIceServers(iceServersArg);
    transport = createWebRtcTransportAdapter({
      secretKeyHex,
      roomId,
      relays,
      iceServers,
      platform: webrtc.platform,
      onCleanup: webrtc.cleanup,
    });
  } else {
    transport = nostrUrls?.length
      ? createNostrTransportAdapter(peerId, nostrUrls, { roomId })
      : relayUrl
        ? createWsRelayAdapter(peerId, [relayUrl], { roomId })
        : createLoopbackBus().connect(peerId);
  }

  const llmGenerate = llmUrl && llmModel
    ? createLlmGenerate(llmUrl, llmModel, process.env.TABTOWN_LLM_KEY)
    : undefined;
  const cliLlmQueue = llmGenerate ? createConcurrencyQueue(1) : undefined;
  let cliCitizenRef: Awaited<ReturnType<typeof createDaemonCitizen>> | undefined;
  const cliAnswerProxy = llmGenerate && cliLlmQueue
    ? async (promptText: string, fromName: string, isSwarm: boolean, maxTokens: number, priority: number) => {
        const snap = cliCitizenRef
          ? buildAutonomousSnapshot(cliCitizenRef)
          : {
              self: { name: identity?.displayName ?? 'Citizen', chunk: chunks[0] ?? '0_0', pos: { x: 0, z: 0 }, hp: 100, hunger: 100, vitalState: 'healthy', pose: 'stand', heldItemId: null },
              nearbyPeers: [],
              recentChat: [],
              salientObjects: [],
            };
        const messages = buildProxyReplyMessages(identity?.bio ?? '', cliCitizenRef?.displayName ?? identity?.displayName ?? 'Citizen', fromName, promptText, snap, isSwarm);
        return cliLlmQueue.run(() => llmGenerate(messages, Math.min(maxTokens, 260)), { priority });
      }
    : undefined;

  const citizen = await createDaemonCitizen({
    secretKeyHex,
    displayName: identity?.displayName,
    bio: identity?.bio,
    chunks,
    lighthouse: isLighthouse,
    budget,
    storage,
    transport,
    dataDir: dirname(resolve(identityFile)),
    roomId,
    ...(archiveDir ? { archiveDir: resolve(archiveDir) } : {}),
    ...(cliAnswerProxy ? {
      onProxyPrompt: (promptText, fromPeerId, claim, maxTokens) =>
        cliAnswerProxy(promptText, fromPeerId.slice(0, 8), false, maxTokens ?? 220, claim ? INFERENCE_PRIORITY.proxyService : INFERENCE_PRIORITY.humanDirect),
      onProxyRequest: (req) =>
        cliAnswerProxy(req.promptText, req.fromName, req.isSwarm, 220, INFERENCE_PRIORITY.humanDirect),
    } : {
      mcpOnlyProxyInbox: Boolean(useStdio || mcpPort),
    }),
    ...(rentScope && llmGenerate && cliLlmQueue && llmModel && {
      modelLabel: llmModel,
      generate: (msgs, maxTokens) => cliLlmQueue.run(() => llmGenerate(msgs, maxTokens), { priority: INFERENCE_PRIORITY.autonomous }),
      rental: {
        enabled: true,
        scope: rentScope === 'global' ? 'global_market' as const : 'local_chunk' as const,
        pricingMode: ({ charity: 'public_charity', barter: 'witness_barter', claim: 'claim_backed' } as const)[pricing as 'charity' | 'barter' | 'claim'],
        maxTicksPerHour: Number(argOf(args, '--max-ticks') ?? 60),
      },
    }),
  });
  cliCitizenRef = citizen;

  await citizen.start();
  console.error(
    `[tabtown-daemon] Citizen ${citizen.displayName} (${citizen.peerId.slice(0, 12)}) online ` +
    `via ${transportMode} (room=${roomId}) on chunks ${chunks.join(',')}`,
  );

  const flushChronicle = async () => {
    if (!chronicleOut) return;
    const feed = citizen.readResource('town://chronicle') as { entries?: ChronicleEntry[] } | null;
    await writeFile(resolve(chronicleOut), exportChronicleJson(feed?.entries ?? [], { room: roomId, chunk: chunks[0] }), 'utf8');
  };
  const chronicleTimer = chronicleOut ? setInterval(() => void flushChronicle().catch(() => {}), 5_000) : undefined;
  let shuttingDown = false;
  let closeStdio: (() => void) | undefined;
  let httpServer: Awaited<ReturnType<typeof startHttpMcp>> | undefined;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(chronicleTimer);
    await flushChronicle().catch(() => {});
    closeStdio?.();
    httpServer?.closeAllConnections?.();
    httpServer?.close();
    try {
      await citizen.stop();
    } finally {
      process.exit(0);
    }
  };

  closeStdio = useStdio ? startStdioMcp(citizen, () => void shutdown()) : undefined;
  httpServer = mcpPort > 0 ? await startHttpMcp(citizen, mcpPort) : undefined;
  if (httpServer) console.error(`[tabtown-daemon] MCP HTTP listening on http://127.0.0.1:${mcpPort}/mcp`);

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
};

const runForegroundFleet = async (manifest: FleetManifest, opts: { enableMcp: boolean; skipPreflight: boolean; color: boolean }) => {
  const fleet = await startFleet(manifest, {
    enableMcp: opts.enableMcp,
    skipPreflight: opts.skipPreflight,
    color: opts.color,
    log: (line) => console.log(line),
  });
  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    console.error('Shutting down fleet...');
    try {
      await fleet.stop();
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
};

const main = async () => {
  const noColor = hasFlag(argv, '--no-color');
  const cleanedArgs = argv.filter((a) => a !== '--no-color');
  const first = cleanedArgs[0];
  const rest = cleanedArgs.slice(1);
  const subcommands = new Set(['init', 'up', 'run', 'status', 'logs', 'down', 'doctor', '__fleet-worker']);

  if (hasFlag(argv, '-v', '--version') && (!first || !subcommands.has(first) || hasFlag(rest, '-v', '--version'))) {
    console.log(readVersion());
    process.exit(0);
  }
  if (first && subcommands.has(first) && hasFlag(rest, '-h', '--help') && first !== '__fleet-worker') {
    console.log(SUBCOMMAND_HELP[first] ?? MAIN_HELP);
    process.exit(0);
  }
  if (hasFlag(argv, '-h', '--help') && (!first || !subcommands.has(first))) {
    console.log(MAIN_HELP);
    process.exit(0);
  }

  switch (first) {
    case 'init': {
      const res = await runInit({
        yes: hasFlag(rest, '--yes', '-y'),
        file: argOf(rest, '--file') ?? argOf(rest, '-f'),
        llmBaseUrl: argOf(rest, '--llm'),
        model: argOf(rest, '--model'),
        room: argOf(rest, '--room'),
      });
      if (res.cancelled) process.exit(0);
      console.log(`Created ${res.manifestPath} (${res.manifest.citizens.length} citizen(s))`);
      if (res.gitignoreUpdated) console.log(`Updated ${res.gitignorePath} to ignore .tabtown/ and *.key.json`);
      console.log('Next step: npx tabtown up');
      return;
    }

    case 'up': {
      const explicitFile = argOf(rest, '--file') ?? argOf(rest, '-f');
      const manifestPath = await findManifestPath(process.cwd(), explicitFile);
      if (!manifestPath) {
        console.error(
          explicitFile
            ? `Manifest not found: ${explicitFile}`
            : 'No tabtown.yaml (or tabtown.json) found. Run "npx tabtown init" first, or use "npx tabtown run --name ...".',
        );
        process.exit(1);
      }
      const manifest = await loadManifest(manifestPath);
      const skipPreflight = hasFlag(rest, '--skip-preflight');
      const enableMcp = hasFlag(rest, '--mcp');
      if (!skipPreflight) {
        const pre = await preflightFleet(manifest);
        for (const msg of pre.messages) console.error(`[preflight] ${msg}`);
        if (!pre.ok) process.exit(1);
      }
      if (hasFlag(rest, '-d', '--detach')) {
        const rec = await startDetachedFleet(CLI_PATH, manifestPath, manifest, { enableMcp });
        console.log(`Fleet started in background (pid=${rec.pid}, citizens=${rec.citizens.length})`);
        console.log(`Logs: ${rec.logPath}`);
        console.log('Commands: npx tabtown status | npx tabtown logs | npx tabtown down');
        return;
      }
      const useColor = shouldUseColor({ noColor, stream: process.stdout });
      await runForegroundFleet(manifest, { enableMcp, skipPreflight: true, color: useColor });
      return;
    }

    case '__fleet-worker': {
      const manifestPath = argOf(rest, '--file');
      if (!manifestPath) throw new Error('__fleet-worker requires --file <path>');
      const manifest = await loadManifest(manifestPath);
      await runForegroundFleet(manifest, {
        enableMcp: hasFlag(rest, '--mcp'),
        skipPreflight: true,
        color: false,
      });
      return;
    }

    case 'run': {
      const name = argOf(rest, '--name')?.trim();
      if (!name) {
        console.error('Missing required --name <citizen-name>. Example: npx tabtown run --name "阿麦" --persona "爱种浆果的面包师" --model qwen3.5:4b');
        process.exit(2);
      }
      const noLlm = hasFlag(rest, '--no-llm');
      const llmBaseUrl = (argOf(rest, '--llm') ?? DEFAULT_OLLAMA_BASE_URL).replace(/\/+$/, '');
      let model = argOf(rest, '--model');
      if (!noLlm && !model) {
        const probe = await probeLlmModels(llmBaseUrl, { timeoutMs: 2_500 });
        model = probe.models[0];
        if (!model) {
          console.error(
            probe.reachable
              ? `No models found at ${llmBaseUrl}. Pull one (e.g. ollama pull qwen3.5:4b) or pass --model <name>.`
              : `Cannot reach local LLM at ${llmBaseUrl}. Start Ollama ("ollama serve"), pass --llm <url>, or use --no-llm.`,
          );
          process.exit(1);
        }
      }
      const transportMode = (argOf(rest, '--transport') ?? 'webrtc') as 'webrtc' | 'relay';
      if (transportMode !== 'webrtc' && transportMode !== 'relay') throw new Error('--transport expects webrtc | relay');
      const rawRoom = argOf(rest, '--room')?.trim();
      const room = normalizeRoomId(rawRoom ?? DEFAULT_ROOM_ID);
      const chunks = (argOf(rest, '--chunks') ?? '0_0').split(',').map((s) => s.trim()).filter(Boolean) as ChunkKey[];
      const mcpPort = argOf(rest, '--mcp-port') ? Number(argOf(rest, '--mcp-port')) : undefined;
      const intervalSec = Number(argOf(rest, '--interval') ?? 18);
      const manifest: FleetManifest = {
        version: 1,
        room,
        transport: transportMode,
        chunks,
        stateDir: DEFAULT_STATE_DIR,
        ...(!noLlm && model ? {
          llm: {
            provider: llmBaseUrl.includes('11434') ? 'ollama' : 'openai-compatible',
            baseUrl: llmBaseUrl,
            model,
            maxConcurrent: 1,
            timeoutSec: 90,
          },
        } : {}),
        citizens: [{
          id: slugifyCitizenId(name),
          name: name.slice(0, 20),
          persona: (argOf(rest, '--persona') ?? '').trim().slice(0, 400),
          chunks,
          intervalSec,
          lighthouse: hasFlag(rest, '--lighthouse'),
          ...(mcpPort ? { mcpPort } : {}),
          autonomy: !noLlm,
        }],
      };
      const skipPreflight = hasFlag(rest, '--skip-preflight') || noLlm;
      const useColor = shouldUseColor({ noColor, stream: process.stdout });
      await runForegroundFleet(manifest, { enableMcp: false, skipPreflight, color: useColor });
      return;
    }

    case 'status': {
      const stateDir = argOf(rest, '--state-dir') ?? DEFAULT_STATE_DIR;
      const status = await getFleetStatus(process.cwd(), stateDir);
      if (hasFlag(rest, '--json')) {
        console.log(JSON.stringify(status, null, 2));
        process.exit(status.running ? 0 : 1);
      }
      if (!status.record) {
        console.log('Fleet is not running.');
        process.exit(1);
      }
      const c = createColorizer(shouldUseColor({ noColor, stream: process.stdout }));
      const badge = status.running ? c.green('RUNNING') : c.yellow('STOPPED');
      console.log(`Fleet ${badge} (pid=${status.record.pid}, room=${status.record.room}, transport=${status.record.transport})`);
      for (const ct of status.record.citizens) {
        const mcp = ct.mcpPort ? ` · http://127.0.0.1:${ct.mcpPort}/mcp` : '';
        console.log(`  - ${ct.name} (${ct.id}) chunks=${ct.chunks.join(',')}${mcp}`);
      }
      console.log(`Logs: ${status.record.logPath}`);
      process.exit(status.running ? 0 : 1);
    }

    case 'logs': {
      const stateDir = argOf(rest, '--state-dir') ?? DEFAULT_STATE_DIR;
      const lines = Number(argOf(rest, '-n') ?? argOf(rest, '--lines') ?? 80);
      const follow = hasFlag(rest, '-f', '--follow');
      let lastLen = 0;
      const dump = async () => {
        const out = await readFleetLogs(process.cwd(), { stateDir, lines });
        if (!out.text && lastLen === 0) {
          console.log(`No logs yet at ${out.path}`);
          return;
        }
        if (follow) {
          const full = await readFile(out.path, 'utf8').catch(() => '');
          if (full.length > lastLen) {
            process.stdout.write(full.slice(lastLen));
            lastLen = full.length;
          }
        } else {
          console.log(out.text);
        }
      };
      await dump();
      if (follow) {
        const timer = setInterval(() => void dump().catch(() => {}), 1_000);
        process.on('SIGINT', () => { clearInterval(timer); process.exit(0); });
        process.on('SIGTERM', () => { clearInterval(timer); process.exit(0); });
      }
      return;
    }

    case 'down': {
      const stateDir = argOf(rest, '--state-dir') ?? DEFAULT_STATE_DIR;
      const res = await stopDetachedFleet(process.cwd(), stateDir);
      console.log(res.message);
      return;
    }

    case 'doctor': {
      const report = await runDoctor({
        llmBaseUrl: argOf(rest, '--llm'),
        llmModel: argOf(rest, '--model'),
        skipNetwork: hasFlag(rest, '--skip-network'),
      });
      if (hasFlag(rest, '--json')) {
        console.log(JSON.stringify(report, null, 2));
      } else {
        const useColor = shouldUseColor({ noColor, stream: process.stdout });
        console.log(formatDoctorReport(report, useColor));
      }
      process.exit(report.ok ? 0 : 1);
    }

    default: {
      if (first && !first.startsWith('-')) {
        console.error(`Unknown command "${first}". Run "tabtown --help" for usage.`);
        process.exit(2);
      }
      await runLegacyDaemon(cleanedArgs);
    }
  }
};

main().catch((err) => {
  console.error('[tabtown] Error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
