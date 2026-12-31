import { createSocket } from 'node:dgram';
import { randomBytes } from 'node:crypto';
import { DEFAULT_RELAYS } from 'tabtown-core';
import { resolveNodeWebSocket } from '../adapters/wsFallback.js';
import { probeLlmModels } from './llmQueue.js';
import { DEFAULT_OLLAMA_BASE_URL } from './manifest.js';
import { createColorizer } from './ui.js';

export type CheckStatus = 'pass' | 'warn' | 'fail';

export interface DoctorCheck {
  id: string;
  label: string;
  status: CheckStatus;
  detail: string;
  fix?: string;
}

export interface DoctorReport {
  ok: boolean;
  checks: DoctorCheck[];
}

export interface DoctorOptions {
  llmBaseUrl?: string;
  llmModel?: string;
  timeoutMs?: number;
  nodeVersion?: string;
  skipNetwork?: boolean;
  relays?: readonly string[];
  stunUrls?: readonly string[];
}

const parseMajor = (version: string): number => {
  const m = /^v?(\d+)/.exec(version.trim());
  return m ? Number(m[1]) : 0;
};

const probeWsRelay = async (url: string, timeoutMs: number): Promise<{ ok: boolean; ms: number; reason?: string }> => {
  const started = Date.now();
  let WsCtor;
  try {
    ({ ctor: WsCtor } = await resolveNodeWebSocket());
  } catch (err) {
    return { ok: false, ms: Date.now() - started, reason: err instanceof Error ? err.message : String(err) };
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean, reason?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws?.close(); } catch { /* ignore */ }
      resolve({ ok, ms: Date.now() - started, ...(reason ? { reason } : {}) });
    };
    const timer = setTimeout(() => finish(false, 'timeout'), timeoutMs);
    let ws: InstanceType<typeof WsCtor> | undefined;
    try {
      const protocol = url.toLowerCase().includes('mqtt') ? 'mqtt' : undefined;
      ws = protocol ? new WsCtor(url, protocol) : new WsCtor(url);
      ws.onopen = () => finish(true);
      ws.onerror = () => finish(false, 'error');
      ws.onclose = () => finish(false, 'closed');
    } catch (err) {
      finish(false, err instanceof Error ? err.message : String(err));
    }
  });
};

const buildStunBindingRequest = (): Buffer => {
  const buf = Buffer.alloc(20);
  buf.writeUInt16BE(0x0001, 0); // Binding Request
  buf.writeUInt16BE(0, 2); // Length
  buf.writeUInt32BE(0x2112a442, 4); // Magic Cookie (RFC 5389)
  randomBytes(12).copy(buf, 8);
  return buf;
};

const probeStunServer = (stunUrl: string, timeoutMs: number): Promise<{ ok: boolean; ms: number; reason?: string }> => {
  const started = Date.now();
  const match = /^stuns?:([^:/]+)(?::(\d+))?$/i.exec(stunUrl.trim());
  if (!match) return Promise.resolve({ ok: false, ms: 0, reason: 'invalid_url' });
  const host = match[1]!;
  const port = Number(match[2] ?? 3478);

  return new Promise((resolve) => {
    let settled = false;
    const sock = createSocket('udp4');
    const finish = (ok: boolean, reason?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { sock.close(); } catch { /* ignore */ }
      resolve({ ok, ms: Date.now() - started, ...(reason ? { reason } : {}) });
    };
    const timer = setTimeout(() => finish(false, 'timeout'), timeoutMs);
    sock.once('error', (err) => finish(false, err.message));
    sock.once('message', (msg) => {
      const isBindingResponse = msg.length >= 20 && msg.readUInt16BE(0) === 0x0101;
      finish(isBindingResponse, isBindingResponse ? undefined : 'unexpected_response');
    });
    const req = buildStunBindingRequest();
    sock.send(req, port, host, (err) => {
      if (err) finish(false, err.message);
    });
  });
};

