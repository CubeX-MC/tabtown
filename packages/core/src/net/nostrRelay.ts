import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { schnorr } from '@noble/secp256k1';
import { createReconnectingSocket, createTopicRegistry, parseJson, type RelayClient } from './relaySocket.js';
import type { TransportPlatformAdapter } from './types.js';

// NIP-01 ephemeral event (20000–29999): relays forward without persisting.
export const NOSTR_SIGNAL_EVENT_KIND = 25_127;
const SUBSCRIBE_DEBOUNCE_MS = 40;
const RATE_LIMIT_COOLDOWN_MS = 30_000;
const CLOCK_SKEW_S = 60;
const MAX_SEEN_EVENTS = 1_024;

interface NostrEvent {
  id: string;
  kind: number;
  content: string;
  tags: string[][];
}

const isEvent = (value: unknown): value is NostrEvent => {
  const event = value as Partial<NostrEvent> | null;
  return typeof event?.id === 'string' && typeof event.content === 'string' && Array.isArray(event.tags);
};

// Ephemeral per-process keypair unlinked to the citizen identity to avoid cross-session correlation.
const signer = schnorr.keygen();
const pubkey = bytesToHex(signer.publicKey);

const buildEvent = async (topic: string, content: string): Promise<string> => {
  const base = { pubkey, created_at: Math.floor(Date.now() / 1000), kind: NOSTR_SIGNAL_EVENT_KIND, tags: [['x', topic]], content };
  const id = sha256(
    utf8ToBytes(JSON.stringify([0, base.pubkey, base.created_at, base.kind, base.tags, base.content])),
  );
  const sig = await schnorr.signAsync(id, signer.secretKey);
  return JSON.stringify(['EVENT', { ...base, id: bytesToHex(id), sig: bytesToHex(sig) }]);
};

/** Deduplicates replayed ephemeral events across chunk resubscriptions. */
const createReplayFilter = () => {
  const seen = new Set<string>();
  return (id: string): boolean => {
    if (seen.has(id)) return false;
    seen.add(id);
    if (seen.size > MAX_SEEN_EVENTS) seen.delete(seen.values().next().value!);
    return true;
  };
};

export const createNostrRelay = (url: string, platform?: TransportPlatformAdapter): RelayClient => {
  const subId = bytesToHex(crypto.getRandomValues(new Uint8Array(8)));
  let flushTimer: ReturnType<typeof setTimeout> | undefined;
  let cooldownTimer: ReturnType<typeof setTimeout> | undefined;
  let cooldownUntil = 0;
  let isRejected = false;
  let closed = false;
  const isFresh = createReplayFilter();

  const flushSubscriptions = () => {
    flushTimer = undefined;
    const topics = registry.topics();
    if (!socket.isOpen()) return;
    const since = Math.floor(Date.now() / 1000) - CLOCK_SKEW_S;
    socket.send(
      JSON.stringify(
        topics.length ? ['REQ', subId, { kinds: [NOSTR_SIGNAL_EVENT_KIND], '#x': topics, since }] : ['CLOSE', subId],
      ),
    );
  };
  const scheduleFlush = () => {
    if (closed) return;
    flushTimer ??= setTimeout(flushSubscriptions, SUBSCRIBE_DEBOUNCE_MS);
  };
  const registry = createTopicRegistry(scheduleFlush);

  const handleRejection = (reason: string) => {
    if (/^(blocked|restricted|auth-required|pow):/.test(reason)) {
      isRejected = true;
      socket.close();
      return;
    }
    if (reason.startsWith('rate-limited:')) cooldownUntil = Date.now() + RATE_LIMIT_COOLDOWN_MS;
  };

  const socket = createReconnectingSocket(
    url,
    (data) => {
      const msg = parseJson(data);
      if (!Array.isArray(msg)) return;
      const [type, , body, detail] = msg as unknown[];
      if (type === 'EVENT' && isEvent(body)) {
        const topic = body.tags.find((t) => Array.isArray(t) && t[0] === 'x')?.[1];
        if (topic && isFresh(body.id)) registry.emit(topic, body.content);
      } else if (type === 'OK' && body === false) {
        handleRejection(String(detail ?? ''));
      } else if (type === 'CLOSED') {
        handleRejection(String(body ?? ''));
        if (!isRejected && !closed) {
          clearTimeout(cooldownTimer);
          cooldownTimer = setTimeout(scheduleFlush, RATE_LIMIT_COOLDOWN_MS);
        }
      }
    },
    flushSubscriptions,
    { platform },
  );

  return {
    url,
    kind: 'nostr',
    isAlive: () => socket.isOpen() && !isRejected && Date.now() >= cooldownUntil,
    subscribe: registry.subscribe,
    publish: (topic, content) => {
      if (closed || isRejected || Date.now() < cooldownUntil) return;
      buildEvent(topic, content).then(socket.send, (err) => console.warn(`[nostr] 签名失败 ${url}`, err));
    },
    close: () => {
      closed = true;
      clearTimeout(flushTimer);
      clearTimeout(cooldownTimer);
      socket.close();
    },
  };
};
