/**
 * Low-level per-chunk soft caps shared by constants.ts and domain modules.
 * This module MUST stay import-free so it can break the legacy
 * `constants -> items/ecology -> v2_1 -> claims -> world -> constants` cycle.
 */
export const MAX_ARTIFACTS_PER_CHUNK = 128;
export const MAX_GROUND_ITEMS_PER_CHUNK = 96;
export const MAX_LANDMARKS_PER_CHUNK = 200;
export const MAX_RELICS_PER_CHUNK = 48;
export const MAX_ANIMALS_PER_CHUNK = 14;
export const MAX_PROPS_PER_CHUNK = 300;
export const MAX_PORTALS_PER_CHUNK = 64;

// Per-author ceilings prevent one identity from filling an entire collection or
// evicting another author's records. These are intentionally independent from
// gameplay build quotas (which are enforced by the client builder).
export const MAX_PROPS_PER_AUTHOR = 32;
export const MAX_PORTALS_PER_AUTHOR = 8;
export const MAX_LANDMARKS_PER_AUTHOR = 64;
export const MAX_NOTES_PER_AUTHOR = 20;
export const MAX_LOG_PER_AUTHOR = 30;
export const MAX_WITNESS_PER_AUTHOR = 50;
export const MAX_ACTIVATIONS_PER_AUTHOR = 40;
export const MAX_POSES_PER_AUTHOR = 60;
export const MAX_VOXELS_PER_AUTHOR = 1000;
export const MAX_VOXEL_TAGS_PER_AUTHOR = 80;
export const MAX_DISPUTES_PER_AUTHOR = 12;
export const MAX_ARTIFACTS_PER_AUTHOR = 32;
export const MAX_ARTIFACT_STATES_PER_AUTHOR = 64;
export const MAX_GROUND_ITEMS_PER_AUTHOR = 24;
export const MAX_CONTAINERS_PER_AUTHOR = 8;
export const MAX_INCIDENTS_PER_AUTHOR = 20;
export const MAX_CROPS_PER_AUTHOR = 16;
export const MAX_ANIMALS_PER_AUTHOR = 6;
export const MAX_RELICS_PER_AUTHOR = 12;
