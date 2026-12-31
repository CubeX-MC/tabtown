import * as ed from '@noble/ed25519';
import { sha512 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import type { PeerId, SignedEnvelope } from '../adapters/index.js';
import { isPeerId } from '../protocol/agentCard.js';

// Pure JS SHA-512 avoids relying on inconsistent WebCrypto Ed25519 support across runtimes.
ed.hashes.sha512 = sha512;

export const SIGNATURE_RE = /^[0-9a-f]{128}$/;
export { isPeerId };

/** Deterministic JSON with recursively sorted keys; `undefined` fields are omitted like JSON.stringify. */
export const canonicalJson = (value: unknown): string => {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('Non-finite number');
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

const detachedBytes = (domain: string, value: unknown): Uint8Array =>
  utf8ToBytes(`${domain}\n${canonicalJson(value)}`);

export const generateSecretKeyHex = (): string => bytesToHex(ed.utils.randomSecretKey());

export const publicKeyFromSecret = (secretKeyHex: string): PeerId =>
  bytesToHex(ed.getPublicKey(hexToBytes(secretKeyHex)));

export interface EnvelopeSigner {
  readonly peerId: PeerId;
  sign: <T>(payload: T) => SignedEnvelope<T>;
  /** Domain-separated detached signature so signatures cannot be replayed across contexts. */
  signDetached: (domain: string, value: unknown) => string;
}

/** Monotonic sequence: `max(lastSeq + 1, now())` persists across restarts without storage. */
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
  if (!isPeerId(env.senderPeerId) || typeof env.signature !== 'string' || !SIGNATURE_RE.test(env.signature)) return false;
  try {
    return ed.verify(
      hexToBytes(env.signature),
      signingBytes(env.payload, env.seq, env.timestamp),
      hexToBytes(env.senderPeerId),
    );
  } catch {
    return false;
  }
};

export const verifyDetached = (domain: string, value: unknown, signature: string, peerId: PeerId): boolean => {
  if (!isPeerId(peerId) || typeof signature !== 'string' || !SIGNATURE_RE.test(signature)) return false;
  try {
    return ed.verify(hexToBytes(signature), detachedBytes(domain, value), hexToBytes(peerId));
  } catch {
    return false;
  }
};
