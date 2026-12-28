import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { schnorr } from '@noble/secp256k1';
import { createReconnectingSocket, createTopicRegistry, parseJson, type RelayClient } from './relaySocket';

// NIP-01 临时事件（20000–29999）：中继只转发、不落盘。
const EVENT_KIND = 25_127;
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

// 每次页面加载使用一次性的中继签名密钥，与小镇身份无关联，避免跨站追踪。
const signer = schnorr.keygen();
const pubkey = bytesToHex(signer.publicKey);

const buildEvent = async (topic: string, content: string): Promise<string> => {
  const base = { pubkey, created_at: Math.floor(Date.now() / 1000), kind: EVENT_KIND, tags: [['x', topic]], content };
  const id = sha256(
    utf8ToBytes(JSON.stringify([0, base.pubkey, base.created_at, base.kind, base.tags, base.content])),
  );
  const sig = await schnorr.signAsync(id, signer.secretKey);
  return JSON.stringify(['EVENT', { ...base, id: bytesToHex(id), sig: bytesToHex(sig) }]);
};

/**
 * 每次跨区都会重新订阅，部分中继会借机把最近一分钟的事件重放一遍。
 * 若应答了重放的旧 offer，握手会卡住十几秒，因此同一事件只投递一次。
 */
const createReplayFilter = () => {
  const seen = new Set<string>();
  return (id: string): boolean => {
    if (seen.has(id)) return false;
    seen.add(id);
    if (seen.size > MAX_SEEN_EVENTS) seen.delete(seen.values().next().value!);
    return true;
  };
};

export const createNostrRelay = (url: string): RelayClient => {
  const subId = bytesToHex(crypto.getRandomValues(new Uint8Array(8)));
  let flushTimer: ReturnType<typeof setTimeout> | undefined;
  let cooldownUntil = 0;
  let isRejected = false;
  const isFresh = createReplayFilter();

  const flushSubscriptions = () => {
    flushTimer = undefined;
    const topics = registry.topics();
    if (!socket.isOpen()) return; // 连上后 onOpen 会重新订阅
    const since = Math.floor(Date.now() / 1000) - CLOCK_SKEW_S;
    socket.send(
      JSON.stringify(
        topics.length ? ['REQ', subId, { kinds: [EVENT_KIND], '#x': topics, since }] : ['CLOSE', subId],
      ),
    );
  };
  const scheduleFlush = () => {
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
        if (!isRejected) setTimeout(scheduleFlush, RATE_LIMIT_COOLDOWN_MS);
      }
    },
    flushSubscriptions,
  );

  return {
    url,
    kind: 'nostr',
    isAlive: () => socket.isOpen() && !isRejected && Date.now() >= cooldownUntil,
    subscribe: registry.subscribe,
    publish: (topic, content) => {
      if (isRejected || Date.now() < cooldownUntil) return;
      buildEvent(topic, content).then(socket.send, (err) => console.warn(`[nostr] 签名失败 ${url}`, err));
    },
    close: () => {
      clearTimeout(flushTimer);
      socket.close();
    },
  };
};
