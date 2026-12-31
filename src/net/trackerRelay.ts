import { createTrackerRelay as createCoreTrackerRelay } from '../../packages/core/src/net/trackerRelay';
import { browserOnline } from './browserOnline';
import type { RelayClient } from './relaySocket';

export const createTrackerRelay = (url: string): RelayClient =>
  createCoreTrackerRelay(url, { onOnline: browserOnline });
