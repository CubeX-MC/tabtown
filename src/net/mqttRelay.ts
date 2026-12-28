import { createMqttRelay as createCoreMqttRelay } from '../../packages/core/src/net/mqttRelay';
import type { RelayClient } from './relaySocket';

export { createPacketReader, mqttPackets } from '../../packages/core/src/net/mqttRelay';

const browserOnline = () => (listener: () => void) => {
  globalThis.addEventListener?.('online', listener);
  return () => globalThis.removeEventListener?.('online', listener);
};

export const createMqttRelay = (url: string): RelayClient =>
  createCoreMqttRelay(url, { onOnline: browserOnline() });
