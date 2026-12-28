import { kvGet, kvSet } from '../crypto/idb';

const BRIDGE_KEY = 'bridge-config';
export interface BridgeConfig {
  baseUrl: string;
  model: string;
}
export const DEFAULT_BRIDGE: BridgeConfig = { baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5:7b' };
export const loadBridge = async (): Promise<BridgeConfig> => ({ ...DEFAULT_BRIDGE, ...(await kvGet<Partial<BridgeConfig>>(BRIDGE_KEY)) });
export const saveBridge = (config: BridgeConfig) => kvSet(BRIDGE_KEY, config);
