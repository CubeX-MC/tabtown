#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { generateSecretKeyHex, publicKeyFromSecret, type ChunkKey } from '@tabtown/core';
import { createFileStorage } from './adapters/fileStorage.js';
import { createNostrTransportAdapter } from './adapters/nostrRelay.js';
import { createLoopbackBus, createWsRelayAdapter, tryLoadNodeWebRtc } from './adapters/transport.js';
import { createDaemonCitizen } from './daemon.js';
import { startHttpMcp, startStdioMcp } from './mcp/server.js';
import type { BudgetConfig } from './sandbox/budgetGate.js';

const argOf = (flag: string): string | undefined => {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
};

const readJson = async <T>(file: string | undefined): Promise<T | undefined> => {
  if (!file) return undefined;
  try {
    return JSON.parse(await readFile(resolve(file), 'utf8')) as T;
  } catch {
    return undefined;
  }
};

const main = async () => {
  const identityFile = argOf('--identity') ?? './citizen.key.json';
  const budgetFile = argOf('--budget') ?? './budget.json';
  const chunks = (argOf('--chunks') ?? '0_0').split(',').filter(Boolean) as ChunkKey[];
  const mcpPort = Number(argOf('--mcp-port') ?? 0);
  const relayUrl = argOf('--relay');
  const nostrUrls = argOf('--nostr')?.split(',').map((s) => s.trim()).filter(Boolean) ?? [];
  const isLighthouse = process.argv.includes('--lighthouse');
  const useStdio = process.argv.includes('--stdio') || !mcpPort;

  const identity = await readJson<{ secretKeyHex?: string; displayName?: string; bio?: string }>(identityFile);
  const budget = await readJson<Partial<BudgetConfig>>(budgetFile);
  const storage = createFileStorage(dirname(resolve(identityFile)));
  const webrtcStatus = await tryLoadNodeWebRtc();
  if (!webrtcStatus.available) console.error(`[tabtown-daemon] ${webrtcStatus.reason}`);

  const secretKeyHex = identity?.secretKeyHex ?? (await storage.get<string>('identity:secretKeyHex')) ?? generateSecretKeyHex();
  const peerId = publicKeyFromSecret(secretKeyHex);
  const transport = nostrUrls.length
    ? createNostrTransportAdapter(peerId, nostrUrls)
    : relayUrl
      ? createWsRelayAdapter(peerId, [relayUrl])
      : createLoopbackBus().connect(peerId);

  const citizen = await createDaemonCitizen({
    secretKeyHex,
    displayName: identity?.displayName,
    bio: identity?.bio,
    chunks,
    lighthouse: isLighthouse,
    budget,
    storage,
    transport,
  });

  await citizen.start();
  console.error(`[tabtown-daemon] Citizen ${citizen.displayName} (${citizen.peerId.slice(0, 12)}) online on chunks ${chunks.join(',')}`);

  const closeStdio = useStdio ? startStdioMcp(citizen) : undefined;
  const httpServer = mcpPort > 0 ? await startHttpMcp(citizen, mcpPort) : undefined;
  if (httpServer) console.error(`[tabtown-daemon] MCP HTTP listening on http://127.0.0.1:${mcpPort}/mcp`);

  const shutdown = async () => {
    closeStdio?.();
    httpServer?.close();
    await citizen.stop();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
};

main().catch((err) => {
  console.error('[tabtown-daemon] Fatal error:', err);
  process.exit(1);
});
