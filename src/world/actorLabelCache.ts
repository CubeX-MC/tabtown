import type { ActorKind } from '../types/protocol';

export interface ActorNameCacheEntry {
  name: string;
  kind: ActorKind;
  turing: boolean;
  self: boolean;
  resting: boolean;
  lang: string;
  text: string;
}

export interface ActorLabelKeys {
  name: string;
  bubble: string;
  activity: string;
}

/** Per-actor label string caches (shared by ActorMesh and evicted from townClient on actor removal). */
export const actorNameCache = new Map<string, ActorNameCacheEntry>();
export const actorLabelKeyCache = new Map<string, ActorLabelKeys>();

export const forgetActorLabelCache = (actorId: string): void => {
  actorNameCache.delete(actorId);
  actorLabelKeyCache.delete(actorId);
};
