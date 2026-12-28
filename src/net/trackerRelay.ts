import { createTrackerRelay as createCoreTrackerRelay } from '../../packages/core/src/net/trackerRelay';
import type { RelayClient } from './relaySocket';

const browserOnline = () => (listener: () => void) => {
  globalThis.addEventListener?.('online', listener);
  return () => globalThis.removeEventListener?.('online', listener);
};

export const createTrackerRelay = (url: string): RelayClient =>
  createCoreTrackerRelay(url, { onOnline: browserOnline() });
