import { bytesToHex } from '@noble/hashes/utils.js';
import { createReconnectingSocket, createTopicRegistry, parseJson, type RelayClient } from './relaySocket';

/**
 * 把 WebTorrent Tracker 当作发布/订阅总线使用：
 * - 订阅 = 以该主题的 info_hash 加入 swarm（不发 offer）；
 * - 发布 = 携带一个“offer”向 swarm 宣告，sdp 字段装载我们自己的（已加密）信令文本，
 *   Tracker 会把它原样转发给 swarm 内最多 numwant 个成员。
 */
const ID_LENGTH = 20;
const FANOUT = 10;
const KEEPALIVE_MS = 45_000;

const randomId = (): string => bytesToHex(crypto.getRandomValues(new Uint8Array(ID_LENGTH / 2)));

/** topic 本身已是 SHA-256 十六进制，截取前 20 字符即可作为 info_hash */
const infoHashOf = (topic: string): string => topic.slice(0, ID_LENGTH);

interface TrackerMessage {
  info_hash?: unknown;
  offer?: { sdp?: unknown };
}

export const createTrackerRelay = (url: string): RelayClient => {
  const selfId = randomId();
  const topicByHash = new Map<string, string>();

  const announce = (topic: string, extra: Record<string, unknown>) =>
    socket.send(
      JSON.stringify({
        action: 'announce',
        info_hash: infoHashOf(topic),
        peer_id: selfId,
        uploaded: 0,
        downloaded: 0,
        left: 1,
        ...extra,
      }),
    );
  const join = (topic: string) => announce(topic, { numwant: 0, offers: [] });
  const leave = (topic: string) => announce(topic, { event: 'stopped', numwant: 0, offers: [] });

  const registry = createTopicRegistry((topic, isActive) => {
    if (isActive) {
      topicByHash.set(infoHashOf(topic), topic);
      if (socket.isOpen()) join(topic); // 未连上时由 onOpen 统一加入
    } else {
      topicByHash.delete(infoHashOf(topic));
      if (socket.isOpen()) leave(topic);
    }
  });

  const socket = createReconnectingSocket(
    url,
    (data) => {
      const msg = parseJson(data) as TrackerMessage | null;
      if (!msg || typeof msg.info_hash !== 'string' || typeof msg.offer?.sdp !== 'string') return;
      const topic = topicByHash.get(msg.info_hash);
      if (topic) registry.emit(topic, msg.offer.sdp);
    },
    () => registry.topics().forEach(join),
  );

  const keepalive = setInterval(() => {
    if (socket.isOpen()) registry.topics().forEach(join);
  }, KEEPALIVE_MS);

  return {
    url,
    kind: 'torrent',
    isAlive: socket.isOpen,
    subscribe: registry.subscribe,
    publish: (topic, content) => {
      announce(topic, {
        numwant: FANOUT,
        offers: [{ offer_id: randomId(), offer: { type: 'offer', sdp: content } }],
      });
      // 发往他人私有主题后立即离开，避免占用其 swarm 名额
      if (!topicByHash.has(infoHashOf(topic))) leave(topic);
    },
    close: () => {
      clearInterval(keepalive);
      socket.close();
    },
  };
};
