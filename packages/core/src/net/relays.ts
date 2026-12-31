import { createMqttRelay } from './mqttRelay.js';
import { createNostrRelay } from './nostrRelay.js';
import type { RelayClient, RelayKind } from './relaySocket.js';
import { createTrackerRelay } from './trackerRelay.js';
import type { TransportPlatformAdapter } from './types.js';

// Defined in protocol/world.ts (protocol/ must not import net/). Re-exported for compatibility.
export { DEFAULT_APP_ID } from '../protocol/world.js';
export const DEFAULT_ROOM_ID = 'town';

const ROOM_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const DEFAULT_ROOM_ALIASES = new Set(['', 'default', 'main', DEFAULT_ROOM_ID]);

/** Canonical room normalizer: blank, default, main, town, and invalid ids all resolve to `DEFAULT_ROOM_ID`. */
export const normalizeRoomId = (raw?: string): string => {
  const clean = raw?.trim() ?? '';
  if (DEFAULT_ROOM_ALIASES.has(clean)) return DEFAULT_ROOM_ID;
  return ROOM_ID_RE.test(clean) ? clean : DEFAULT_ROOM_ID;
};

export interface TurnServer {
  urls: string;
  username: string;
  credential: string;
}

export interface RelayConfig {
  nostr: string[];
  torrent: string[];
  mqtt: string[];
  stun: string[];
  /** Optional user-supplied TURN servers with credentials; kept local only. */
  turn: TurnServer[];
  /** Optional URL returning ephemeral TURN credentials; empty string disables. */
  turnEndpoint: string;
}

/** Public signaling relays verified by scripts/probe-relays.mjs. */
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
  stun: [
    'stun:stun.cloudflare.com:3478',
    'stun:stun.miwifi.com:3478',
    'stun:stun.qq.com:3478',
    'stun:stun.l.google.com:19302',
  ],
  turn: [],
  turnEndpoint: '',
};

export const MAX_PER_KIND = 10;
const TURN_URL_RE = /^turns?:[\w.-]+(:\d{1,5})?(\?transport=(udp|tcp))?$/;
export const MAX_TURN_SERVERS = 6;
const MAX_TURN_FIELD = 512;

const isLoopbackWs = (url: URL): boolean =>
  url.protocol === 'ws:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);

export const isValidRelayUrl = (value: string): boolean => {
  try {
    const url = new URL(value);
    return url.protocol === 'wss:' || isLoopbackWs(url);
  } catch {
    return false;
  }
};

export const isValidStunUrl = (value: string): boolean => /^stuns?:[\w.-]+(:\d{1,5})?$/.test(value);

const isTurnField = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= MAX_TURN_FIELD;
export const isTurnServer = (v: unknown): v is TurnServer => {
  const s = v as Partial<TurnServer> | null;
  return !!s && isTurnField(s.urls) && TURN_URL_RE.test(s.urls) && isTurnField(s.username) && isTurnField(s.credential);
};

export const parseTurnServers = (raw: unknown): TurnServer[] =>
  (Array.isArray(raw) ? raw : []).filter(isTurnServer).slice(0, MAX_TURN_SERVERS)
    .map(({ urls, username, credential }) => ({ urls, username, credential }));

export const isValidTurnEndpoint = (value: unknown): value is string => {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
  } catch {
    return false;
  }
};

const cleanList = (value: unknown, isValid: (v: string) => boolean): string[] =>
  Array.isArray(value)
    ? [...new Set(value.map((v) => String(v).trim()).filter(isValid))].slice(0, MAX_PER_KIND)
    : [];

export const sanitizeRelayConfig = (raw: unknown): RelayConfig => {
  const data = (raw ?? {}) as Partial<RelayConfig>;
  const nostr = cleanList(data.nostr, isValidRelayUrl);
  const torrent = cleanList(data.torrent, isValidRelayUrl);
  const mqtt = Array.isArray(data.mqtt) ? cleanList(data.mqtt, isValidRelayUrl) : DEFAULT_RELAYS.mqtt;
  const hasSignaling = nostr.length + torrent.length + (Array.isArray(data.mqtt) ? mqtt.length : 0) > 0;
  return {
    nostr: hasSignaling ? nostr : DEFAULT_RELAYS.nostr,
    torrent: hasSignaling ? torrent : DEFAULT_RELAYS.torrent,
    mqtt: hasSignaling ? mqtt : DEFAULT_RELAYS.mqtt,
    stun: Array.isArray(data.stun) ? cleanList(data.stun, isValidStunUrl) : DEFAULT_RELAYS.stun,
    turn: parseTurnServers(data.turn),
    turnEndpoint: isValidTurnEndpoint(data.turnEndpoint) ? data.turnEndpoint : '',
  };
};

export const createRelayPool = (config: RelayConfig, platform?: TransportPlatformAdapter): RelayClient[] => [
  ...config.nostr.map((url) => createNostrRelay(url, platform)),
  ...config.torrent.map((url) => createTrackerRelay(url, platform)),
  ...config.mqtt.map((url) => createMqttRelay(url, platform)),
];

export interface RelayHealth {
  url: string;
  kind: RelayKind;
  alive: boolean;
}

export const relayHealth = (pool: readonly RelayClient[]): RelayHealth[] =>
  pool.map(({ url, kind, isAlive }) => ({ url, kind, alive: isAlive() }));
