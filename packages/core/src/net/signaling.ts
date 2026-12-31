import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { createTopicStrategy } from '@trystero-p2p/core';
import type { ChunkKey } from '../adapters/index.js';
import { DEFAULT_APP_ID } from '../protocol/world.js';
import { DEFAULT_ROOM_ID, normalizeRoomId } from './relays.js';
import { parseJson, type RelayClient } from './relaySocket.js';

/**
 * Multiplexed Trystero topic strategy shared identically by browsers and tabtown-daemon.
 * Keeps a single WebRTC peer connection between any two nodes while multiplexing chunk channels
 * and signaling relay classes (Nostr + WebTorrent + MQTT) inside the signaling layer.
 */
const STEADY_ANNOUNCE_MS = 25_000;
const OFFLINE_RETRY_MS = 1_000;
const MAX_SIGNAL_BYTES = 32_000;

export const signalScopeFor = (appId: string, roomId: string): string => {
  const norm = normalizeRoomId(roomId);
  return norm === DEFAULT_ROOM_ID ? appId : `${appId}|room:${norm}`;
};

export const topicHash = (name: string, scope = DEFAULT_APP_ID): string =>
  bytesToHex(sha256(utf8ToBytes(`${scope}|${name}`)));

export const chunkTopic = (key: ChunkKey, scope = DEFAULT_APP_ID): string => {
  const [cx, cz] = key.split('_');
  return topicHash(`town-v1-chunk-${cx}-${cz}`, scope);
};

export const globalPulseTopic = (scope = DEFAULT_APP_ID): string =>
  topicHash('town-v1-global-pulse', scope);

export interface SignalingHubOptions {
  appId?: string;
  roomId?: string;
}

export interface SignalingHub {
  joinRoom: ReturnType<typeof createTopicStrategy>;
  setInterest: (current: ChunkKey, window: readonly ChunkKey[]) => void;
  /** Private topic derived only by the user's own devices; null disables it. */
  setPrivateTopic: (topic: () => string | null) => void;
  publishPulse: (content: string) => void;
  onPulse: (handler: (content: string) => void) => () => void;
  close: () => void;
}

interface RootBinding {
  relay: RelayClient;
  deliver: (content: string) => void;
  subs: Map<string, () => void>;
}

export const createSignalingHub = (
  pool: readonly RelayClient[],
  onPeerSeen: (tid: string) => void,
  options: SignalingHubOptions = {},
): SignalingHub => {
  const scope = signalScopeFor(options.appId ?? DEFAULT_APP_ID, options.roomId ?? DEFAULT_ROOM_ID);
  const pulseTopic = globalPulseTopic(scope);
  let current: ChunkKey = '0_0';
  let windowChunks: readonly ChunkKey[] = [];
  let selfTid = '';
  let privateTopic: () => string | null = () => null;
  const bindings = new Set<RootBinding>();

  const withPrivate = (topics: string[]): string[] => {
    const own = privateTopic();
    return own ? [...topics, own] : topics;
  };
  const announceTopics = () => withPrivate([chunkTopic(current, scope)]);

  const syncBinding = (binding: RootBinding) => {
    const wanted = new Set(withPrivate(windowChunks.map((k) => chunkTopic(k, scope))));
    for (const [topic, unsubscribe] of binding.subs) {
      if (wanted.has(topic)) continue;
      unsubscribe();
      binding.subs.delete(topic);
    }
    for (const topic of wanted) {
      if (!binding.subs.has(topic)) binding.subs.set(topic, binding.relay.subscribe(topic, binding.deliver));
    }
  };
  const announceNow = (topics: readonly string[]) => {
    if (!selfTid) return;
    const announcement = JSON.stringify({ peerId: selfTid });
    pool.filter((r) => r.isAlive()).forEach((r) => topics.forEach((t) => r.publish(t, announcement)));
  };

  const noteSender = (msg: unknown) => {
    const tid = (msg as { peerId?: unknown } | null)?.peerId;
    if (typeof tid === 'string' && tid !== selfTid) onPeerSeen(tid);
  };

  const joinRoom = createTopicStrategy<RelayClient>({
    steadyAnnounceIntervalMs: STEADY_ANNOUNCE_MS,
    init: () => [...pool],
    subscribeTopic: (relay, topic, onMessage, context) => {
      selfTid = context.peerId;
      const deliver = (content: string) => {
        if (content.length > MAX_SIGNAL_BYTES) return;
        noteSender(parseJson(content));
        void onMessage(topic, content);
      };
      if (context.kind === 'self') return relay.subscribe(topic, deliver);
      const binding: RootBinding = { relay, deliver, subs: new Map() };
      bindings.add(binding);
      syncBinding(binding);
      return () => {
        bindings.delete(binding);
        binding.subs.forEach((unsubscribe) => unsubscribe());
      };
    },
    publishTopic: (relay, topic, msg, context) => {
      const isAnnounce = context.kind === 'announce';
      if (isAnnounce && !relay.isAlive()) return { nextAnnounceMs: OFFLINE_RETRY_MS };
      const content = typeof msg === 'string' ? msg : JSON.stringify(msg);
      if (!isAnnounce) {
        relay.publish(topic, content);
        return undefined;
      }
      bindings.forEach(syncBinding);
      announceTopics().forEach((t) => relay.publish(t, content));
      return { nextAnnounceMs: STEADY_ANNOUNCE_MS };
    },
  });

  return {
    joinRoom,
    setInterest: (nextCurrent, nextWindow) => {
      const hasMoved = nextCurrent !== current;
      current = nextCurrent;
      windowChunks = nextWindow;
      bindings.forEach(syncBinding);
      if (hasMoved) announceNow([chunkTopic(current, scope)]);
    },
    setPrivateTopic: (topic) => {
      privateTopic = topic;
      bindings.forEach(syncBinding);
      const own = topic();
      if (own) announceNow([own]);
    },
    publishPulse: (content) => pool.filter((r) => r.isAlive()).forEach((r) => r.publish(pulseTopic, content)),
    onPulse: (handler) => {
      const unsubs = pool.map((relay) => relay.subscribe(pulseTopic, handler));
      return () => unsubs.forEach((unsubscribe) => unsubscribe());
    },
    close: () => pool.forEach((relay) => relay.close()),
  };
};
