/**
 * P3-10: session-scoped, in-memory write gate for local stores whose startup read failed.
 *
 * When a non-critical local loader fails, startup falls back to a safe default and tells the
 * player changes will not be saved. This gate makes that promise real: the matching writer(s)
 * skip persistence for the rest of this page session so a transient read error can never
 * overwrite the player's still-valid stored data with the fallback default. Reloading starts
 * a fresh session with an empty gate. Nothing here touches disk/localStorage.
 *
 * Kept under src/crypto/ because it is a leaf layer that app, net, state and crypto modules
 * already import from; placing it here avoids adding a new directory-level dependency pair.
 */
export const STARTUP_WRITE_GATE_KEYS = [
  'relays',
  'mutes',
  'reputation',
  'isSeeding',
  'delegation',
  'devices',
  'materials',
  'claims',
  'sovereign',
  'sovereignKeyPeerId',
  'playerState',
] as const;

export type StartupWriteGateKey = (typeof STARTUP_WRITE_GATE_KEYS)[number];

const closedWrites = new Set<StartupWriteGateKey>();

/** Close the listed stores for the rest of this session (called only for failed startup reads). */
export const closeStartupWrites = (keys: readonly StartupWriteGateKey[]): void => {
  for (const key of keys) closedWrites.add(key);
};

/** True when a startup read for this store failed and its writers must skip persistence. */
export const isStartupWriteClosed = (key: StartupWriteGateKey): boolean => closedWrites.has(key);

/**
 * The optional sovereign identity and its published peer id come from the same KV row;
 * a failure in either loader must protect that shared row from both writers.
 */
export const isSovereignWriteClosed = (): boolean =>
  closedWrites.has('sovereign') || closedWrites.has('sovereignKeyPeerId');

/** Reset hook for tests only; production opens a fresh session by reloading the page. */
export const resetStartupWriteGates = (): void => {
  closedWrites.clear();
};
