import { kvGet, kvSet } from './idb';
import { isSovereignWriteClosed } from './writeGate';
import { createSigner } from './signing';
import type { PeerId } from '../types/protocol';

const SOVEREIGN_KEY = 'sovereign-citizen-key';

export interface SovereignIdentity {
  peerId: PeerId;
  secretKeyHex: string;
  createdAt: number;
}

/** 浏览器端可选的独立主权 AI 公民密钥（与主人个人 PeerId 物理隔离，独立声誉与限频桶） */
export const createSovereignIdentity = (): SovereignIdentity => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const secretKeyHex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  const signer = createSigner(secretKeyHex);
  return { peerId: signer.peerId, secretKeyHex, createdAt: Date.now() };
};

type StoredSovereign = Partial<SovereignIdentity> & { isPaused?: boolean };

const parseIdentity = (raw: StoredSovereign | null | undefined): SovereignIdentity | null => {
  if (!raw || typeof raw.secretKeyHex !== 'string' || !/^[0-9a-f]{64}$/i.test(raw.secretKeyHex)) return null;
  try {
    const signer = createSigner(raw.secretKeyHex);
    return { peerId: signer.peerId, secretKeyHex: raw.secretKeyHex, createdAt: Number(raw.createdAt) || Date.now() };
  } catch {
    return null;
  }
};

/** 暂停中的公民不加载，但密钥仍留在本机 */
export const loadSovereignIdentity = async (): Promise<SovereignIdentity | null> => {
  const raw = await kvGet<StoredSovereign | null>(SOVEREIGN_KEY);
  return raw?.isPaused ? null : parseIdentity(raw);
};

/** 停用后仍能看到并删除留下的密钥 */
export const readStoredSovereignPeerId = async (): Promise<PeerId | null> =>
  parseIdentity(await kvGet<StoredSovereign | null>(SOVEREIGN_KEY))?.peerId ?? null;

const applyDeployment = async (enabled: boolean): Promise<SovereignIdentity | null> => {
  // P3-10：身份行读取失败时，本会话禁止用新生成/暂停态覆盖可能仍有效的旧密钥。
  if (isSovereignWriteClosed()) return null;
  const stored = parseIdentity(await kvGet<StoredSovereign | null>(SOVEREIGN_KEY));
  if (!enabled) {
    if (stored) await kvSet(SOVEREIGN_KEY, { ...stored, isPaused: true });
    return null;
  }
  const identity = stored ?? createSovereignIdentity();
  await saveSovereignIdentity(identity);
  return identity;
};

let deploymentQueue: Promise<unknown> = Promise.resolve();

/** 启停部署。按调用顺序排队：界面一次勾选会连发两次启用，不能各生成一把密钥 */
export const setSovereignDeployment = (enabled: boolean): Promise<SovereignIdentity | null> => {
  const result = deploymentQueue.then(() => applyDeployment(enabled));
  deploymentQueue = result.catch(() => {}); // 失败交给本次调用方，不堵住后面的
  return result;
};

export const saveSovereignIdentity = async (identity: SovereignIdentity | null): Promise<void> => {
  if (isSovereignWriteClosed()) return;
  await kvSet(SOVEREIGN_KEY, identity);
};
