import {
  chunkAt,
  isChunkKey,
  MAX_ALLOWED_SPEED,
  MAX_BELL_TEXT,
  MAX_NAME_LENGTH,
  MAX_NOTE_BODY,
  MAX_NOTE_TITLE,
  MAX_PROP_LABEL,
  PORTAL_REACH_M,
  PREFAB_IDS,
  RESONATORS,
  SPEED_TOLERANCE,
  WORLD_COORD_LIMIT,
} from './world.js';

/** Indirection keeping validator imports explicit and avoiding index cycles. */
export const MAX_RESONATORS_PER_ACTIVATION = 12;
export {
  chunkAt,
  isChunkKey,
  MAX_ALLOWED_SPEED,
  MAX_BELL_TEXT,
  MAX_NAME_LENGTH,
  MAX_NOTE_BODY,
  MAX_NOTE_TITLE,
  MAX_PROP_LABEL,
  PORTAL_REACH_M,
  PREFAB_IDS,
  RESONATORS,
  SPEED_TOLERANCE,
  WORLD_COORD_LIMIT,
};
