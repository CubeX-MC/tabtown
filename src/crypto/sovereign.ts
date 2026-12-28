import { kvGet, kvSet } from './idb';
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

export const loadSovereignIdentity = async (): Promise<SovereignIdentity | null> => {
  const raw = await kvGet<Partial<SovereignIdentity> | null>(SOVEREIGN_KEY);
  if (!raw || typeof raw.secretKeyHex !== 'string' || !/^[0-9a-f]{64}$/i.test(raw.secretKeyHex)) return null;
  try {
    const signer = createSigner(raw.secretKeyHex);
    return { peerId: signer.peerId, secretKeyHex: raw.secretKeyHex, createdAt: Number(raw.createdAt) || Date.now() };
  } catch {
    return null;
  }
};

export const saveSovereignIdentity = async (identity: SovereignIdentity | null): Promise<void> => {
  await kvSet(SOVEREIGN_KEY, identity);
};
