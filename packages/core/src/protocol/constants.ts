import {
  MAX_ACTIVATIONS_PER_AUTHOR,
  MAX_ANIMALS_PER_CHUNK,
  MAX_ANIMALS_PER_AUTHOR,
  MAX_ARTIFACTS_PER_CHUNK,
  MAX_ARTIFACTS_PER_AUTHOR,
  MAX_ARTIFACT_STATES_PER_AUTHOR,
  MAX_CONTAINERS_PER_AUTHOR,
  MAX_CROPS_PER_AUTHOR,
  MAX_DISPUTES_PER_AUTHOR,
  MAX_GROUND_ITEMS_PER_CHUNK,
  MAX_GROUND_ITEMS_PER_AUTHOR,
  MAX_INCIDENTS_PER_AUTHOR,
  MAX_LANDMARKS_PER_CHUNK,
  MAX_LANDMARKS_PER_AUTHOR,
  MAX_LOG_PER_AUTHOR,
  MAX_NOTES_PER_AUTHOR,
  MAX_PORTALS_PER_AUTHOR,
  MAX_PORTALS_PER_CHUNK,
  MAX_POSES_PER_AUTHOR,
  MAX_PROPS_PER_AUTHOR,
  MAX_PROPS_PER_CHUNK,
  MAX_RELICS_PER_AUTHOR,
  MAX_RELICS_PER_CHUNK,
  MAX_VOXEL_TAGS_PER_AUTHOR,
  MAX_VOXELS_PER_AUTHOR,
  MAX_WITNESS_PER_AUTHOR,
} from './limits.js';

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
export const MAX_SYNC_FRAME_B64_CHARS = 96 * 1024;
export const MAX_SYNC_FRAMES_PER_TRANSFER = 128;
export * from './limits.js';

export const MAX_NOTES_PER_CHUNK = 100;
export const MAX_LOG_PER_CHUNK = 120;
export const MAX_DISPUTES_PER_CHUNK = 40;
export const MAX_INCIDENTS_PER_CHUNK = 80;

export const COLLECTION_LIMITS = {
  props: { maxTotal: MAX_PROPS_PER_CHUNK, maxPerAuthor: MAX_PROPS_PER_AUTHOR },
  portals: { maxTotal: MAX_PORTALS_PER_CHUNK, maxPerAuthor: MAX_PORTALS_PER_AUTHOR },
  notes: { maxTotal: MAX_NOTES_PER_CHUNK, maxPerAuthor: MAX_NOTES_PER_AUTHOR },
  knowledge: { maxTotal: MAX_NOTES_PER_CHUNK, maxPerAuthor: MAX_NOTES_PER_AUTHOR },
  log: { maxTotal: MAX_LOG_PER_CHUNK, maxPerAuthor: MAX_LOG_PER_AUTHOR },
  witness: { maxTotal: 400, maxPerAuthor: MAX_WITNESS_PER_AUTHOR },
  activations: { maxTotal: 100, maxPerAuthor: MAX_ACTIVATIONS_PER_AUTHOR },
  poses: { maxTotal: 200, maxPerAuthor: MAX_POSES_PER_AUTHOR },
  voxels: { maxTotal: 4000, maxPerAuthor: MAX_VOXELS_PER_AUTHOR },
  voxelTags: { maxTotal: 200, maxPerAuthor: MAX_VOXEL_TAGS_PER_AUTHOR },
  disputes: { maxTotal: MAX_DISPUTES_PER_CHUNK, maxPerAuthor: MAX_DISPUTES_PER_AUTHOR },
  artifacts: { maxTotal: MAX_ARTIFACTS_PER_CHUNK, maxPerAuthor: MAX_ARTIFACTS_PER_AUTHOR },
  artifactStates: { maxTotal: 200, maxPerAuthor: MAX_ARTIFACT_STATES_PER_AUTHOR },
  groundItems: { maxTotal: MAX_GROUND_ITEMS_PER_CHUNK, maxPerAuthor: MAX_GROUND_ITEMS_PER_AUTHOR },
  containers: { maxTotal: 24, maxPerAuthor: MAX_CONTAINERS_PER_AUTHOR },
  incidents: { maxTotal: MAX_INCIDENTS_PER_CHUNK, maxPerAuthor: MAX_INCIDENTS_PER_AUTHOR },
  crops: { maxTotal: 32, maxPerAuthor: MAX_CROPS_PER_AUTHOR },
  animals: { maxTotal: MAX_ANIMALS_PER_CHUNK, maxPerAuthor: MAX_ANIMALS_PER_AUTHOR },
  relics: { maxTotal: MAX_RELICS_PER_CHUNK, maxPerAuthor: MAX_RELICS_PER_AUTHOR },
  landmarks: { maxTotal: MAX_LANDMARKS_PER_CHUNK, maxPerAuthor: MAX_LANDMARKS_PER_AUTHOR },
  nativeAgents: { maxTotal: 16, maxPerAuthor: 8 },
  nativeSponsors: { maxTotal: 128, maxPerAuthor: 32 },
} as const satisfies Record<string, { maxTotal: number; maxPerAuthor: number }>;

export type CollectionName = keyof typeof COLLECTION_LIMITS;

/** Backwards-compatible numeric soft-cap table (all governed collection maps). */
export const SOFT_CAPS = Object.fromEntries(
  Object.entries(COLLECTION_LIMITS).map(([key, limit]) => [key, limit.maxTotal]),
) as { readonly [K in CollectionName]: number };
