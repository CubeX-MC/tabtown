/**
 * Verifiable Chunk Merkle State Checkpoints (zero DOM, WebCrypto SHA-256).
 * Computes deterministic binary Merkle roots over canonical sorted chunk records
 * and supports multi-peer co-signing & state divergence detection.
 */
import type { ChunkKey, PeerId } from '../adapters/index.js';
import { canonicalJson, verifyDetached, type EnvelopeSigner } from '../crypto/signing.js';
import { isPeerId } from './agentCard.js';
import { sha256HexWebCrypto as sha256Hex } from './commitReveal.js';
import { SYSTEM_PEER } from './world.js';

export const CHECKPOINT_DOMAIN = 'tabtown-checkpoint-v1';

export interface ChunkSnapshotInput {
  chunkKey: ChunkKey;
  artifacts?: readonly { artifactId: string; stateText: string; holderPeerId: string; lastMutatedAt: number; microGeo?: unknown; creatorPeerId?: string; createdAt?: number }[];
  props?: readonly { id: string; prefabId: string; pos: { x: number; y: number; z: number }; creatorPeerId: string; activationState?: string }[];
  containers?: readonly { id: string; kind: string; durability: number; lockKind: string; lastMutatedAt: number }[];
  ballotTallies?: readonly { pollId: string; counts: readonly number[]; winners: readonly number[] }[];
  placeNames?: readonly string[];
}

export interface ChunkCheckpoint {
  chunkKey: ChunkKey;
  epoch: number;
  timestamp: number;
  merkleRoot: string;
  itemCount: number;
  signatures: Record<PeerId, string>;
}

const checkpointBody = (cp: Omit<ChunkCheckpoint, 'signatures'>) => ({
  chunkKey: cp.chunkKey,
  epoch: cp.epoch,
  timestamp: cp.timestamp,
  merkleRoot: cp.merkleRoot,
  itemCount: cp.itemCount,
});

/** Build canonical sorted leaves for all persistent chunk items. */
const buildLeaves = (input: ChunkSnapshotInput): string[] => {
  const leaves: string[] = [];
  for (const a of input.artifacts ?? []) {
    // Untouched virtual seeds are derived, not persisted: every client regenerates its own (the daemon has no
    // building interiors, for one), so only seeds that have actually been changed are attested.
    if (a.creatorPeerId === SYSTEM_PEER && a.createdAt === 0 && a.lastMutatedAt === 0) continue;
    leaves.push(`artifact:${a.artifactId}:${canonicalJson({ s: a.stateText, h: a.holderPeerId, t: a.lastMutatedAt, g: a.microGeo ?? null })}`);
  }
  for (const p of input.props ?? []) {
    if (p.creatorPeerId === SYSTEM_PEER) continue; // a projection of a seed artifact; changes show in its artifact leaf
    leaves.push(`prop:${p.id}:${canonicalJson({ k: p.prefabId, x: Math.round(p.pos.x * 100), z: Math.round(p.pos.z * 100), c: p.creatorPeerId, st: p.activationState ?? 'active' })}`);
  }
  for (const c of input.containers ?? []) {
    leaves.push(`container:${c.id}:${canonicalJson({ k: c.kind, d: c.durability, l: c.lockKind, t: c.lastMutatedAt })}`);
  }
  for (const b of input.ballotTallies ?? []) {
    leaves.push(`ballot:${b.pollId}:${canonicalJson({ c: b.counts, w: b.winners })}`);
  }
  for (const name of input.placeNames ?? []) {
    leaves.push(`place:${name}`);
  }
  return leaves.sort();
};

/** Compute binary SHA-256 Merkle Root over canonical sorted chunk leaves. */
export const computeChunkMerkleRoot = async (
  input: ChunkSnapshotInput,
): Promise<{ merkleRoot: string; itemCount: number }> => {
  const leaves = buildLeaves(input);
  if (leaves.length === 0) {
    return { merkleRoot: await sha256Hex(`tabtown:empty:${input.chunkKey}`), itemCount: 0 };
  }
  let level = await Promise.all(leaves.map((leaf) => sha256Hex(`leaf:${leaf}`)));
  while (level.length > 1) {
    const next: string[] = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i]!;
      const right = level[i + 1] ?? left;
      next.push(await sha256Hex(`node:${left}|${right}`));
    }
    level = next;
  }
  return { merkleRoot: level[0]!, itemCount: leaves.length };
};

/** Co-sign a `ChunkCheckpoint` with a peer's Ed25519 signer. */
export const signCheckpoint = (signer: EnvelopeSigner, checkpoint: ChunkCheckpoint): ChunkCheckpoint => {
  const sig = signer.signDetached(CHECKPOINT_DOMAIN, checkpointBody(checkpoint));
  return {
    ...checkpoint,
    signatures: {
      ...checkpoint.signatures,
      [signer.peerId]: sig,
    },
  };
};

/** Verify checkpoint co-signatures and optionally compare against a locally computed Merkle root. */
export const verifyCheckpoint = (
  checkpoint: ChunkCheckpoint,
  expectedMerkleRoot?: string,
): { ok: boolean; validSigners: PeerId[]; invalidSigners: PeerId[]; diverged: boolean } => {
  const body = checkpointBody(checkpoint);
  const validSigners: PeerId[] = [];
  const invalidSigners: PeerId[] = [];
  for (const [peerId, sig] of Object.entries(checkpoint.signatures)) {
    if (isPeerId(peerId) && verifyDetached(CHECKPOINT_DOMAIN, body, sig, peerId)) {
      validSigners.push(peerId);
    } else {
      invalidSigners.push(peerId);
    }
  }
  const diverged = expectedMerkleRoot !== undefined && checkpoint.merkleRoot !== expectedMerkleRoot;
  return {
    ok: invalidSigners.length === 0 && validSigners.length > 0 && !diverged,
    validSigners,
    invalidSigners,
    diverged,
  };
};
