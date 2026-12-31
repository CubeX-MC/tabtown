import { createNostrRelay as createCoreNostrRelay } from '../../packages/core/src/net/nostrRelay';
import { browserOnline } from './browserOnline';
import type { RelayClient } from './relaySocket';

export const createNostrRelay = (url: string): RelayClient =>
  createCoreNostrRelay(url, { onOnline: browserOnline });
