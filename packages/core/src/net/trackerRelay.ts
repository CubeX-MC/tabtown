import { bytesToHex } from '@noble/hashes/utils.js';
import { createReconnectingSocket, createTopicRegistry, parseJson, type RelayClient } from './relaySocket.js';
import type { TransportPlatformAdapter } from './types.js';

/**
 * Uses WebTorrent Tracker as a pub/sub signaling bus:
 * - subscribe = announce with info_hash (numwant: 0, no offers)
 * - publish   = announce carrying our encrypted signaling string inside offer.sdp
 */
const ID_LENGTH = 20;
const FANOUT = 10;
const KEEPALIVE_MS = 45_000;

const randomId = (): string => bytesToHex(crypto.getRandomValues(new Uint8Array(ID_LENGTH / 2)));
const infoHashOf = (topic: string): string => topic.slice(0, ID_LENGTH);

interface TrackerMessage {
  info_hash?: unknown;
  offer?: { sdp?: unknown };
}

export const createTrackerRelay = (url: string, platform?: TransportPlatformAdapter): RelayClient => {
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
      if (socket.isOpen()) join(topic);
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
    { platform },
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
      if (!topicByHash.has(infoHashOf(topic))) leave(topic);
    },
    close: () => {
      clearInterval(keepalive);
      socket.close();
    },
  };
};
