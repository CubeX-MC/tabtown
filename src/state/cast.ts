import { MAX_NAME_LENGTH } from '../types/world';
import { MBTI, type Mbti } from './looks';

/**
 * 接上的模型来扮演谁，由主人决定，只存在本机：
 * resident 另外扮演一位临时居民；self 操作主人自己的角色；both 两者都要；none 都不扮演。
 */
export const CAST_ROLES = ['resident', 'self', 'both', 'none'] as const;
export type CastRole = (typeof CAST_ROLES)[number];
export interface Casting {
  role: CastRole;
  /** 临时居民的名字、人设与形象；留空就用镇上现成的 */
  name: string;
  persona: string;
  look: Mbti | null;
}
export const MAX_PERSONA_LENGTH = 200;
const KEY = 'tabtown-cast';

export const castsResident = ({ role }: Pick<Casting, 'role'>): boolean => role === 'resident' || role === 'both';
export const castsSelf = ({ role }: Pick<Casting, 'role'>): boolean => role === 'self' || role === 'both';

const textOf = (value: unknown, max: number): string => (typeof value === 'string' ? value.replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, max) : '');
/** 本地存储可能被改过或来自旧版本，逐项校验 */
export const cleanCasting = (raw: unknown, fallback: CastRole): Casting => {
  const { role, name, persona, look } = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  return {
    role: CAST_ROLES.find((r) => r === role) ?? fallback,
    name: textOf(name, MAX_NAME_LENGTH),
    persona: textOf(persona, MAX_PERSONA_LENGTH),
    look: MBTI.find((type) => type === look) ?? null,
  };
};
export const loadCasting = (fallback: CastRole): Casting => {
  try {
    return cleanCasting(JSON.parse(localStorage.getItem(KEY) ?? 'null'), fallback);
  } catch {
    return cleanCasting(null, fallback);
  }
};
export const saveCasting = (casting: Casting): void => {
  try { localStorage.setItem(KEY, JSON.stringify(casting)); } catch { /* 隐私模式下只在本次有效 */ }
};
