import {
  createRelayPool as createCoreRelayPool,
  DEFAULT_RELAYS,
  isValidRelayUrl,
  relayHealth,
  sanitizeRelayConfig,
  type RelayConfig,
  type RelayHealth,
} from '../../packages/core/src/net/relays';
import { kvGet, kvSet } from '../crypto/idb';
import { isStartupWriteClosed } from '../crypto/writeGate';
import type { RelayClient } from './relaySocket';

export { DEFAULT_RELAYS, isValidRelayUrl, relayHealth, sanitizeRelayConfig, type RelayConfig, type RelayHealth };

const STORAGE_KEY = 'relay-config';
const browserOnline = (listener: () => void) => {
  globalThis.addEventListener?.('online', listener);
  return () => globalThis.removeEventListener?.('online', listener);
};

export const loadRelayConfig = async (): Promise<RelayConfig> => {
  const stored = await kvGet<unknown>(STORAGE_KEY);
  return stored ? sanitizeRelayConfig(stored) : DEFAULT_RELAYS;
};

export const saveRelayConfig = async (config: RelayConfig): Promise<RelayConfig> => {
  const clean = sanitizeRelayConfig(config);
  if (isStartupWriteClosed('relays')) return clean;
  await kvSet(STORAGE_KEY, clean);
  return clean;
};

export const createRelayPool = (config: RelayConfig): RelayClient[] =>
  createCoreRelayPool(config, { onOnline: browserOnline });
