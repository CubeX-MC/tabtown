import { MAX_ANIMALS_PER_CHUNK } from './ecology.js';
import { MAX_GROUND_ITEMS_PER_CHUNK } from './items.js';
import { MAX_LANDMARKS_PER_CHUNK } from './landmarks.js';
import { MAX_RELICS_PER_CHUNK } from './mediaRelic.js';
import { MAX_ARTIFACTS_PER_CHUNK } from './v2_1.js';

/**
 * Canonical wire limits and Yjs CRDT soft caps shared across browser and daemon.
 * Strictly zero DOM, React, or Node-only dependencies.
 */
export const MAX_CHAT_LENGTH = 280;
export const MAX_PROXY_PROMPT_LENGTH = 280;
export const MAX_REQUEST_ID_LENGTH = 64;

export const MAX_CRDT_STATE_VECTOR_B64 = 200_000;
export const MAX_CRDT_UPDATE_B64 = 3_000_000;
export const MAX_NATIVE_STATE_B64 = 400_000;

export const MAX_NOTES_PER_CHUNK = 100;
export const MAX_LOG_PER_CHUNK = 120;
export const MAX_DISPUTES_PER_CHUNK = 40;
export const MAX_INCIDENTS_PER_CHUNK = 80;

export const SOFT_CAPS = {
  notes: MAX_NOTES_PER_CHUNK,
  knowledge: MAX_NOTES_PER_CHUNK,
  log: MAX_LOG_PER_CHUNK,
  witness: 400,
  activations: 100,
  poses: 200,
  voxels: 4000,
  voxelTags: 200,
  disputes: MAX_DISPUTES_PER_CHUNK,
  artifacts: MAX_ARTIFACTS_PER_CHUNK,
  artifactStates: 200,
  groundItems: MAX_GROUND_ITEMS_PER_CHUNK,
  containers: 24,
  incidents: MAX_INCIDENTS_PER_CHUNK,
  crops: 32,
  animals: MAX_ANIMALS_PER_CHUNK,
  relics: MAX_RELICS_PER_CHUNK,
  landmarks: MAX_LANDMARKS_PER_CHUNK,
} as const;
