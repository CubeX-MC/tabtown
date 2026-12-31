import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import type { ChunkKey, Vec3 } from '../adapters/index.js';
import { canonicalJson } from '../crypto/signing.js';
import { isPeerId } from '../protocol/agentCard.js';
import { escapeUntrustedWorldText } from '../protocol/v2_1.js';
import { PARTITION_BYTES, type NativeGenesisCore, type NativeId, type NativeSwarmHarness } from '../protocol/v2_2.js';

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

export const isGenesisCore = (v: unknown): v is NativeGenesisCore => {
  const c = v as Partial<NativeGenesisCore> | null;
  const text = (s: unknown, max: number) => typeof s === 'string' && s.length > 0 && cleanText(s, max) === s;
  return !!c && text(c.name, 24) && text(c.temperament, 160) &&
    Array.isArray(c.coreValues) && c.coreValues.length <= 4 && c.coreValues.every((x) => text(x, 80)) &&
    Number.isSafeInteger(c.createdAt) && Array.isArray(c.founderPeerIds) && c.founderPeerIds.length >= 1 && c.founderPeerIds.length <= 5 &&
    c.founderPeerIds.every(isPeerId) && new Set(c.founderPeerIds).size === c.founderPeerIds.length &&
    Object.keys(c).length === 5 && byteSize(c) <= PARTITION_BYTES.genesis;
};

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
