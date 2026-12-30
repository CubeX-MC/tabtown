import * as ed from '@noble/ed25519';
import { sha512 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import type { PeerId, SignedEnvelope } from './adapters/index.js';
import { isPeerId } from './protocol/agentCard.js';

ed.hashes.sha512 = sha512;

const SIGNATURE_RE = /^[0-9a-f]{128}$/;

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
  signDetached: (domain: string, value: unknown) => string;
}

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

export const verifyEnvelope = (env: SignedEnvelope<unknown>): boolean => {
  if (!isPeerId(env.senderPeerId) || !SIGNATURE_RE.test(env.signature)) return false;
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
  if (!isPeerId(peerId) || !SIGNATURE_RE.test(signature)) return false;
  try {
    return ed.verify(hexToBytes(signature), detachedBytes(domain, value), hexToBytes(peerId));
  } catch {
    return false;
  }
};

export const CLAIM_DOMAIN = 'tabtown-claim-v1';
export const ENDORSE_DOMAIN = 'tabtown-endorse-v1';

export interface CoreClaimTerms {
  claimId: string;
  issuerPeerId: PeerId;
  issuerName: string;
  beneficiaryPeerId: PeerId;
  kind?: 'proxy_inference' | 'materials' | 'custom_pact';
  amount?: number;
  serviceKind: string;
  priorityWeight: number;
  description: string;
  transferable: boolean;
  burnOnRedeem: boolean;
  issuedAt: number;
  expiresAt?: number;
}

export interface CoreClaimEndorsement {
  from: PeerId;
  to: PeerId;
  at: number;
  signature: string;
}

export interface CoreSignedClaim {
  terms: CoreClaimTerms;
  signature: string;
  endorsements: CoreClaimEndorsement[];
}

const endorseBody = (claim: CoreSignedClaim, index: number, e: Pick<CoreClaimEndorsement, 'from' | 'to' | 'at'>) => ({
  claim: claim.signature,
  prev: claim.endorsements[index - 1]?.signature ?? '',
  from: e.from,
  to: e.to,
  at: e.at,
});

export const issueCoreClaim = (signer: EnvelopeSigner, terms: Omit<CoreClaimTerms, 'issuerPeerId'>): CoreSignedClaim => {
  const full: CoreClaimTerms = { ...terms, issuerPeerId: signer.peerId };
  return { terms: full, signature: signer.signDetached(CLAIM_DOMAIN, full), endorsements: [] };
};

export const endorseCoreClaim = (signer: EnvelopeSigner, claim: CoreSignedClaim, to: PeerId, at: number): CoreSignedClaim => {
  const step = { from: signer.peerId, to, at };
  const signature = signer.signDetached(ENDORSE_DOMAIN, endorseBody(claim, claim.endorsements.length, step));
  return { ...claim, endorsements: [...claim.endorsements, { ...step, signature }] };
};

export const holderOfCoreClaim = (claim: CoreSignedClaim): PeerId =>
  claim.endorsements.at(-1)?.to ?? claim.terms.beneficiaryPeerId;

export const isCoreClaimAuthentic = (claim: CoreSignedClaim): boolean => {
  if (!verifyDetached(CLAIM_DOMAIN, claim.terms, claim.signature, claim.terms.issuerPeerId)) return false;
  let holder = claim.terms.beneficiaryPeerId;
  return claim.endorsements.every((e, i) => {
    const isReturn = e.to === claim.terms.issuerPeerId;
    const isAllowed = e.from === holder && e.to !== e.from && (claim.terms.transferable || isReturn) && (!isReturn || i === claim.endorsements.length - 1);
    holder = e.to;
    return isAllowed && verifyDetached(ENDORSE_DOMAIN, endorseBody(claim, i, e), e.signature, e.from);
  });
};

export const findCoreClaimConflict = (a: CoreSignedClaim, b: CoreSignedClaim): { peerId: PeerId; isReturnInvolved: boolean } | null => {
  if (a.signature !== b.signature) return null;
  const shared = Math.min(a.endorsements.length, b.endorsements.length);
  for (let i = 0; i < shared; i += 1) {
    const [x, y] = [a.endorsements[i]!, b.endorsements[i]!];
    if (x.to !== y.to) return { peerId: x.from, isReturnInvolved: [x.to, y.to].includes(a.terms.issuerPeerId) };
    if (x.signature !== y.signature) return null;
  }
  return null;
};

export * from './adapters/index.js';
export * from './protocol/agentCard.js';
export * from './protocol/blueprints.js';
export * from './protocol/constants.js';
export * from './protocol/pose.js';
export * from './protocol/tap.js';
export * from './protocol/v2_1.js';
export * from './protocol/v2_2.js';
export * from './native/harness.js';
export * from './native/diff.js';
export * from './native/commit.js';
export * from './native/registry.js';
export * from './native/market.js';
export * from './native/prompt.js';
export * from './native/engine.js';
export * from './native/crowding.js';
export * from './net/index.js';
export * from './thinking.js';
export * from './protocol/items.js';
export * from './protocol/vitals.js';
export * from './protocol/stations.js';
export * from './protocol/farming.js';
export * from './protocol/ecology.js';
export * from './protocol/conflict.js';
export * from './protocol/microGeometry.js';
export * from './protocol/smallvilleCatalog.js';
export * from './protocol/identityCert.js';
export * from './protocol/commitReveal.js';
export * from './protocol/pow.js';
export * from './protocol/checkpoint.js';
export * from './protocol/chronicle.js';
export * from './protocol/fading.js';
export * from './protocol/midiParser.js';
export * from './protocol/mediaRelic.js';
export * from './protocol/safeMarkdown.js';
export * from './protocol/physics.js';
export * from './protocol/townWorldSeeds.js';
export * from './protocol/collision.js';
export * from './protocol/salience.js';
export * from './llm/openaiClient.js';
export * from './agent/index.js';
