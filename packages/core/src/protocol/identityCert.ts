/**
 * Cross-signed multi-device / multi-tab identity delegation & key rotation (zero DOM).
 * Separates a permanent `masterPub` (masterId) from ephemeral per-tab / per-device / per-daemon `devicePub` subkeys.
 */
import type { PeerId, SignedEnvelope } from '../adapters/index.js';
import { verifyDetached, verifyEnvelope, type EnvelopeSigner } from '../crypto/signing.js';
import { isPeerId } from './agentCard.js';

export const DEVICE_CERT_DOMAIN = 'tabtown-device-cert-v1';
export const KEY_ROTATION_DOMAIN = 'tabtown-key-rotation-v1';
export const DEFAULT_DEVICE_CERT_TTL_MS = 30 * 24 * 60 * 60_000;
const SIG_RE = /^[0-9a-f]{128}$/;

export interface DeviceCert {
  masterPub: PeerId;
  devicePub: PeerId;
  deviceLabel: string;
  issuedAt: number;
  expiresAt: number;
  masterSig: string;
}

export interface KeyRotation {
  oldMasterPub: PeerId;
  newMasterPub: PeerId;
  issuedAt: number;
  oldMasterSig: string;
  newMasterSig: string;
}

export const isDeviceCertShape = (v: unknown): v is DeviceCert => {
  if (!v || typeof v !== 'object') return false;
  const c = v as Partial<DeviceCert>;
  return (
    isPeerId(c.masterPub) &&
    isPeerId(c.devicePub) &&
    typeof c.deviceLabel === 'string' &&
    c.deviceLabel.length >= 1 &&
    c.deviceLabel.length <= 48 &&
    Number.isSafeInteger(c.issuedAt) &&
    Number.isSafeInteger(c.expiresAt) &&
    typeof c.masterSig === 'string' &&
    SIG_RE.test(c.masterSig)
  );
};

export const isKeyRotationShape = (v: unknown): v is KeyRotation => {
  if (!v || typeof v !== 'object') return false;
  const r = v as Partial<KeyRotation>;
  return (
    isPeerId(r.oldMasterPub) &&
    isPeerId(r.newMasterPub) &&
    r.oldMasterPub !== r.newMasterPub &&
    Number.isSafeInteger(r.issuedAt) &&
    typeof r.oldMasterSig === 'string' &&
    SIG_RE.test(r.oldMasterSig) &&
    typeof r.newMasterSig === 'string' &&
    SIG_RE.test(r.newMasterSig)
  );
};

const certBody = (c: Omit<DeviceCert, 'masterSig'>) => ({
  masterPub: c.masterPub,
  devicePub: c.devicePub,
  deviceLabel: c.deviceLabel,
  issuedAt: c.issuedAt,
  expiresAt: c.expiresAt,
});

const rotationBody = (r: Pick<KeyRotation, 'oldMasterPub' | 'newMasterPub' | 'issuedAt'>) => ({
  oldMasterPub: r.oldMasterPub,
  newMasterPub: r.newMasterPub,
  issuedAt: r.issuedAt,
});

/** Create a signed delegation certificate allowing `devicePub` to act on behalf of `masterSigner`. */
export const createDeviceCert = (
  masterSigner: EnvelopeSigner,
  devicePub: PeerId,
  deviceLabel: string,
  ttlMs = DEFAULT_DEVICE_CERT_TTL_MS,
  now = Date.now(),
): DeviceCert => {
  const safeLabel = deviceLabel.replace(/[\p{C}\r\n]+/gu, ' ').trim().slice(0, 48) || 'session';
  const body = {
    masterPub: masterSigner.peerId,
    devicePub,
    deviceLabel: safeLabel,
    issuedAt: now,
    expiresAt: now + Math.max(60_000, ttlMs),
  };
  return { ...body, masterSig: masterSigner.signDetached(DEVICE_CERT_DOMAIN, body) };
};

/** Verify signature, validity window, and field integrity of a `DeviceCert`. */
export const verifyDeviceCert = (
  cert: unknown,
  now = Date.now(),
): { ok: true; masterId: PeerId; devicePub: PeerId } | { ok: false; reason: 'invalid_shape' | 'expired' | 'not_yet_valid' | 'bad_signature' } => {
  if (!isDeviceCertShape(cert)) return { ok: false, reason: 'invalid_shape' };
  if (cert.expiresAt <= cert.issuedAt || cert.expiresAt <= now) return { ok: false, reason: 'expired' };
  if (cert.issuedAt > now + 5 * 60_000) return { ok: false, reason: 'not_yet_valid' };
  if (!verifyDetached(DEVICE_CERT_DOMAIN, certBody(cert), cert.masterSig, cert.masterPub)) {
    return { ok: false, reason: 'bad_signature' };
  }
  return { ok: true, masterId: cert.masterPub, devicePub: cert.devicePub };
};

/** Create a mutually cross-signed master key rotation notice (`oldMasterSig` + `newMasterSig`). */
export const createKeyRotation = (
  oldSigner: EnvelopeSigner,
  newSigner: EnvelopeSigner,
  now = Date.now(),
): KeyRotation => {
  const body = { oldMasterPub: oldSigner.peerId, newMasterPub: newSigner.peerId, issuedAt: now };
  return {
    ...body,
    oldMasterSig: oldSigner.signDetached(KEY_ROTATION_DOMAIN, body),
    newMasterSig: newSigner.signDetached(KEY_ROTATION_DOMAIN, body),
  };
};

/** Verify both signatures of a `KeyRotation` notice. */
export const verifyKeyRotation = (rot: unknown): { ok: boolean; reason?: 'invalid_shape' | 'bad_old_sig' | 'bad_new_sig' } => {
  if (!isKeyRotationShape(rot)) return { ok: false, reason: 'invalid_shape' };
  const body = rotationBody(rot);
  if (!verifyDetached(KEY_ROTATION_DOMAIN, body, rot.oldMasterSig, rot.oldMasterPub)) {
    return { ok: false, reason: 'bad_old_sig' };
  }
  if (!verifyDetached(KEY_ROTATION_DOMAIN, body, rot.newMasterSig, rot.newMasterPub)) {
    return { ok: false, reason: 'bad_new_sig' };
  }
  return { ok: true };
};

export interface CrossSignedEnvelope<T = unknown> extends SignedEnvelope<T> {
  deviceCert?: DeviceCert;
}

/**
 * Backward-compatible envelope verification:
 * - If `deviceCert` is present, verify both the certificate and the device signature, attributing ownership to `masterPub`.
 * - Otherwise, fall back to direct legacy Ed25519 signature verification (`masterId === senderPeerId`).
 */
export const verifyCrossSignedEnvelope = (
  env: CrossSignedEnvelope<unknown>,
  now = Date.now(),
): { ok: boolean; masterId?: PeerId; isDelegated: boolean; reason?: string } => {
  if (!verifyEnvelope(env)) return { ok: false, isDelegated: Boolean(env.deviceCert), reason: 'bad_envelope_sig' };
  if (!env.deviceCert) return { ok: true, masterId: env.senderPeerId, isDelegated: false };
  const checked = verifyDeviceCert(env.deviceCert, now);
  if (!checked.ok) return { ok: false, isDelegated: true, reason: `cert_${checked.reason}` };
  if (checked.devicePub !== env.senderPeerId) {
    return { ok: false, isDelegated: true, reason: 'cert_device_mismatch' };
  }
  return { ok: true, masterId: checked.masterId, isDelegated: true };
};
