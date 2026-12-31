import { utf8ToBytes } from '@noble/hashes/utils.js';
import { canonicalJson } from '../crypto/signing.js';
import { isPeerId } from './agentCard.js';
import { escapeUntrustedWorldText } from './v2_1.js';
import { PARTITION_BYTES, type NativeGenesisCore } from './v2_2.js';

/**
 * Pure genesis-core guard. Lives in protocol/ so validator/crdtFirewall never import native/.
 * `native/harness.ts` re-exports `isGenesisCore` from here. Helpers mirror the harness originals exactly.
 */
const byteSize = (value: unknown): number => utf8ToBytes(canonicalJson(value)).length;
const cleanText = (raw: unknown, max: number): string => escapeUntrustedWorldText(typeof raw === 'string' ? raw : '', max);

export const isGenesisCore = (v: unknown): v is NativeGenesisCore => {
  const c = v as Partial<NativeGenesisCore> | null;
  const text = (s: unknown, max: number) => typeof s === 'string' && s.length > 0 && cleanText(s, max) === s;
  return !!c && text(c.name, 24) && text(c.temperament, 160) &&
    Array.isArray(c.coreValues) && c.coreValues.length <= 4 && c.coreValues.every((x) => text(x, 80)) &&
    Number.isSafeInteger(c.createdAt) && Array.isArray(c.founderPeerIds) && c.founderPeerIds.length >= 1 && c.founderPeerIds.length <= 5 &&
    c.founderPeerIds.every(isPeerId) && new Set(c.founderPeerIds).size === c.founderPeerIds.length &&
    Object.keys(c).length === 5 && byteSize(c) <= PARTITION_BYTES.genesis;
};
