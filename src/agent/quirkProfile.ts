import type { AgentQuirk } from '../types/protocol';

/** 每片街区两只小精灵，由报时人的浏览器带着走 */
export const SPRITES: readonly { quirk: AgentQuirk; suffix: string; name: string; seed: number }[] = [
  { quirk: 'symmetrist', suffix: 'tidier', name: '整理机', seed: 0 },
  { quirk: 'archivist', suffix: 'lantern', name: '记忆灯', seed: 1 },
];