export const runDoctor = async (opts: DoctorOptions = {}): Promise<DoctorReport> => {
  const checks: DoctorCheck[] = [];
  const timeoutMs = opts.timeoutMs ?? 3_500;

  // 1. Node.js version
  const nodeVer = opts.nodeVersion ?? process.version;
  const major = parseMajor(nodeVer);
  if (major >= 22) {
    checks.push({ id: 'node', label: 'Node.js', status: 'pass', detail: nodeVer });
  } else if (major >= 20) {
    checks.push({ id: 'node', label: 'Node.js', status: 'warn', detail: `${nodeVer} (Node 22.12+ recommended; using ws fallback)` });
  } else {
    checks.push({
      id: 'node',
      label: 'Node.js',
      status: 'fail',
      detail: `${nodeVer} (requires >= 20.0.0)`,
      fix: 'Upgrade Node.js to >= 20 (22 LTS recommended).',
    });
  }

  // 2. WebSocket constructor (native or ws fallback)
  try {
    const ws = await resolveNodeWebSocket();
    checks.push({
      id: 'websocket',
      label: 'WebSocket',
      status: 'pass',
      detail: ws.source === 'native' ? 'native globalThis.WebSocket' : 'ws polyfill fallback',
    });
  } catch (err) {
    checks.push({
      id: 'websocket',
      label: 'WebSocket',
      status: 'fail',
      detail: err instanceof Error ? err.message : String(err),
      fix: 'Reinstall tabtown-daemon so the bundled ws dependency is present.',
    });
  }

  // 3. Native WebRTC (node-datachannel)
  try {
    await import('node-datachannel');
    checks.push({ id: 'webrtc', label: 'WebRTC (node-datachannel)', status: 'pass', detail: 'available' });
  } catch {
    checks.push({
      id: 'webrtc',
      label: 'WebRTC (node-datachannel)',
      status: 'warn',
      detail: 'optional native addon unavailable',
      fix: 'Install without --ignore-scripts or use --transport relay.',
    });
  }

  // 4. Local LLM endpoint
  const llmBase = opts.llmBaseUrl ?? DEFAULT_OLLAMA_BASE_URL;
  const llm = await probeLlmModels(llmBase, { timeoutMs });
  if (!llm.reachable) {
    checks.push({
      id: 'llm',
      label: 'Local LLM',
      status: 'fail',
      detail: `unreachable at ${llm.baseUrl} (${llm.error ?? 'error'})`,
      fix: llm.baseUrl.includes('11434') ? 'Start Ollama: ollama serve' : `Verify ${llm.baseUrl} is running.`,
    });
  } else if (opts.llmModel && llm.models.length > 0 && !llm.models.includes(opts.llmModel) && !llm.models.includes(`${opts.llmModel}:latest`)) {
    checks.push({
      id: 'llm',
      label: 'Local LLM',
      status: 'warn',
      detail: `reachable (${llm.latencyMs}ms), missing "${opts.llmModel}" (found: ${llm.models.slice(0, 5).join(', ')})`,
      fix: llm.baseUrl.includes('11434') ? `Pull model: ollama pull ${opts.llmModel}` : `Update llm.model in tabtown.yaml or pull "${opts.llmModel}" on your server.`,
    });
  } else {
    const modelInfo = llm.models.length > 0 ? `${llm.models.length} model(s): ${llm.models.slice(0, 4).join(', ')}` : 'reachable';
    checks.push({ id: 'llm', label: 'Local LLM', status: 'pass', detail: `${llm.baseUrl} (${llm.latencyMs}ms, ${modelInfo})` });
  }

  if (!opts.skipNetwork) {
    // 5. Signaling relays (China-friendly MQTT + Nostr + WebTorrent tracker sample)
    const relaySample = opts.relays ?? [
      DEFAULT_RELAYS.mqtt[0]!,
      DEFAULT_RELAYS.mqtt[1]!,
      DEFAULT_RELAYS.nostr[0]!,
      DEFAULT_RELAYS.nostr[1]!,
      DEFAULT_RELAYS.torrent[0]!,
    ].filter(Boolean);
    const relayResults = await Promise.all(relaySample.map(async (url) => ({ url, ...(await probeWsRelay(url, timeoutMs)) })));
    const aliveRelays = relayResults.filter((r) => r.ok);
    checks.push({
      id: 'relays',
      label: 'Signaling relays',
      status: aliveRelays.length >= 2 ? 'pass' : aliveRelays.length >= 1 ? 'warn' : 'fail',
      detail: `${aliveRelays.length}/${relayResults.length} reachable${aliveRelays[0] ? ` (fastest: ${aliveRelays[0].url} ${aliveRelays[0].ms}ms)` : ''}`,
      ...(aliveRelays.length === 0 ? { fix: 'Check firewall/proxy or configure custom relays in tabtown.yaml.' } : {}),
    });

    // 6. STUN connectivity (always include Google STUN alongside domestic defaults)
    const stunSample = opts.stunUrls ?? [...new Set([...DEFAULT_RELAYS.stun.slice(0, 3), 'stun:stun.l.google.com:19302'])];
    const stunResults = await Promise.all(stunSample.map(async (url) => ({ url, ...(await probeStunServer(url, Math.min(timeoutMs, 3_000))) })));
    const aliveStun = stunResults.filter((r) => r.ok);
    checks.push({
      id: 'stun',
      label: 'STUN / UDP NAT',
      status: aliveStun.length >= 1 ? 'pass' : 'warn',
      detail: `${aliveStun.length}/${stunResults.length} reachable${aliveStun[0] ? ` (${aliveStun[0].url} ${aliveStun[0].ms}ms)` : ''}`,
      ...(aliveStun.length === 0 ? { fix: 'UDP STUN may be blocked; configure TURN via --ice-servers or use --transport relay.' } : {}),
    });
  }

  return { ok: checks.every((c) => c.status !== 'fail'), checks };
};

export const formatDoctorReport = (report: DoctorReport, colorEnabled = false): string => {
  const c = createColorizer(colorEnabled);
  const lines = report.checks.map((item) => {
    const tag = item.status === 'pass' ? c.green('PASS') : item.status === 'warn' ? c.yellow('WARN') : c.red('FAIL');
    const fixLine = item.fix ? `\n       ${c.dim(`fix: ${item.fix}`)}` : '';
    return `  ${tag}  ${c.bold(item.label.padEnd(26))} ${item.detail}${fixLine}`;
  });
  const summary = report.ok ? c.green('Environment ready.') : c.red('One or more required checks failed.');
  return ['TabTown Doctor', '', ...lines, '', summary].join('\n');
};
