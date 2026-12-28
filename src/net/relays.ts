import { kvGet, kvSet } from '../crypto/idb';
import { createMqttRelay } from './mqttRelay';
import { createNostrRelay } from './nostrRelay';
import type { RelayClient, RelayKind } from './relaySocket';
import { createTrackerRelay } from './trackerRelay';
import { isValidEndpoint, parseTurnServers, type TurnServer } from './turn';

export interface RelayConfig {
  nostr: string[];
  torrent: string[];
  mqtt: string[];
  stun: string[];
  /** 自备的中继服务器，含凭证；只存本机，从不广播 */
  turn: TurnServer[];
  /** 返回临时 TURN 凭证的地址；空字符串表示不用 */
  turnEndpoint: string;
}

/** 由 scripts/probe-relays.mjs 实测可用的公开中介；可在设置面板中替换。 */
export const DEFAULT_RELAYS: RelayConfig = {
  nostr: [
    'wss://bucket.coracle.social',
    'wss://fanfares.nostr1.com',
    'wss://nostr.azzamo.net',
    'wss://nostr-01.yakihonne.com',
    'wss://nostr.liberty.fans',
    'wss://nostrelay.circum.space',
  ],
  torrent: ['wss://open.ftorrent.com', 'wss://tracker.openwebtorrent.com', 'wss://tracker.webtorrent.dev'],
  mqtt: ['wss://broker.emqx.io:8084/mqtt', 'wss://broker-cn.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'],
  // 四个正好：再多浏览器会警告并拖慢探测
  stun: [
    'stun:stun.cloudflare.com:3478',
    'stun:stun.miwifi.com:3478',
    'stun:stun.chat.bilibili.com:3478',
    'stun:stun.l.google.com:19302',
  ],
  turn: [],
  turnEndpoint: '',
};

const STORAGE_KEY = 'relay-config';
const MAX_PER_KIND = 10;

const isLoopbackWs = (url: URL): boolean =>
  url.protocol === 'ws:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);

/** 仅接受 wss://（本机回环可用 ws://），避免 HTTPS 页面触发混合内容拦截。 */
export const isValidRelayUrl = (value: string): boolean => {
  try {
    const url = new URL(value);
    return url.protocol === 'wss:' || isLoopbackWs(url);
  } catch {
    return false;
  }
};

const isValidStunUrl = (value: string): boolean => /^stuns?:[\w.-]+(:\d{1,5})?$/.test(value);

const cleanList = (value: unknown, isValid: (v: string) => boolean): string[] =>
  Array.isArray(value)
    ? [...new Set(value.map((v) => String(v).trim()).filter(isValid))].slice(0, MAX_PER_KIND)
    : [];

export const sanitizeRelayConfig = (raw: unknown): RelayConfig => {
  const data = (raw ?? {}) as Partial<RelayConfig>;
  const nostr = cleanList(data.nostr, isValidRelayUrl);
  const torrent = cleanList(data.torrent, isValidRelayUrl);
  // 旧版本保存的配置没有 mqtt 字段，补上默认值；显式清空则尊重用户
  const mqtt = Array.isArray(data.mqtt) ? cleanList(data.mqtt, isValidRelayUrl) : DEFAULT_RELAYS.mqtt;
  const hasSignaling = nostr.length + torrent.length + (Array.isArray(data.mqtt) ? mqtt.length : 0) > 0;
  return {
    nostr: hasSignaling ? nostr : DEFAULT_RELAYS.nostr,
    torrent: hasSignaling ? torrent : DEFAULT_RELAYS.torrent,
    mqtt: hasSignaling ? mqtt : DEFAULT_RELAYS.mqtt,
    // 空 STUN 列表是合法选择（纯局域网），只有缺失时才回落默认值
    stun: Array.isArray(data.stun) ? cleanList(data.stun, isValidStunUrl) : DEFAULT_RELAYS.stun,
    turn: parseTurnServers(data.turn),
    turnEndpoint: isValidEndpoint(data.turnEndpoint) ? data.turnEndpoint : '',
  };
};

export const loadRelayConfig = async (): Promise<RelayConfig> => {
  const stored = await kvGet<unknown>(STORAGE_KEY);
  return stored ? sanitizeRelayConfig(stored) : DEFAULT_RELAYS;
};

export const saveRelayConfig = async (config: RelayConfig): Promise<RelayConfig> => {
  const clean = sanitizeRelayConfig(config);
  await kvSet(STORAGE_KEY, clean);
  return clean;
};

export const createRelayPool = (config: RelayConfig): RelayClient[] => [
  ...config.nostr.map(createNostrRelay),
  ...config.torrent.map(createTrackerRelay),
  ...config.mqtt.map(createMqttRelay),
];

export interface RelayHealth {
  url: string;
  kind: RelayKind;
  alive: boolean;
}

export const relayHealth = (pool: readonly RelayClient[]): RelayHealth[] =>
  pool.map(({ url, kind, isAlive }) => ({ url, kind, alive: isAlive() }));
