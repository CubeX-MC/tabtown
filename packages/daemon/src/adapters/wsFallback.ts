import type { WebSocketConstructor } from 'tabtown-core';

export interface ResolvedWebSocket {
  ctor: WebSocketConstructor;
  source: 'native' | 'ws';
}

let cachedWs: WebSocketConstructor | null = null;

/**
 * Resolves a standard WebSocket constructor in Node.js:
 * prefers built-in `globalThis.WebSocket` (Node 22.4+ / 24), and transparently
 * falls back to the bundled `ws` package on Node 20.x so relays never spam
 * `[relay] WebSocket constructor unavailable`.
 */
export const resolveNodeWebSocket = async (
  override?: WebSocketConstructor,
): Promise<ResolvedWebSocket> => {
  if (override) {
    return { ctor: override, source: override === (globalThis as { WebSocket?: WebSocketConstructor }).WebSocket ? 'native' : 'ws' };
  }
  const native = (globalThis as { WebSocket?: WebSocketConstructor }).WebSocket;
  if (typeof native === 'function') {
    return { ctor: native, source: 'native' };
  }
  if (cachedWs) {
    return { ctor: cachedWs, source: 'ws' };
  }
  const mod = await import('ws');
  const WsCtor = (mod.WebSocket ?? mod.default) as unknown as WebSocketConstructor;
  if (typeof WsCtor !== 'function') {
    throw new Error('Failed to resolve a WebSocket constructor (neither globalThis.WebSocket nor ws is available).');
  }
  cachedWs = WsCtor;
  return { ctor: WsCtor, source: 'ws' };
};
