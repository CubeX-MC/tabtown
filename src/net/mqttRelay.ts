import { createMqttRelay as createCoreMqttRelay } from '../../packages/core/src/net/mqttRelay';
import { browserOnline } from './browserOnline';
import type { RelayClient } from './relaySocket';

export { createPacketReader, mqttPackets } from '../../packages/core/src/net/mqttRelay';

export const createMqttRelay = (url: string): RelayClient =>
  createCoreMqttRelay(url, { onOnline: browserOnline });
