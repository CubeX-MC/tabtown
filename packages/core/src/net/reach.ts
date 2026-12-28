/**
 * Pure ICE candidate reachability classification shared by browsers and daemons.
 */
export type Reach = 'unknown' | 'open' | 'local' | 'hidden';
export type Trouble = 'none' | 'hidden' | 'local' | 'peer';

export const classifyCandidates = (types: readonly (string | null)[]): Reach => {
  if (types.some((t) => t === 'srflx' || t === 'prflx' || t === 'relay')) return 'open';
  return types.length ? 'local' : 'hidden';
};

export const diagnose = (reach: Reach, isStuck: boolean, directPeers: number): Trouble => {
  if (directPeers > 0) return 'none';
  if (reach === 'hidden') return 'hidden';
  if (!isStuck) return 'none';
  return reach === 'local' ? 'local' : 'peer';
};
