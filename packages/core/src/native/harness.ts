import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import type { ChunkKey, Vec3 } from '../adapters/index.js';
import { canonicalJson } from '../crypto/signing.js';
import { escapeUntrustedWorldText } from '../protocol/v2_1.js';
import type { NativeGenesisCore, NativeId, NativeSwarmHarness } from '../protocol/v2_2.js';

export const sha256Hex = (text: string): string => bytesToHex(sha256(utf8ToBytes(text)));
export const byteSize = (value: unknown): number => utf8ToBytes(canonicalJson(value)).length;
export const cleanText = (raw: unknown, max: number): string => escapeUntrustedWorldText(typeof raw === 'string' ? raw : '', max);

export const nativeIdOf = (core: NativeGenesisCore): NativeId => `native:${sha256Hex(canonicalJson(core)).slice(0, 16)}`;
export const isNativeId = (v: unknown): v is NativeId => typeof v === 'string' && /^native:[0-9a-f]{16}$/.test(v);

/** Workspace partitions covered by the CAS hash; transport metadata is derived elsewhere. */
export const stateHashOf = (s: Omit<NativeSwarmHarness, 'stateHash'>): string =>
  sha256Hex(canonicalJson({
    nativeId: s.nativeId,
    stateVersion: s.stateVersion,
    genesisCore: s.genesisCore,
    chunk: s.chunk,
    pos: s.pos,
    workingWorkspace: s.workingWorkspace,
    episodicBuffer: s.episodicBuffer,
    consolidatedKnowledge: s.consolidatedKnowledge,
    socialLedger: s.socialLedger,
  }));

// Pure guard lives in protocol/genesisCore.ts (protocol/ must not import native/). Re-exported for compatibility.
export { isGenesisCore } from '../protocol/genesisCore.js';

export const createNativeHarness = (core: NativeGenesisCore, initialGoal: string, chunk: ChunkKey, pos: Vec3): NativeSwarmHarness => {
  const base: Omit<NativeSwarmHarness, 'stateHash'> = {
    nativeId: nativeIdOf(core),
    stateVersion: 0,
    status: 'active',
    chunk,
    pos: { x: pos.x, y: pos.y, z: pos.z },
    genesisCore: core,
    workingWorkspace: { longTermGoal: cleanText(initialGoal, 120), dailyPlan: [], openHypotheses: [], openObligations: [] },
    episodicBuffer: [],
    consolidatedKnowledge: [],
    socialLedger: [],
    sponsorClaimIds: [],
    lastTickAt: core.createdAt,
    lastWitnessedAt: core.createdAt,
  };
  return { ...base, stateHash: stateHashOf(base) };
};
