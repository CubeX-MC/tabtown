import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { createTopicStrategy } from '@trystero-p2p/core';
import type { ChunkKey } from '../types/protocol';
import { APP_ID } from '../types/world';
import { parseJson, type RelayClient } from './relaySocket';

/**
 * Trystero 多策略适配器。
 *
 * Trystero 默认会为「每个房间 × 每种策略 × 每个节点」各建一条 RTCPeerConnection；
 * 3×3 区块 × 双策略意味着一对玩家之间最多 18 条连接。这里改为整个小镇只有一个 Trystero 房间，
 * 而把「区块频道」与「多类中介」都放进信令层做复用：
 *   - 监听：3×3 窗口内每个区块频道，在所有 Nostr 中继与 Tracker 上同时订阅；
 *   - 宣告：只在自己所在区块的频道上宣告；
 * 于是任意两个节点之间始终只有一条 WebRTC 连接，任一中介失效也不影响其余中介继续撮合。
 */
const STEADY_ANNOUNCE_MS = 25_000;
const OFFLINE_RETRY_MS = 1_000;
const MAX_SIGNAL_BYTES = 32_000;

export const topicHash = (name: string): string => bytesToHex(sha256(utf8ToBytes(`${APP_ID}|${name}`)));
const chunkTopic = (key: ChunkKey): string => {
  const [cx, cz] = key.split('_');
  return topicHash(`town-v1-chunk-${cx}-${cz}`);
};
const GLOBAL_PULSE_TOPIC = topicHash('town-v1-global-pulse');

export interface SignalingHub {
  joinRoom: ReturnType<typeof createTopicStrategy>;
  setInterest: (current: ChunkKey, window: readonly ChunkKey[]) => void;
  /** 只有自己的设备算得出的频道：不论身处哪个区块都能互相发现。返回 null 表示关闭 */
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
): SignalingHub => {
  let current: ChunkKey = '0_0';
  let window: readonly ChunkKey[] = [];
  let selfTid = '';
  let privateTopic: () => string | null = () => null;
  const bindings = new Set<RootBinding>();

  const withPrivate = (topics: string[]): string[] => {
    const own = privateTopic();
    return own ? [...topics, own] : topics;
  };
  const announceTopics = () => withPrivate([chunkTopic(current)]);

  const syncBinding = (binding: RootBinding) => {
    const wanted = new Set(withPrivate(window.map(chunkTopic)));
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
      bindings.forEach(syncBinding); // 私有频道每天更名，借宣告的节奏换过去
      announceTopics().forEach((t) => relay.publish(t, content));
      return { nextAnnounceMs: STEADY_ANNOUNCE_MS };
    },
  });

  return {
    joinRoom,
    setInterest: (nextCurrent, nextWindow) => {
      const hasMoved = nextCurrent !== current;
      current = nextCurrent;
      window = nextWindow;
      bindings.forEach(syncBinding);
      // 跨区后立刻宣告，让新邻居即时发现，而不是等下一个宣告周期
      if (hasMoved) announceNow([chunkTopic(current)]);
    },
    setPrivateTopic: (topic) => {
      privateTopic = topic;
      bindings.forEach(syncBinding);
      const own = topic();
      if (own) announceNow([own]);
    },
    publishPulse: (content) => pool.filter((r) => r.isAlive()).forEach((r) => r.publish(GLOBAL_PULSE_TOPIC, content)),
    onPulse: (handler) => {
      const unsubs = pool.map((relay) => relay.subscribe(GLOBAL_PULSE_TOPIC, handler));
      return () => unsubs.forEach((unsubscribe) => unsubscribe());
    },
    close: () => pool.forEach((relay) => relay.close()),
  };
};
