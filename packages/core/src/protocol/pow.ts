/**
 * Adaptive lightweight Hashcash Proof-of-Work anti-Sybil guard (zero DOM, WebCrypto SHA-256).
 * Only enforced on high-leverage Sybil-sensitive actions (genesis cert, ballot creation, first vote,
 * persistent artifact bursts > 3 per 5 minutes). Normal walking/chat never require PoW.
 */

export const DEFAULT_POW_BITS = 14;
export const TEST_POW_BITS = 4;
export const ARTIFACT_BURST_FREE_LIMIT = 3;
export const ARTIFACT_BURST_WINDOW_MS = 5 * 60_000;

export interface PowStamp {
  nonce: string;
  hash: string;
  bits: number;
}

const encoder = new TextEncoder();

/** Read configured difficulty from explicit override or `TABTOWN_POW_BITS` env (Node). */
export const resolvePowBits = (override?: number): number => {
  if (typeof override === 'number' && Number.isInteger(override) && override >= 0 && override <= 28) {
    return override;
  }
  const envVal = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.TABTOWN_POW_BITS;
  if (envVal !== undefined) {
    const parsed = Number(envVal);
    if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 28) return parsed;
  }
  return DEFAULT_POW_BITS;
};

/** Check whether a raw digest byte array begins with at least `bits` zero bits. */
export const hasLeadingZeroBits = (bytes: Uint8Array, bits: number): boolean => {
  if (bits <= 0) return true;
  const fullBytes = Math.floor(bits / 8);
  const remBits = bits % 8;
  if (fullBytes > bytes.length) return false;
  for (let i = 0; i < fullBytes; i += 1) {
    if (bytes[i] !== 0) return false;
  }
  if (remBits === 0) return true;
  const mask = 0xff << (8 - remBits) & 0xff;
  return ((bytes[fullBytes] ?? 0xff) & mask) === 0;
};

const bytesToHex = (bytes: Uint8Array): string => {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) out += bytes[i]!.toString(16).padStart(2, '0');
  return out;
};

const digestChallenge = async (challenge: string, nonce: string): Promise<Uint8Array> => {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('WebCrypto subtle SHA-256 unavailable');
  const buf = await subtle.digest('SHA-256', encoder.encode(`${challenge}:${nonce}`));
  return new Uint8Array(buf);
};

/** Verify a Hashcash PoW proof against `challenge` and minimum required `bits`. */
export const verifyPow = async (challenge: string, nonce: string, bits: number): Promise<boolean> => {
  if (!challenge || typeof nonce !== 'string' || nonce.length === 0 || nonce.length > 64) return false;
  if (!Number.isInteger(bits) || bits < 0 || bits > 28) return false;
  const digest = await digestChallenge(challenge, nonce);
  return hasLeadingZeroBits(digest, bits);
};

export interface SolvePowOptions {
  maxIterations?: number;
  yieldEvery?: number;
}

/**
 * Solve a lightweight Hashcash PoW challenge asynchronously in chunks
 * so the browser 3D render loop never freezes during a ~100–250ms solve.
 */
export const solvePow = async (
  challenge: string,
  bits: number,
  options: SolvePowOptions = {},
): Promise<PowStamp> => {
  const targetBits = Math.max(0, Math.min(28, Math.trunc(bits)));
  const maxIter = options.maxIterations ?? Math.max(50_000, 1 << Math.min(targetBits + 6, 22));
  const yieldEvery = options.yieldEvery ?? 256;

  for (let i = 0; i < maxIter; i += 1) {
    const nonce = i.toString(36);
    const digest = await digestChallenge(challenge, nonce);
    if (hasLeadingZeroBits(digest, targetBits)) {
      return { nonce, hash: bytesToHex(digest), bits: targetBits };
    }
    if (yieldEvery > 0 && i > 0 && i % yieldEvery === 0) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  throw new Error(`PoW not solved within ${maxIter} iterations (bits=${targetBits})`);
};

export const isPowStampShape = (v: unknown): v is PowStamp => {
  if (!v || typeof v !== 'object') return false;
  const s = v as Partial<PowStamp>;
  return (
    typeof s.nonce === 'string' &&
    s.nonce.length >= 1 &&
    s.nonce.length <= 64 &&
    typeof s.hash === 'string' &&
    /^[0-9a-f]{64}$/.test(s.hash) &&
    Number.isInteger(s.bits) &&
    (s.bits as number) >= 0 &&
    (s.bits as number) <= 28
  );
};

export const powChallengeForGenesis = (masterPub: string) => `tabtown:pow:genesis:${masterPub}`;
export const powChallengeForBallot = (pollId: string, masterId: string) => `tabtown:pow:ballot:${pollId}:${masterId}`;
export const powChallengeForVote = (pollId: string, masterId: string) => `tabtown:pow:vote:${pollId}:${masterId}`;
export const powChallengeForArtifact = (artifactId: string, masterId: string) => `tabtown:pow:artifact:${artifactId}:${masterId}`;

/** Allow a free burst of persistent artifacts before requiring a lightweight PoW stamp. */
export const shouldRequireArtifactPow = (
  recentTimestamps: readonly number[],
  now = Date.now(),
  freeLimit = ARTIFACT_BURST_FREE_LIMIT,
  windowMs = ARTIFACT_BURST_WINDOW_MS,
): boolean => recentTimestamps.filter((ts) => now - ts < windowMs).length >= freeLimit;
