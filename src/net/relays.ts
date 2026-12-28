import {
  DEFAULT_RELAYS,
  isValidRelayUrl,
  relayHealth,
  sanitizeRelayConfig,
  type RelayConfig,
  type RelayHealth,
} from '../../packages/core/src/net/relays';
import { kvGet, kvSet } from '../crypto/idb';
import { createMqttRelay } from './mqttRelay';
import { createNostrRelay } from './nostrRelay';
import type { RelayClient } from './relaySocket';
import { createTrackerRelay } from './trackerRelay';

export { DEFAULT_RELAYS, isValidRelayUrl, relayHealth, sanitizeRelayConfig, type RelayConfig, type RelayHealth };

const STORAGE_KEY = 'relay-config';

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
