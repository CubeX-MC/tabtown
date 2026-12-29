#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { DEFAULT_ROOM_ID, exportChronicleJson, generateSecretKeyHex, publicKeyFromSecret, type ChunkKey, type ChronicleEntry } from 'tabtown-core';
import { createFileStorage } from './adapters/fileStorage.js';
import { createLlmGenerate } from './adapters/llm.js';
import { createNostrTransportAdapter } from './adapters/nostrRelay.js';
import { createLoopbackBus, createWsRelayAdapter } from './adapters/transport.js';
import {
  buildRelayConfig,
  createWebRtcTransportAdapter,
  loadNodeWebRtcPlatform,
  parseIceServers,
} from './adapters/webrtc.js';
import { createDaemonCitizen } from './daemon.js';
import { startHttpMcp, startStdioMcp } from './mcp/server.js';
import type { BudgetConfig } from './sandbox/budgetGate.js';

const argOf = (flag: string): string | undefined => {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
};

const listArgOf = (flag: string): string[] | undefined => {
  const raw = argOf(flag);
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

const main = async () => {
  const identityFile = argOf('--identity') ?? './citizen.key.json';
  const budgetFile = argOf('--budget') ?? './budget.json';
  const chunks = (argOf('--chunks') ?? '0_0').split(',').filter(Boolean) as ChunkKey[];
  const mcpPort = Number(argOf('--mcp-port') ?? 0);
  const transportMode = argOf('--transport') ?? 'webrtc';
  const roomId = argOf('--room')?.trim() || DEFAULT_ROOM_ID;
  const iceServersArg = argOf('--ice-servers');
  const relayUrl = argOf('--relay');
  const nostrUrls = listArgOf('--nostr');
  const mqttUrls = listArgOf('--mqtt');
  const torrentUrls = listArgOf('--torrent');
  const isLighthouse = process.argv.includes('--lighthouse');
  const useStdio = process.argv.includes('--stdio') || !mcpPort;
  const chronicleOut = argOf('--chronicle-out');
  const archiveDir = argOf('--archive-dir') ?? process.env.TABTOWN_ARCHIVE_DIR;

  if (transportMode !== 'webrtc' && transportMode !== 'relay') {
    throw new Error('--transport expects webrtc | relay');
  }
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(roomId)) {
    throw new Error('--room must match /^[a-zA-Z0-9_-]{1,64}$/');
  }

  const rentScope = argOf('--rent');
  const pricing = argOf('--pricing') ?? 'charity';
  const llmUrl = argOf('--llm');
  const llmModel = argOf('--model');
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
      ? createNostrTransportAdapter(peerId, nostrUrls)
      : relayUrl
        ? createWsRelayAdapter(peerId, [relayUrl])
        : createLoopbackBus().connect(peerId);
  }

  const citizen = await createDaemonCitizen({
    secretKeyHex,
    displayName: identity?.displayName,
    bio: identity?.bio,
    chunks,
    lighthouse: isLighthouse,
    budget,
    storage,
    transport,
    ...(archiveDir ? { archiveDir: resolve(archiveDir) } : {}),
    ...(rentScope && llmUrl && llmModel && {
      modelLabel: llmModel,
      generate: createLlmGenerate(llmUrl, llmModel, process.env.TABTOWN_LLM_KEY),
      rental: {
        enabled: true,
        scope: rentScope === 'global' ? 'global_market' as const : 'local_chunk' as const,
        pricingMode: ({ charity: 'public_charity', barter: 'witness_barter', claim: 'claim_backed' } as const)[pricing as 'charity' | 'barter' | 'claim'],
        maxTicksPerHour: Number(argOf('--max-ticks') ?? 60),
      },
    }),
  });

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

main().catch((err) => {
  console.error('[tabtown-daemon] Fatal error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
