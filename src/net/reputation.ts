import type { PeerId, ServiceKind } from '../types/protocol';

/**
 * 本地信誉引擎：谁受益、谁签字。没有全网统一分数，每个人只相信自己信任网络内的回执。
 *
 * 签发者权重（以“我”的视角）：
 *   我自己，或我信任的人（手动信任，或替我推理过）        1
 *   被我信任的人信任过的人                              0.5
 *   在场足够久、未被拉黑的陌生人                         0.25，且所有陌生人合计封顶 1 分
 *   刚出现的陌生人、与受益方互签回执的陌生人、被拉黑者       0
 * 陌生人封顶值低于灯塔门槛，因此刷小号永远无法造出灯塔。
 * 做种回执只计分、不建立信任：数据可以自造，若因此就信任对方，刷分成本会过低。
 * 评价“我自己”时，只有我确实服务过的对象才计分。
 */
const TRUSTED = 1;
const ONE_HOP = 0.5;
const STRANGER = 0.25;
const STRANGER_TOTAL_CAP = 1;
const STRANGER_MIN_PRESENCE_MS = 3 * 60_000;
const MAX_PER_VOUCHER = 3;
const TTL_MS = 30 * 24 * 3_600_000;
const MAX_VOUCHES = 1_000;
const MAX_SERVED = 500;
export const LIGHTHOUSE_SCORE = 3;
const LIGHTHOUSE_MIN_VOUCHERS = 2;

export interface Vouch {
  voucher: PeerId;
  provider: PeerId;
  kind: ServiceKind;
  seq: number;
  at: number;
}

export interface ReputationState {
  vouches: Vouch[];
  trusted: PeerId[];
  served: [PeerId, number][];
}

export interface ReputationDeps {
  self: PeerId;
  isMuted: (id: PeerId) => boolean;
  /** 与我直连了多久；未连接为 0 */
  presenceMs: (id: PeerId) => number;
  now?: () => number;
}

export interface Standing {
  score: number;
  isLighthouse: boolean;
}

export const createReputation = (deps: ReputationDeps, initial: Partial<ReputationState> = {}) => {
  const { self, isMuted, presenceMs, now = Date.now } = deps;
  const isFresh = (v: Vouch) => now() - v.at < TTL_MS;
  let vouches = (initial.vouches ?? []).filter(isFresh);
  const trusted = new Set<PeerId>(initial.trusted ?? []);
  const served = new Map<PeerId, number>(initial.served ?? []);

  const buildsTrust = (v: Vouch) => v.kind !== 'chunk_seed';
  const isTrusted = (id: PeerId) =>
    id === self || (!isMuted(id) && (trusted.has(id) || vouches.some((v) => v.voucher === self && v.provider === id && buildsTrust(v))));

  /** 一次遍历得出信任圈与一跳邻居，避免对每位签发者重复扫描 */
  const circles = () => {
    const inner = new Set<PeerId>([self, ...trusted, ...vouches.filter((v) => v.voucher === self && buildsTrust(v)).map((v) => v.provider)]);
    for (const id of inner) if (id !== self && isMuted(id)) inner.delete(id);
    const oneHop = new Set(vouches.filter((v) => v.voucher !== self && inner.has(v.voucher) && buildsTrust(v)).map((v) => v.provider));
    return { inner, oneHop };
  };

  const standing = (provider: PeerId): Standing => {
    if (isMuted(provider)) return { score: 0, isLighthouse: false };
    const counts = new Map<PeerId, number>();
    for (const v of vouches) {
      if (v.provider === provider && isFresh(v)) counts.set(v.voucher, (counts.get(v.voucher) ?? 0) + 1);
    }
    const { inner, oneHop } = circles();
    const thanked = new Set(vouches.filter((v) => v.voucher === provider).map((v) => v.provider));
    const weightOf = (voucher: PeerId): number => {
      if (isMuted(voucher)) return 0;
      if (inner.has(voucher)) return TRUSTED;
      if (oneHop.has(voucher)) return ONE_HOP;
      return !thanked.has(voucher) && presenceMs(voucher) >= STRANGER_MIN_PRESENCE_MS ? STRANGER : 0;
    };
    let known = 0;
    let strangers = 0;
    let vouchers = 0;
    for (const [voucher, count] of counts) {
      const isMine = provider === self;
      const weight = isMine ? Number(!isMuted(voucher)) : weightOf(voucher);
      const points = weight * Math.min(count, MAX_PER_VOUCHER, isMine ? (served.get(voucher) ?? 0) : Infinity);
      if (points > 0) vouchers += 1;
      if (weight === STRANGER) strangers += points;
      else known += points;
    }
    const score = known + Math.min(strangers, STRANGER_TOTAL_CAP);
    return { score, isLighthouse: score >= LIGHTHOUSE_SCORE && vouchers >= LIGHTHOUSE_MIN_VOUCHERS };
  };

  return {
    /** 同一签名序号只计一次；自己给自己签的回执无效 */
    record: (vouch: Vouch): boolean => {
      const isDuplicate = vouches.some((v) => v.voucher === vouch.voucher && v.seq === vouch.seq);
      if (vouch.voucher === vouch.provider || isDuplicate) return false;
      vouches = [...vouches.filter(isFresh), vouch].slice(-MAX_VOUCHES);
      return true;
    },
    /** 记录我确实为谁提供过服务，用于核对收到的回执 */
    noteServed: (id: PeerId) => {
      served.set(id, (served.get(id) ?? 0) + 1);
      if (served.size > MAX_SERVED) served.delete(served.keys().next().value!);
    },
    setTrusted: (id: PeerId, value: boolean) => void (value ? trusted.add(id) : trusted.delete(id)),
    isTrusted,
    isPinned: (id: PeerId) => trusted.has(id),
    pinned: (): PeerId[] => [...trusted],
    standing,
    snapshot: (): ReputationState => ({ vouches, trusted: [...trusted], served: [...served] }),
  };
};

export type Reputation = ReturnType<typeof createReputation>;
