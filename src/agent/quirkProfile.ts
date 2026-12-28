import type { AgentQuirk } from '../types/protocol';

export const QUIRKS: readonly AgentQuirk[] = ['symmetrist', 'poet_graffiti', 'cartographer', 'archivist'];
export const QUIRK_LABEL: Record<AgentQuirk, string> = {
  symmetrist: '对称强迫症', poet_graffiti: '涂鸦诗人', cartographer: '制图师', archivist: '守墓人',
};
/** 由外观种子决定，同一位居民的性子不会变 */
export const quirkOf = (seed: number): AgentQuirk => QUIRKS[Math.abs(Math.trunc(seed)) % QUIRKS.length]!;
