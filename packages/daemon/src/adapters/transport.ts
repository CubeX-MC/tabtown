import {
  chunkTopic,
  DEFAULT_APP_ID,
  DEFAULT_ROOM_ID,
  normalizeRoomId,
  signalScopeFor,
  type ChunkKey,
  type PeerId,
  type SignedEnvelope,
  type TransportAdapter,
  type WebSocketConstructor,
  type WebSocketLike,
} from 'tabtown-core';
import { resolveNodeWebSocket } from './wsFallback.js';

type MsgHandler = (envelope: SignedEnvelope<unknown>, fromPeerId: PeerId) => void;
// sync_frame carries a 64 KiB raw chunk (~87 KiB Base64) plus envelope metadata;
// keep the relay ceiling comfortably above that while still bounding floods.
const MAX_RELAY_FRAME_BYTES = 128 * 1024;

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
 * WebSocket relay signaling adapter using Node 22+/24 built-in WebSocket client
 * (with automatic `ws` fallback on Node 20). Uses canonical room-scoped chunk topics.
 */
export const createWsRelayAdapter = (
  peerId: PeerId,
  relayUrls: readonly string[],
  options: { appId?: string; roomId?: string; WebSocket?: WebSocketConstructor } = {},
): TransportAdapter => {
  const scope = signalScopeFor(options.appId ?? DEFAULT_APP_ID, normalizeRoomId(options.roomId ?? DEFAULT_ROOM_ID));
  const handlers = new Set<MsgHandler>();
  const sockets: WebSocketLike[] = [];
  const seenPeers = new Set<PeerId>();
  let topic = chunkTopic('0_0', scope);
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
              const raw = String(ev.data);
              if (raw.length > MAX_RELAY_FRAME_BYTES) return;
              const parsed = JSON.parse(raw) as { channel?: string; to?: PeerId; envelope?: SignedEnvelope<unknown> };
              if (parsed.channel && parsed.channel !== topic) return;
              if (parsed.to && parsed.to !== peerId) return;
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
      topic = chunkTopic(current, scope);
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
