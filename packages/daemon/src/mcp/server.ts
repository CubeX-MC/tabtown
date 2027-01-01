import { createServer, type Server } from 'node:http';
import { createInterface } from 'node:readline';
import { fenceWorldText, TAP_RESOURCES, TAP_TOOLS } from 'tabtown-core';
import type { DaemonCitizen } from '../daemon.js';

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const ok = (id: JsonRpcRequest['id'], result: unknown) => ({ jsonrpc: '2.0', id: id ?? null, result });
const err = (id: JsonRpcRequest['id'], code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

// Keep game state and machine-readable ids intact. Both MCP representations must
// fence nested world text, including sign messages, history and carried relics.
const artifactTextFields = new Set([
  'name', 'stateText', 'lastActorName', 'lastActionVerb', 'verb', 'statePreview',
  'message', 'receipt', 'title', 'authorName', 'stationSummary', 'smallvilleSummary', 'reason',
]);
const fenceArtifactField = (key: string, value: unknown) =>
  typeof value === 'string' && artifactTextFields.has(key) ? fenceWorldText(key, value, 256) : value;

// Direct resource consumers already receive a fenced production.message.
const fenceArtifactResource = (key: string, value: unknown) =>
  key === 'message' ? value : fenceArtifactField(key, value);

/**
 * Zero-dependency standard Model Context Protocol (MCP) JSON-RPC 2.0 handler.
 * Supports `stdio` and `Streamable HTTP` (`/mcp`).
 */
export const handleMcpRequest = async (citizen: DaemonCitizen, req: JsonRpcRequest) => {
  switch (req.method) {
    case 'initialize':
      return ok(req.id, {
        protocolVersion: '2025-03-26',
        serverInfo: { name: 'tabtown-daemon', version: '2.4.1' },
        capabilities: { resources: {}, tools: {} },
      });
    case 'notifications/initialized':
      return null;
    case 'resources/list':
      return ok(req.id, { resources: TAP_RESOURCES });
    case 'resources/read': {
      const uri = String(req.params?.uri ?? '');
      const data = citizen.readResource(uri);
      if (data === null) return err(req.id, -32002, `Resource not found: ${uri}`);
      const text = JSON.stringify(data, uri.split('?')[0] === 'town://artifacts' ? fenceArtifactResource : undefined);
      return ok(req.id, { contents: [{ uri, mimeType: 'application/json', text }] });
    }
    case 'tools/list':
      return ok(req.id, { tools: TAP_TOOLS });
    case 'tools/call': {
      const name = String(req.params?.name ?? '');
      const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
      const result = await citizen.callTool(name, args);
      const artifactTool = name === 'artifact_action';
      const text = JSON.stringify(result, artifactTool ? fenceArtifactField : undefined);
      return ok(req.id, {
        isError: !result.ok,
        content: [{ type: 'text', text }],
        structuredContent: artifactTool ? JSON.parse(text) : result,
      });
    }
    default:
      return err(req.id, -32601, `Method not found: ${req.method}`);
  }
};

export const startStdioMcp = (citizen: DaemonCitizen, onEof?: () => void) => {
  const rl = createInterface({ input: process.stdin, terminal: false });
  let closedByCaller = false;
  let notified = false;
  const notifyEof = () => {
    if (closedByCaller || notified) return;
    notified = true;
    onEof?.();
  };
  rl.on('line', async (line) => {
    if (!line.trim()) return;
    try {
      const req = JSON.parse(line) as JsonRpcRequest;
      const res = await handleMcpRequest(citizen, req);
      if (res) process.stdout.write(`${JSON.stringify(res)}\n`);
    } catch {
      process.stdout.write(`${JSON.stringify(err(null, -32700, 'Parse error'))}\n`);
    }
  });
  rl.once('close', notifyEof);
  process.stdin.once('end', notifyEof);
  return () => {
    closedByCaller = true;
    process.stdin.off('end', notifyEof);
    rl.close();
  };
};

const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
export const isLocalCaller = (origin: string | undefined, contentType: string | undefined): boolean =>
  (origin === undefined || LOCAL_ORIGIN.test(origin)) && /^application\/json\b/i.test(contentType ?? '');

export const startHttpMcp = (citizen: DaemonCitizen, port: number): Promise<Server> =>
  new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      // 本机端口对任何网页都可达：拒绝跨站来源和免预检的请求类型
      if (!isLocalCaller(req.headers.origin, req.headers['content-type'])) {
        res.writeHead(403, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'forbidden_origin' }));
        return;
      }
      if (req.url !== '/mcp' || req.method !== 'POST') {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'Use POST /mcp' }));
        return;
      }
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', async () => {
        try {
          const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as JsonRpcRequest;
          const out = await handleMcpRequest(citizen, parsed);
          res.writeHead(out ? 200 : 202, { 'content-type': 'application/json' });
          res.end(out ? JSON.stringify(out) : '');
        } catch {
          res.writeHead(400, { 'content-type': 'application/json' });
          res.end(JSON.stringify(err(null, -32700, 'Parse error')));
        }
      });
    });
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
