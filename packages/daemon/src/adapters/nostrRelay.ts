import { randomBytes } from 'node:crypto';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { schnorr } from '@noble/secp256k1';
import {
  chunkTopic,
  DEFAULT_APP_ID,
  DEFAULT_ROOM_ID,
  normalizeRoomId,
  signalScopeFor,
  topicHash,
  type ChunkKey,
  type PeerId,
  type SignedEnvelope,
  type TransportAdapter,
  type WebSocketConstructor,
  type WebSocketLike,
} from 'tabtown-core';
import { resolveNodeWebSocket } from './wsFallback.js';

/**
 * Legacy NIP-01 Nostr relay adapter (used only with `--transport relay --nostr`).
 * Reuses canonical `tabtown-core` room-scoped chunk topics, frame bounds, and reconnect backoff.
 */
export const NOSTR_EVENT_KIND = 25_127;
export { DEFAULT_APP_ID };
const MAX_SEEN_EVENTS = 1_024;
const CLOCK_SKEW_S = 60;
const MAX_FRAME_BYTES = 64_000;
const MIN_RETRY_MS = 1_000;
const MAX_RETRY_MS = 60_000;

export const nostrTopicHash = (name: string, appId = DEFAULT_APP_ID, roomId = DEFAULT_ROOM_ID): string =>
  topicHash(name, signalScopeFor(appId, normalizeRoomId(roomId)));

export const nostrChunkTopic = (chunk: ChunkKey, appId = DEFAULT_APP_ID, roomId = DEFAULT_ROOM_ID): string =>
  chunkTopic(chunk, signalScopeFor(appId, normalizeRoomId(roomId)));

export interface NostrEventFrame {
  id: string;
  pubkey: string;
  created_at: number;
  kind: number;
  tags: string[][];
  content: string;
  sig: string;
}

export const buildSignedNostrEvent = async (
  secretKey: Uint8Array,
  pubkeyHex: string,
  topic: string,
  content: string,
  createdAt = Math.floor(Date.now() / 1000),
): Promise<NostrEventFrame> => {
  const tags = [['x', topic]];
  const idBytes = sha256(utf8ToBytes(JSON.stringify([0, pubkeyHex, createdAt, NOSTR_EVENT_KIND, tags, content])));
  const sig = await schnorr.signAsync(idBytes, secretKey);
  return {
    id: bytesToHex(idBytes),
    pubkey: pubkeyHex,
    created_at: createdAt,
    kind: NOSTR_EVENT_KIND,
    tags,
    content,
    sig: bytesToHex(sig),
  };
};

type MsgHandler = (envelope: SignedEnvelope<unknown>, fromPeerId: PeerId) => void;

