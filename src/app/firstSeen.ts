import { kvGet, kvSet } from '../crypto/idb';
import type { PeerId } from '../types/protocol';

/** 新人宽限期从第一次见面算起，落盘保存，重连或刷新页面都不会重新计时 */
const KEY = 'first-seen-peers';
const MAX_ENTRIES = 500;

export const createFirstSeen = (self: PeerId) => {
  const seen = new Map<PeerId, number>([[self, Date.now()]]);
  let isLoaded = false;
  const save = () => {
    if (!isLoaded) return; // 读到旧值之前不写，免得用本次的时间盖掉它
    kvSet(KEY, [...seen].slice(-MAX_ENTRIES)).catch((err: unknown) => console.warn('[metabolism] 保存失败', err));
  };
  kvGet<[PeerId, number][]>(KEY).then((stored) => {
    for (const [id, at] of Array.isArray(stored) ? stored : []) seen.set(id, Math.min(at, seen.get(id) ?? at));
    isLoaded = true;
    save();
  }, (err: unknown) => console.warn('[metabolism] 读取失败', err));
  return {
    of: (id: PeerId, now: number): number => {
      const known = seen.get(id);
      if (known !== undefined) return known;
      seen.set(id, now);
      save();
      return now;
    },
  };
};
