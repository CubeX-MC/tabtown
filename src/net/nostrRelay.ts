import { createNostrRelay as createCoreNostrRelay } from '../../packages/core/src/net/nostrRelay';
import type { RelayClient } from './relaySocket';

const browserOnline = () => (listener: () => void) => {
  globalThis.addEventListener?.('online', listener);
  return () => globalThis.removeEventListener?.('online', listener);
};

export const createNostrRelay = (url: string): RelayClient =>
  createCoreNostrRelay(url, { onOnline: browserOnline() });
