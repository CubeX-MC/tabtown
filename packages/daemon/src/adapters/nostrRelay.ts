import { randomBytes } from 'node:crypto';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { schnorr } from '@noble/secp256k1';
import type { ChunkKey, PeerId, SignedEnvelope, TransportAdapter, WebSocketConstructor, WebSocketLike } from 'tabtown-core';
import { resolveNodeWebSocket } from './wsFallback.js';

/**
 * NIP-01 Nostr ephemeral relay adapter matching `src/net/nostrRelay.ts` & `src/net/signaling.ts`
 * byte-for-byte (`EVENT_KIND = 25127`, `#x` tag = `sha256("${appId}|town-v1-chunk-${cx}-${cz}")`).
 * Uses Node 22+/24 built-in WebSocket — zero native C++ addons required.
 */
export const NOSTR_EVENT_KIND = 25_127;
export const DEFAULT_APP_ID = 'symbiotic-town-v2';
const MAX_SEEN_EVENTS = 1_024;
const CLOCK_SKEW_S = 60;

export const nostrTopicHash = (name: string, appId = DEFAULT_APP_ID): string =>
  bytesToHex(sha256(utf8ToBytes(`${appId}|${name}`)));

export const nostrChunkTopic = (chunk: ChunkKey, appId = DEFAULT_APP_ID): string => {
  const [cx, cz] = chunk.split('_');
  return nostrTopicHash(`town-v1-chunk-${cx}-${cz}`, appId);
};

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
  options: { appId?: string; WebSocket?: WebSocketConstructor } = {},
): TransportAdapter => {
  const appId = options.appId ?? DEFAULT_APP_ID;
  const nostrKeys = schnorr.keygen();
  const nostrPubkey = bytesToHex(nostrKeys.publicKey);
  const subId = bytesToHex(randomBytes(8));
  const handlers = new Set<MsgHandler>();
  const sockets: WebSocketLike[] = [];
  const seenEvents = new Set<string>();
  const seenPeers = new Set<PeerId>();
  let interestTopics: string[] = [nostrChunkTopic('0_0', appId)];
  let activeTopic = interestTopics[0]!;
  let openState = 1;

  const rememberEvent = (id: string): boolean => {
    if (seenEvents.has(id)) return false;
    seenEvents.add(id);
    if (seenEvents.size > MAX_SEEN_EVENTS) {
      const oldest = seenEvents.values().next().value;
      if (oldest) seenEvents.delete(oldest);
    }
    return true;
  };

  const subscribeAll = () => {
    const since = Math.floor(Date.now() / 1000) - CLOCK_SKEW_S;
    const req = JSON.stringify(['REQ', subId, { kinds: [NOSTR_EVENT_KIND], '#x': interestTopics, since }]);
    for (const ws of sockets) {
      if (ws.readyState === openState) ws.send(req);
    }
  };

  const publish = (topic: string, content: string) => {
    void buildSignedNostrEvent(nostrKeys.secretKey, nostrPubkey, topic, content).then((ev) => {
      const frame = JSON.stringify(['EVENT', ev]);
      for (const ws of sockets) {
        if (ws.readyState === openState) ws.send(frame);
      }
    });
  };

  return {
    kind: 'nostr-nip01',
    start: async () => {
      const { ctor: WsCtor } = await resolveNodeWebSocket(options.WebSocket);
      openState = WsCtor.OPEN ?? 1;
      for (const url of relayUrls) {
        try {
          const ws = new WsCtor(url);
          ws.onopen = () => subscribeAll();
          ws.onmessage = (event) => {
            try {
              const msg = JSON.parse(String(event.data)) as unknown[];
              if (!Array.isArray(msg) || msg[0] !== 'EVENT') return;
              const body = msg[2] as Partial<NostrEventFrame> | null;
              if (!body || typeof body.id !== 'string' || typeof body.content !== 'string') return;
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
    setChunks: (current, interest) => {
      activeTopic = nostrChunkTopic(current, appId);
      interestTopics = [...new Set(interest.map((c) => nostrChunkTopic(c, appId)))];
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
