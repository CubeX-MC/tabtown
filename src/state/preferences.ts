import { isPeerId } from '../crypto/signing';

/**
 * 对他人的个人态度（拉黑、信任、订阅权重），带修改时间。
 * 两台设备合并时逐项取较新的一方，因此“解除拉黑”也能同步过去，不会被旧名单复活。
 */
export type PreferenceKind = 'mute' | 'trust' | 'follow';
export type PreferenceKey = `${PreferenceKind}:${string}`;
export type Preferences = Readonly<Record<string, readonly [value: number, at: number]>>;
export interface PreferenceChange {
  kind: PreferenceKind;
  peerId: string;
  value: number;
}

const KINDS: readonly string[] = ['mute', 'trust', 'follow'];
const MAX_ENTRIES = 1_500;
const MAX_AHEAD_MS = 24 * 3_600_000;

const parseKey = (key: string): Omit<PreferenceChange, 'value'> | null => {
  const [kind = '', peerId = ''] = key.split(':');
  return KINDS.includes(kind) && isPeerId(peerId) ? { kind: kind as PreferenceKind, peerId } : null;
};

/** 丢弃形状不对的条目；at 离谱超前的也丢弃，否则之后再也改不动 */
export const sanitizePreferences = (raw: unknown, now: number): Preferences =>
  Object.fromEntries(
    Object.entries((raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>).filter(([key, entry]) => {
      if (!parseKey(key) || !Array.isArray(entry)) return false;
      const [value, at] = entry as unknown[];
      return typeof value === 'number' && value >= 0 && value <= 1 && Number.isSafeInteger(at) && (at as number) <= now + MAX_AHEAD_MS;
    }).slice(0, MAX_ENTRIES),
  ) as Preferences;

export const withPreference = (prefs: Preferences, { kind, peerId, value }: PreferenceChange, now: number): Preferences => {
  const key: PreferenceKey = `${kind}:${peerId}`;
  return { ...prefs, [key]: [value, Math.max(now, (prefs[key]?.[1] ?? 0) + 1)] };
};

export const mergePreferences = (mine: Preferences, theirs: Preferences): { merged: Preferences; changes: PreferenceChange[] } => {
  const newer = Object.entries(theirs).filter(([key, [, at]]) => at > (mine[key]?.[1] ?? 0));
  const changes = newer
    .filter(([key, [value]]) => value !== (mine[key]?.[0] ?? 0))
    .map(([key, [value]]) => ({ ...parseKey(key)!, value }));
  return { merged: { ...mine, ...Object.fromEntries(newer) }, changes };
};

/** 旧版本没有记录修改时间：视为很早以前的决定，遇到任何新决定都让步 */
export const seedPreferences = (prefs: Preferences, existing: readonly PreferenceChange[]): Preferences =>
  existing.reduce<Preferences>((acc, c) => (acc[`${c.kind}:${c.peerId}`] ? acc : { ...acc, [`${c.kind}:${c.peerId}`]: [c.value, 1] }), prefs);
