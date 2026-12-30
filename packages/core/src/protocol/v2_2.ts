import type { ChunkKey, PeerId, Vec3 } from '../adapters/index.js';
import type { CoreSignedClaim } from '../index.js';

/**
 * TabTown v2.2 Protocol Addendum: World-Native Agents & the compute rental market.
 * Natives own no private key; their whole workspace lives in the chunk's shared document.
 */

export type NativeId = `native:${string}`;
export type NativeTickKind = 'act' | 'consolidate';
export type RentalScope = 'local_chunk' | 'global_market';
export type RentalPricingMode = 'public_charity' | 'witness_barter' | 'claim_backed';

export interface NativeGenesisCore {
  name: string;                    // <= 24 chars
  temperament: string;             // <= 160 chars
  coreValues: string[];            // <= 4, each <= 80 chars
  createdAt: number;
  founderPeerIds: PeerId[];
}

export interface NativeObligation {
  id: string;
  counterpartyPeerId: PeerId;
  promiseText: string;             // <= 100 chars
  createdAt: number;
  fulfilled: boolean;
}

export interface NativeEpisode {
  id: string;
  ts: number;
  chunk: ChunkKey;
  actors: string[];                // <= 2 short ids (PeerId prefix | NativeId)
  importance: number;              // 1 - 10
  summary: string;                 // <= 100 chars
}

export interface NativeKnowledgeItem {
  id: string;
  topic: string;                   // <= 32 chars
  belief: string;                  // <= 120 chars
  updatedAt: number;
}

export interface NativeSocialEntry {
  targetId: string;                // PeerId | NativeId
  impression: string;              // <= 80 chars
  trustScore: number;              // -100 to +100
  lastInteractedAt: number;
}

export interface NativeWorkingWorkspace {
  longTermGoal: string;            // <= 120 chars
  dailyPlan: string[];             // <= 5 steps, each <= 80 chars
  openHypotheses: string[];        // <= 3, each <= 80 chars
  openObligations: NativeObligation[]; // <= 4
}

export interface NativeSwarmHarness {
  nativeId: NativeId;
  stateVersion: number;
  stateHash: string;
  status: 'active' | 'dormant';
  chunk: ChunkKey;
  pos: Vec3;
  genesisCore: NativeGenesisCore;
  workingWorkspace: NativeWorkingWorkspace;
  episodicBuffer: NativeEpisode[];
  consolidatedKnowledge: NativeKnowledgeItem[];
  socialLedger: NativeSocialEntry[];
  sponsorClaimIds: string[];       // <= 8
  lastTickAt: number;
  lastExecutorPeerId?: PeerId;
  lastModelLabel?: string;
  lastWitnessedAt: number;
}

export interface NativeWorkspaceDiff {
  tickKind: NativeTickKind;
  appendEpisodes?: NativeEpisode[];
  pruneEpisodeIds?: string[];
  upsertKnowledge?: NativeKnowledgeItem[];
  patchWorkingWorkspace?: Partial<NativeWorkingWorkspace>;
  upsertSocial?: NativeSocialEntry[];
  /** leave a crowded block for an adjacent one (act ticks only) */
  migrateTo?: ChunkKey;
}

export interface NativeTickReceipt {
  nativeId: NativeId;
  prevVersion: number;
  nextVersion: number;
  prevStateHash: string;
  nextStateHash: string;
  tickKind: NativeTickKind;
  executorPeerId: PeerId;
  modelLabel: string;
  actionSummary: string;           // <= 120 chars
  ts: number;
  executorSignature: string;
}

export type NativeWorldAction =
  | { type: 'say'; text: string }
  | { type: 'artifact_mutate'; artifactId: string; actionVerb: string; newStateText: string }
  | { type: 'restore_memory'; targetKind: 'prop' | 'note' | 'relic' | 'artifact'; targetId: string }
  | { type: 'move_toward'; x: number; z: number }
  | { type: 'sit'; artifactId?: string };

export interface ComputeRentalConfig {
  enabled: boolean;
  scope: RentalScope;
  pricingMode: RentalPricingMode;
  maxTicksPerHour: number;
  preferredNativeIds?: NativeId[];
  minSponsorTrust: number;
  /** 1 (small) - 3 (large); hosts below this do not take work */
  minModelTier?: number;
}

/** A founder's consent to one specific birth. */
export interface NativeCosign {
  peerId: PeerId;
  signature: string;
}

export type NativeGenesisPayload = {
  type: 'native_genesis';
  genesisCore: NativeGenesisCore;
  initialGoal: string;
  chunk: ChunkKey;
  pos: Vec3;
  endowmentClaim?: CoreSignedClaim;
  /** required from every founder other than the sender */
  cosigns?: NativeCosign[];
};

export type NativeLeaseBidPayload = {
  type: 'native_lease_bid';
  nativeId: NativeId;
  leaseBucket: number;
  hostPeerId: PeerId;
  modelLabel: string;
  modelTier: number;
  pricingMode: RentalPricingMode;
  sponsorMatch: boolean;
};

export type NativeTickCommitPayload = {
  type: 'native_tick_commit';
  nativeId: NativeId;
  receipt: NativeTickReceipt;
  worldActions: NativeWorldAction[]; // <= 2
  workspaceDiff: NativeWorkspaceDiff;
  chunk: ChunkKey;
};

export type NativeClaimRedeemPayload = {
  type: 'native_claim_redeem';
  claimId: string;
  receipt: NativeTickReceipt;
};

export type NativeBeaconPayload = {
  type: 'native_lease_beacon';
  chunk: ChunkKey;
  natives: { nativeId: NativeId; stateVersion: number; sponsorWeight: number }[];
};

export type TownEventPayloadV2_2 =
  | NativeGenesisPayload
  | NativeLeaseBidPayload
  | NativeTickCommitPayload
  | NativeClaimRedeemPayload;

export const MAX_NATIVES_PER_CHUNK = 3;
/** Same block size and map radius as the web world. */
export const NATIVE_CHUNK_SIZE = 64;
export const NATIVE_WORLD_RADIUS = 12;
export const MAX_NATIVE_BYTES = 24 * 1024;
export const PARTITION_BYTES = { genesis: 1024, working: 3 * 1024, episodic: 10 * 1024, knowledge: 6 * 1024, social: 4 * 1024 } as const;
export const MAX_EPISODES = 24;
export const MAX_KNOWLEDGE = 20;
export const MAX_SOCIAL = 16;
export const MAX_SPONSOR_CLAIMS = 8;
export const CONSOLIDATE_AT = 20;
export const CONSOLIDATE_KEEP = 8;
export const CONSOLIDATE_MIN_KEEP = 6;
export const MIN_TICK_GAP_MS = 5_000;
export const TICK_INTERVAL_MS = 30_000;
export const LEASE_WINDOW_MS = 120_000;
export const LEASE_STALE_MS = 45_000;
export const BID_REFRESH_MS = 15_000;
export const BID_SETTLE_MS = 3_000;
export const DORMANT_AFTER_MS = 10 * 60_000;
export const NATIVE_SERVICE_KIND = 'native_inference';
export const LOW_QUALITY_TAG = 'low_quality_host';
