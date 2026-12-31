import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import * as Y from 'yjs';

/** Canonical CRDT anti-entropy cadence and trailing refresh coalescer shared by browser & daemon. Zero DOM / zero Node. */
export const ANTI_ENTROPY_MS = 20_000;
export const CRDT_REFRESH_COALESCE_MS = 64;

/** Order-independent SHA-256 digest (32 hex chars) of a Y.Doc's sorted state vector. */
export const chunkStateHash = (doc: Y.Doc): string => {
  const clocks = [...Y.decodeStateVector(Y.encodeStateVector(doc))].sort(([a], [b]) => a - b);
  return bytesToHex(sha256(utf8ToBytes(clocks.map(([id, clock]) => `${id}:${clock}`).join(',')))).slice(0, 32);
};

/** Returns true when `remote` contains at least one client clock ahead of `local`. */
export const isAheadOf = (remote: Map<number, number>, local: Map<number, number>): boolean =>
  [...remote].some(([client, clock]) => clock > (local.get(client) ?? 0));

export interface CoalescedScheduler {
  schedule: () => void;
  flush: () => void;
  cancel: () => void;
  isPending: () => boolean;
}

/** Pure trailing coalescer that collapses rapid remote CRDT bursts into one trailing refresh. */
export const createCoalescedScheduler = (
  delayMs: number,
  run: () => void,
): CoalescedScheduler => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    run();
  };
  const cancel = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };
  const schedule = () => {
    if (timer !== undefined) return;
    timer = setTimeout(flush, delayMs);
  };
  return { schedule, flush, cancel, isPending: () => timer !== undefined };
};

export {
  LANDMARKS_MAP_NAME,
  MAX_LANDMARK_NAME,
  MAX_LANDMARKS_PER_CHUNK,
  artifactToLandmarkBase,
  composeLandmarks,
  createBuiltLandmarkId,
  destroyLandmarkInDoc,
  isLandmarkCrdtEntry,
  isLandmarkEligible,
  isLandmarkKindEligible,
  landmarkBaseKey,
  landmarkNameKey,
  landmarkTombstoneKey,
  naturalLandmarkId,
  proposeLandmarkNameInDoc,
  readLandmarksFromDoc,
  seedLandmarksFromArtifacts,
  syncLandmarkToDoc,
  type LandmarkBaseEntry,
  type LandmarkCrdtEntry,
  type LandmarkNameClaim,
  type LandmarkSource,
  type LandmarkStatus,
  type LandmarkTombstone,
  type SemanticLandmark,
} from '../protocol/landmarks.js';