export const createNostrTransportAdapter = (
  peerId: PeerId,
  relayUrls: readonly string[],
  options: { appId?: string; roomId?: string; WebSocket?: WebSocketConstructor } = {},
): TransportAdapter => {
  const appId = options.appId ?? DEFAULT_APP_ID;
  const roomId = normalizeRoomId(options.roomId ?? DEFAULT_ROOM_ID);
  const nostrKeys = schnorr.keygen();
  const nostrPubkey = bytesToHex(nostrKeys.publicKey);
  const subId = bytesToHex(randomBytes(8));
  const handlers = new Set<MsgHandler>();
  const sockets = new Map<string, WebSocketLike>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const backoff = new Map<string, number>();
  const seenEvents = new Set<string>();
  const seenPeers = new Set<PeerId>();
  let interestTopics: string[] = [nostrChunkTopic('0_0', appId, roomId)];
  let activeTopic = interestTopics[0]!;
  let openState = 1;
  let closed = false;
  let wsCtorRef: WebSocketConstructor | undefined;

  const rememberEvent = (id: string): boolean => {
    if (seenEvents.has(id)) return false;
    seenEvents.add(id);
    if (seenEvents.size > MAX_SEEN_EVENTS) {
      const oldest = seenEvents.values().next().value;
      if (oldest) seenEvents.delete(oldest);
    }
    return true;
  };

  const subscribeSocket = (ws: WebSocketLike) => {
    if (ws.readyState !== openState) return;
    const since = Math.floor(Date.now() / 1000) - CLOCK_SKEW_S;
    ws.send(JSON.stringify(['REQ', subId, { kinds: [NOSTR_EVENT_KIND], '#x': interestTopics, since }]));
  };

  const subscribeAll = () => {
    for (const ws of sockets.values()) subscribeSocket(ws);
  };

  const scheduleReconnect = (url: string) => {
    if (closed || timers.has(url)) return;
    const delay = backoff.get(url) ?? MIN_RETRY_MS;
    backoff.set(url, Math.min(MAX_RETRY_MS, delay * 2));
    const timer = setTimeout(() => {
      timers.delete(url);
      if (!closed) connectUrl(url);
    }, delay);
    timer.unref?.();
    timers.set(url, timer);
  };

  const connectUrl = (url: string) => {
    if (!wsCtorRef || closed) return;
    try {
      const ws = new wsCtorRef(url);
      sockets.set(url, ws);
      ws.onopen = () => {
        backoff.set(url, MIN_RETRY_MS);
        subscribeSocket(ws);
      };
      ws.onmessage = (event) => {
        try {
          const raw = String(event.data);
          if (raw.length > MAX_FRAME_BYTES) return;
          const msg = JSON.parse(raw) as unknown[];
          if (!Array.isArray(msg) || msg[0] !== 'EVENT') return;
          const body = msg[2] as Partial<NostrEventFrame> | null;
          if (!body || typeof body.id !== 'string' || typeof body.content !== 'string') return;
          if (body.content.length > MAX_FRAME_BYTES) return;
          if (!rememberEvent(body.id)) return;
          const inner = JSON.parse(body.content) as { envelope?: SignedEnvelope<unknown>; to?: PeerId };
          const env = inner?.envelope;
          if (!env || typeof env.senderPeerId !== 'string' || env.senderPeerId === peerId) return;
          if (inner.to && inner.to !== peerId) return;
          seenPeers.add(env.senderPeerId);
          for (const h of handlers) h(env, env.senderPeerId);
        } catch { /* ignore non-TAP frames */ }
      };
      ws.onerror = () => { /* suppress unhandled relay errors */ };
      ws.onclose = () => {
        sockets.delete(url);
        scheduleReconnect(url);
      };
    } catch {
      scheduleReconnect(url);
    }
  };

  const publish = (topic: string, content: string) => {
    if (content.length > MAX_FRAME_BYTES) return;
    void buildSignedNostrEvent(nostrKeys.secretKey, nostrPubkey, topic, content).then((ev) => {
      const frame = JSON.stringify(['EVENT', ev]);
      for (const ws of sockets.values()) {
        if (ws.readyState === openState) ws.send(frame);
      }
    });
  };

  return {
    kind: 'nostr-nip01',
    start: async () => {
      closed = false;
      const { ctor: WsCtor } = await resolveNodeWebSocket(options.WebSocket);
      wsCtorRef = WsCtor;
      openState = WsCtor.OPEN ?? 1;
      for (const url of relayUrls) connectUrl(url);
    },
    stop: async () => {
      closed = true;
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
      for (const ws of sockets.values()) {
        try { ws.close(); } catch { /* ignore */ }
      }
      sockets.clear();
    },
    setChunks: (current, interest) => {
      activeTopic = nostrChunkTopic(current, appId, roomId);
      interestTopics = [...new Set([activeTopic, ...interest.map((c) => nostrChunkTopic(c, appId, roomId))])];
      subscribeAll();
    },
    send: (toPeerId, envelope) => publish(activeTopic, JSON.stringify({ to: toPeerId, envelope })),
    broadcast: (envelope) => publish(activeTopic, JSON.stringify({ envelope })),
    onMessage: (handler) => {
      handlers.add(handler);
      return () => void handlers.delete(handler);
    },
    peers: () => [...seenPeers],
  };
};
