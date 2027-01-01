import { t } from '../i18n';

/**
 * P3-1: seed NPC names are generated in one language but broadcast through the
 * wire actor record. Display surfaces resolve both the Chinese and English
 * variants back to a single `t()` key so an English UI never shows Chinese NPC
 * names (and a Chinese UI never shows the English broadcast name).
 *
 * Player-chosen custom names are not in this table and pass through untouched.
 */
const NPC_NAME_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['阿灯', 'Wick'],
  ['小满', 'Clover'],
  ['老榆', 'Old Elm'],
  ['苔苔', 'Moss'],
  ['白鹭', 'Egret'],
  ['石生', 'Flint'],
  ['整理机', 'Tidier'],
  ['记忆灯', 'Memory Lantern'],
];

const npcKeys = new Map<string, string>();
for (const [zh, en] of NPC_NAME_PAIRS) {
  npcKeys.set(zh, zh);
  npcKeys.set(en, zh);
  npcKeys.set(t(zh), zh);
}

/** Display-only localized actor name; custom player names and unknown names stay as-is. */
export const actorDisplayName = (name: string): string => {
  const key = npcKeys.get(name.trim());
  return key ? t(key) : name;
};
