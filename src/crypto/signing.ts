/** Re-export shim: authoritative Ed25519 signing and canonical JSON live in `tabtown-core`. */
export {
  canonicalJson,
  createSigner,
  generateSecretKeyHex,
  isEnvelopeShape,
  isPeerId,
  publicKeyFromSecret,
  SIGNATURE_RE,
  verifyDetached,
  verifyEnvelope,
  type EnvelopeSigner,
} from '../../packages/core/src/crypto/signing';
