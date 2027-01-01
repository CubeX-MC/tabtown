import type { HaulLease, PeerId } from '../types/protocol';

export interface HaulSession {
  artifactId: string;
  leaderId: PeerId;
  helperIds: PeerId[];
  x: number;
  z: number;
  rot: number;
  strain01: number;
  speedMultiplier: number;
  canMove: boolean;
  totalForce: number;
  loadRatio: number;
  massKg: number;
  hungerDrainPerMin: number;
  engagedHelperIds?: PeerId[];
  holdOffsetM?: number;
  strainWobbleUntil?: number;
  /** P5: every haul session owns a lease; only its unexpired leader may drive this haul. */
  haulLease: HaulLease;
}
