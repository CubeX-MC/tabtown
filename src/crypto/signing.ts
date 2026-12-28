import * as ed from '@noble/ed25519';
import { sha512 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import type { PeerId, SignedEnvelope } from '../types/protocol';
import { t } from '../i18n';

// 使用纯 JS 的 SHA-512，避免依赖各浏览器 WebCrypto 对 Ed25519 的支持差异。
ed.hashes.sha512 = sha512;

const PEER_ID_RE = /^[0-9a-f]{64}$/;
const SIGNATURE_RE = /^[0-9a-f]{128}$/;

export const isPeerId = (value: unknown): value is PeerId =>
  typeof value === 'string' && PEER_ID_RE.test(value);

/** 键名递归排序的确定性 JSON；undefined 字段与 JSON.stringify 一样被忽略。 */
export const canonicalJson = (value: unknown): string => {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'number' && !Number.isFinite(value)) throw new Error(t('不可序列化的数字'));
    return JSON.stringify(value) ?? 'null';
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const record = value as Record<string, unknown>;
  const body = Object.keys(record)
    .filter((k) => record[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(record[k])}`);
  return `{${body.join(',')}}`;
};

const signingBytes = (payload: unknown, seq: number, timestamp: number): Uint8Array =>
  utf8ToBytes(canonicalJson({ payload, seq, timestamp }));

const detachedBytes = (domain: string, value: unknown): Uint8Array => utf8ToBytes(`${domain}\n${canonicalJson(value)}`);

export const generateSecretKeyHex = (): string => bytesToHex(ed.utils.randomSecretKey());

export const publicKeyFromSecret = (secretKeyHex: string): PeerId =>
  bytesToHex(ed.getPublicKey(hexToBytes(secretKeyHex)));

export interface EnvelopeSigner {
  readonly peerId: PeerId;
  sign: <T>(payload: T) => SignedEnvelope<T>;
  /** 对可转手的内容单独签名；domain 隔开用途，签名不能挪到别处冒用 */
  signDetached: (domain: string, value: unknown) => string;
}

/** 序列号取 max(上次+1, 当前毫秒)：跨页面重启依旧单调，无需落盘。 */
export const createSigner = (secretKeyHex: string, now: () => number = Date.now): EnvelopeSigner => {
  const secret = hexToBytes(secretKeyHex);
  const peerId = publicKeyFromSecret(secretKeyHex);
  let lastSeq = 0;
  return {
    peerId,
    signDetached: (domain, value) => bytesToHex(ed.sign(detachedBytes(domain, value), secret)),
    sign: (payload) => {
      const timestamp = now();
      lastSeq = Math.max(lastSeq + 1, timestamp);
      const signature = bytesToHex(ed.sign(signingBytes(payload, lastSeq, timestamp), secret));
      return { payload, senderPeerId: peerId, seq: lastSeq, timestamp, signature };
    },
  };
};

export const isEnvelopeShape = (value: unknown): value is SignedEnvelope<unknown> => {
  if (!value || typeof value !== 'object') return false;
  const env = value as Partial<SignedEnvelope<unknown>>;
  return (
    isPeerId(env.senderPeerId) &&
    Number.isSafeInteger(env.seq) &&
    Number.isSafeInteger(env.timestamp) &&
    typeof env.signature === 'string' &&
    SIGNATURE_RE.test(env.signature) &&
    typeof env.payload === 'object' &&
    env.payload !== null
  );
};

export const verifyEnvelope = (env: SignedEnvelope<unknown>): boolean => {
  try {
    return ed.verify(
      hexToBytes(env.signature),
      signingBytes(env.payload, env.seq, env.timestamp),
      hexToBytes(env.senderPeerId),
    );
  } catch {
    return false; // 畸形输入一律视为验签失败
  }
};

export const verifyDetached = (domain: string, value: unknown, signature: string, peerId: PeerId): boolean => {
  try {
    return ed.verify(hexToBytes(signature), detachedBytes(domain, value), hexToBytes(peerId));
  } catch {
    return false; // 畸形输入一律视为验签失败
  }
};
