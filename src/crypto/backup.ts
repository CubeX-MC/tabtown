/**
 * Passphrase-protected encrypted identity backup (WebCrypto PBKDF2 + AES-GCM, zero external deps).
 */
import { parseIdentity, type Identity } from './identity';

export const ENCRYPTED_BACKUP_FORMAT = 'tabtown-identity-encrypted';
const PBKDF2_ITERATIONS = 100_000;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export interface EncryptedIdentityBackup {
  format: typeof ENCRYPTED_BACKUP_FORMAT;
  version: 1;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
  peerId: string;
  exportedAt: number;
}

const toBase64 = (bytes: Uint8Array): string => {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin);
};

const fromBase64 = (b64: string): Uint8Array => {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
};

const deriveKey = async (passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> => {
  const baseKey = await globalThis.crypto.subtle.importKey(
    'raw',
    encoder.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return globalThis.crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
};

/** Encrypt a TabTown Identity using PBKDF2-SHA256 + AES-256-GCM. */
export const exportEncryptedIdentity = async (
  identity: Identity,
  passphrase: string,
): Promise<string> => {
  if (passphrase.trim().length < 4) throw new Error('Passphrase must be at least 4 characters');
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt, PBKDF2_ITERATIONS);
  const plain = encoder.encode(JSON.stringify({
    secretKeyHex: identity.secretKeyHex,
    displayName: identity.displayName,
    avatarSeed: identity.avatarSeed,
    persona: identity.persona,
  }));
  const cipher = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    plain,
  );
  const payload: EncryptedIdentityBackup = {
    format: ENCRYPTED_BACKUP_FORMAT,
    version: 1,
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    salt: toBase64(salt),
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(cipher)),
    peerId: identity.peerId,
    exportedAt: Date.now(),
  };
  return JSON.stringify(payload, null, 2);
};

/** Decrypt and validate a passphrase-protected TabTown Identity backup JSON string. */
export const importEncryptedIdentity = async (
  json: string,
  passphrase: string,
): Promise<Identity> => {
  let parsed: Partial<EncryptedIdentityBackup>;
  try {
    parsed = JSON.parse(json) as Partial<EncryptedIdentityBackup>;
  } catch {
    throw new Error('Invalid JSON backup file');
  }
  if (
    parsed.format !== ENCRYPTED_BACKUP_FORMAT ||
    parsed.kdf !== 'PBKDF2-SHA256' ||
    typeof parsed.salt !== 'string' ||
    typeof parsed.iv !== 'string' ||
    typeof parsed.ciphertext !== 'string' ||
    !Number.isInteger(parsed.iterations) ||
    (parsed.iterations ?? 0) < 1000
  ) {
    throw new Error('Not a valid encrypted TabTown identity backup');
  }
  const salt = fromBase64(parsed.salt);
  const iv = fromBase64(parsed.iv);
  const ciphertext = fromBase64(parsed.ciphertext);
  const key = await deriveKey(passphrase, salt, parsed.iterations!);
  let plainBuf: ArrayBuffer;
  try {
    plainBuf = await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      ciphertext as BufferSource,
    );
  } catch {
    throw new Error('Incorrect passphrase or corrupted backup');
  }
  const data = JSON.parse(decoder.decode(plainBuf)) as unknown;
  return parseIdentity(data);
};
