import type { ChunkKey, PeerId, SignedEnvelope, TransportAdapter, WebSocketConstructor, WebSocketLike } from 'tabtown-core';
import { resolveNodeWebSocket } from './wsFallback.js';

type MsgHandler = (envelope: SignedEnvelope<unknown>, fromPeerId: PeerId) => void;

/**
 * In-process decentralized loopback bus for zero-dependency multi-daemon swarms,
 * local MCP experimentation, and deterministic integration testing.
 */
export interface LoopbackBus {
  connect: (peerId: PeerId) => TransportAdapter;
}

export const createLoopbackBus = (): LoopbackBus => {
  const endpoints = new Map<PeerId, { chunks: Set<ChunkKey>; handlers: Set<MsgHandler> }>();

  return {
    connect: (peerId: PeerId): TransportAdapter => {
      const entry = { chunks: new Set<ChunkKey>(['0_0']), handlers: new Set<MsgHandler>() };
      return {
        kind: 'loopback',
        start: async () => void endpoints.set(peerId, entry),
        stop: async () => void endpoints.delete(peerId),
        setChunks: (_current, interest) => {
          entry.chunks = new Set(interest);
        },
        send: (toPeerId, envelope) => {
          const target = endpoints.get(toPeerId);
          if (!target) return;
          for (const h of target.handlers) h(envelope, peerId);
        },
        broadcast: (envelope) => {
          for (const [id, target] of endpoints) {
            if (id === peerId) continue;
            for (const h of target.handlers) h(envelope, peerId);
          }
        },
        onMessage: (handler) => {
          entry.handlers.add(handler);
          return () => void entry.handlers.delete(handler);
        },
        peers: () => [...endpoints.keys()].filter((id) => id !== peerId),
      };
    },
  };
};

/**
 * Optional real WebRTC adapter powered by `node-datachannel` (loaded dynamically so
 * environments installing with `--ignore-scripts` remain completely green).
 */
export const tryLoadNodeWebRtc = async (): Promise<{ available: boolean; reason?: string }> => {
  try {
    await import('node-datachannel');
    return { available: true };
  } catch {
    return {
      available: false,
      reason: 'node-datachannel is not installed (run npm install inside packages/daemon without --ignore-scripts for native WebRTC).',
    };
  }
};

/**
 * WebSocket relay signaling adapter using Node 22+/24 built-in WebSocket client.
 * Publishes signed envelopes wrapped in NIP-01/TabTown JSON frames so headless daemons
 * can interoperate with public or self-hosted relays without native C++ addons.
 */
export const createWsRelayAdapter = (
  peerId: PeerId,
  relayUrls: readonly string[],
  options: { WebSocket?: WebSocketConstructor } = {},
): TransportAdapter => {
  const handlers = new Set<MsgHandler>();
  const sockets: WebSocketLike[] = [];
  const seenPeers = new Set<PeerId>();
  let topic = 'town-v2-0_0';
  let openState = 1;

  const emitRaw = (msg: string) => {
    for (const ws of sockets) {
      if (ws.readyState === openState) ws.send(msg);
    }
  };

  return {
    kind: 'ws-relay',
    start: async () => {
      const { ctor: WsCtor } = await resolveNodeWebSocket(options.WebSocket);
      openState = WsCtor.OPEN ?? 1;
      for (const url of relayUrls) {
        try {
          const ws = new WsCtor(url);
          ws.onmessage = (ev) => {
            try {
              const parsed = JSON.parse(String(ev.data)) as { channel?: string; envelope?: SignedEnvelope<unknown> };
              if (!parsed.envelope || typeof parsed.envelope.senderPeerId !== 'string') return;
              if (parsed.envelope.senderPeerId === peerId) return;
              seenPeers.add(parsed.envelope.senderPeerId);
              for (const h of handlers) h(parsed.envelope, parsed.envelope.senderPeerId);
            } catch { /* ignore non-TAP frames */ }
          };
          ws.onerror = () => { /* suppress unhandled relay errors */ };
          sockets.push(ws);
        } catch { /* ignore unreachable relay */ }
      }
    },
    stop: async () => {
      for (const ws of sockets) {
        try { ws.close(); } catch { /* ignore */ }
      }
      sockets.length = 0;
    },
    setChunks: (current) => {
      topic = `town-v2-${current}`;
    },
    send: (toPeerId, envelope) => emitRaw(JSON.stringify({ channel: topic, to: toPeerId, envelope })),
    broadcast: (envelope) => emitRaw(JSON.stringify({ channel: topic, envelope })),
    onMessage: (handler) => {
      handlers.add(handler);
      return () => void handlers.delete(handler);
    },
    peers: () => [...seenPeers],
  };
};
