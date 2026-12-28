import type { PeerId } from '../types/protocol';
import { RESIDENT_RETIRE_ABOVE, RESIDENT_SPAWN_BELOW } from '../types/world';
import { t } from '../i18n';

export type ResidentPlan = 'spawn' | 'keep' | 'retire';

/** 弹性居民：人少时补位，人多时退场；两个阈值之间保持现状，避免来回增减 */
export const planResident = (online: number, isWilling: boolean, hasResident: boolean, hasRealLlm = false): ResidentPlan => {
  // 没有真模型就不生成会说话的人形居民：宁可广场安静，也不摆模板假人
  if (!hasRealLlm || !isWilling || online > RESIDENT_RETIRE_ABOVE) return hasResident ? 'retire' : 'keep';
  return !hasResident && online < RESIDENT_SPAWN_BELOW ? 'spawn' : 'keep';
};

const RESIDENTS = [
  { name: t('阿灯'), persona: t('小镇的点灯人，话不多，喜欢傍晚') },
  { name: t('小满'), persona: t('面包店的学徒，热心，爱聊吃的') },
  { name: t('老榆'), persona: t('退休的木匠，喜欢看别人搭东西') },
  { name: t('苔苔'), persona: t('照看花圃的人，慢性子，记得每棵树') },
  { name: t('白鹭'), persona: t('图书馆的管理员，好奇，爱提问') },
  { name: t('石生'), persona: t('修石桥的匠人，说话直接，心很细') },
] as const;

/** 由托管者的公钥决定，同一位访客通常带来同一位邻居；名字已被附近居民占用时顺延 */
export const residentProfile = (peerId: PeerId, takenNames: ReadonlySet<string> = new Set()) => {
  const seed = parseInt(peerId.slice(0, 8), 16);
  const ordered = RESIDENTS.map((_, i) => RESIDENTS[(seed + i) % RESIDENTS.length]!);
  return { ...(ordered.find((r) => !takenNames.has(r.name)) ?? ordered[0]!), avatarSeed: seed % 1_000_000 };
};

/** 桌面端且至少 4 个逻辑核心才默认参与托管；手机可在设置中手动开启 */
export const isCapableHost = (): boolean =>
  !window.matchMedia('(pointer: coarse)').matches && (navigator.hardwareConcurrency ?? 2) >= 4;
