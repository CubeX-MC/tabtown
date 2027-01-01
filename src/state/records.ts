import { isEnvelopeShape, verifyEnvelope } from '../crypto/signing';
import type { PeerId, PlacedProp, SignedEnvelope } from '../types/protocol';
import { BUILDS_PER_MINUTE, LIGHTHOUSE_BUILD_QUOTA, MAX_PROPS_PER_CHUNK } from '../types/world';

/**
 * CRDT 里的每条记录都自带作者签名。数据可能经由任意节点转手，
 * 因此信任的是记录上的签名，而不是“谁把它发给了我”。
 */
const SLICE_MS = 6;
const BUILD_WINDOW_MS = 60_000;
const MAX_FUTURE_MS = 10 * 60_000;

/** 未来时间的记录会永远排在最前并挤掉他人内容，一律视为无效 */
export const isFromFuture = (createdAt: number, now = Date.now()): boolean => createdAt > now + MAX_FUTURE_MS;

/** 验签较慢（毫秒级），按时间片在空隙中完成，冷启动载入数百条记录也不会卡住渲染。 */
export const createRecordVerifier = (
  onProgress: (verified: readonly SignedEnvelope<unknown>[]) => void,
  onInvalid?: (env: SignedEnvelope<unknown>) => void,
) => {
  const verdicts = new WeakMap<object, boolean>();
  const queued = new WeakSet<object>();
  let queue: SignedEnvelope<unknown>[] = [];
  let completed: SignedEnvelope<unknown>[] = [];
  let isRunning = false;

  const drain = () => {
    const start = performance.now();
    let done = 0;
    while (done < queue.length && performance.now() - start < SLICE_MS) {
      const env = queue[done]!;
      const isValid = verifyEnvelope(env);
      verdicts.set(env, isValid);
      completed.push(env);
      if (!isValid) onInvalid?.(env);
      done += 1;
    }
    queue = queue.slice(done);
    if (queue.length) setTimeout(drain, 0);
    else {
      isRunning = false;
      const done = completed;
      completed = [];
      onProgress(done);
    }
  };

  return {
    /** true/false 为结论，undefined 表示已排队等待验签 */
    check: (env: SignedEnvelope<unknown>): boolean | undefined => {
      const known = verdicts.get(env);
      if (known !== undefined) return known;
      if (!queued.has(env)) {
        queued.add(env);
        queue.push(env);
      }
      if (!isRunning) {
        isRunning = true;
        setTimeout(drain, 0);
      }
      return undefined;
    },
    /** 自己刚签的记录无需再验 */
    trust: (env: SignedEnvelope<unknown>) => void verdicts.set(env, true),
  };
};

export type RecordVerifier = ReturnType<typeof createRecordVerifier>;

export const readRecords = <T extends { id: string; createdAt: number }>(
  entries: Iterable<[string, unknown]>,
  isShape: (value: unknown) => value is T,
  authorOf: (record: T) => PeerId,
  verifier: RecordVerifier,
): T[] => {
  const records: T[] = [];
  for (const [key, env] of entries) {
    if (!isEnvelopeShape(env) || !isShape(env.payload)) continue;
    const { payload } = env;
    if (payload.id !== key || authorOf(payload) !== env.senderPeerId || isFromFuture(payload.createdAt)) continue;
    if (verifier.check(env) === true) records.push(payload);
  }
  return records;
};

/**
 * Reads signed CRDT entries whose mutable updates or witness reports may be signed
 * by any authenticated peer (e.g. shared containers or incident evidence).
 */
export const readSignedRecords = <T extends { id: string }>(
  entries: Iterable<[string, unknown]>,
  isShape: (value: unknown) => value is T,
  timestampOf: (record: T) => number,
  verifier: RecordVerifier,
): T[] => {
  const records: T[] = [];
  for (const [key, env] of entries) {
    if (!isEnvelopeShape(env) || !isShape(env.payload)) continue;
    const { payload } = env;
    if (payload.id !== key || isFromFuture(timestampOf(payload))) continue;
    if (verifier.check(env) === true) records.push(payload);
  }
  return records;
};

/**
 * 建造限频是纯函数规则：同一作者任意 60 秒内超过上限、或单区块超过硬上限的摆件会被忽略。
 * 普通访客的 5 个配额取决于各人本地的信誉视图，无法全网一致，因此只由建造者自己的客户端执行。
 * 所有客户端对同一份数据得出相同结论，无需协商。
 */
export const enforceBuildLimits = (props: readonly PlacedProp[]): PlacedProp[] => {
  const history = new Map<PeerId, number[]>();
  const totals = new Map<PeerId, number>();
  return [...props]
    .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1))
    .filter(({ creatorPeerId, createdAt }) => {
      const recent = (history.get(creatorPeerId) ?? []).filter((t) => createdAt - t < BUILD_WINDOW_MS);
      const total = totals.get(creatorPeerId) ?? 0;
      if (recent.length >= BUILDS_PER_MINUTE || total >= LIGHTHOUSE_BUILD_QUOTA) return false;
      totals.set(creatorPeerId, total + 1);
      history.set(creatorPeerId, [...recent, createdAt]);
      return true;
    })
    .slice(0, MAX_PROPS_PER_CHUNK);
};
