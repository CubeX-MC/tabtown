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
