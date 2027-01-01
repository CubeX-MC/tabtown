import { kvGet, kvSet } from '../crypto/idb';
import { isStartupWriteClosed } from '../crypto/writeGate';
import { isServeMode, opinionOf, priorityFor, type Requester, type ServeMode, type Subscription, type TrustList } from '../net/policy';
import type { AuthedLink, Transport } from '../net/transport';
import { MAX_TRUST_ENTRIES } from '../net/validator';
import { patchTown, type TrustListRow } from '../state/useTownStore';
import type { CreditTag, LinkPayload, PeerId, SignedEnvelope, TrustListEntry } from '../types/protocol';

/** 自愿的信任委托：谁愿意公开名单、谁愿意参考谁，全由各人决定；没有默认订阅，也没有中心名单。 */
const STORE_KEY = 'delegation';
const MAX_HEARD = 50;
const MAX_FOLLOWED = 50;
const MAX_CREDITS = 100;

export interface StoredDelegation {
  mode: ServeMode;
  isPublishing: boolean;
  follows: [PeerId, Subscription][];
  /** 我对别人履约的评价 */
  credits?: [PeerId, Credit][];
}

export interface Credit {
  tag: CreditTag;
  refDisputeId?: string;
}

export const loadDelegation = async (): Promise<StoredDelegation> => {
  const stored = await kvGet<Partial<StoredDelegation>>(STORE_KEY);
  return {
    mode: isServeMode(stored?.mode) ? stored.mode : 'mutual',
    isPublishing: stored?.isPublishing === true,
    follows: Array.isArray(stored?.follows) ? stored.follows : [],
    credits: Array.isArray(stored?.credits) ? stored.credits : [],
  };
};

export interface DelegationDeps {
  peerId: PeerId;
  transport: () => Transport;
  displayName: () => string;
  /** 我自己的名单：信任与拉黑 */
  stances: () => { trusted: readonly PeerId[]; muted: readonly PeerId[] };
}

export const createDelegation = (stored: StoredDelegation, deps: DelegationDeps) => {
  let { mode, isPublishing } = stored;
  const follows = new Map<PeerId, Subscription>(stored.follows);
  const heard = new Map<PeerId, TrustList>();
  const credits = new Map<PeerId, Credit>(stored.credits);

  const rows = (): TrustListRow[] =>
    [...new Set([...follows.keys(), ...heard.keys()])].map((peerId) => {
      const list = heard.get(peerId) ?? follows.get(peerId)?.list ?? null;
      const { weight = 0 } = follows.get(peerId) ?? {};
      return { peerId, name: list?.name ?? peerId.slice(0, 8), count: list?.entries.length ?? 0, weight, isKnown: list !== null };
    });
  const sync = () => patchTown({ serveMode: mode, isPublishingTrust: isPublishing, trustLists: rows(), credits: Object.fromEntries([...credits].map(([id, c]) => [id, c.tag])) });
  const save = () => {
    sync();
    if (isStartupWriteClosed('delegation')) return;
    const state: StoredDelegation = { mode, isPublishing, follows: [...follows], credits: [...credits] };
    kvSet(STORE_KEY, state).catch((err: unknown) => console.warn('[delegation] 保存失败', err));
  };

  const ownList = (): Extract<LinkPayload, { type: 'trust_list' }> => {
    const { trusted, muted } = deps.stances();
    const entries: TrustListEntry[] = [
      ...muted.map((target) => ({ target, stance: -1 as const })),
      ...[...credits].filter(([id]) => !muted.includes(id)).map(([target, c]) => ({ target, stance: c.tag === 'reliable' ? 1 as const : -1 as const, ...c })),
      ...trusted.filter((id) => !muted.includes(id) && !credits.has(id)).map((target) => ({ target, stance: 1 as const })),
    ];
    return { type: 'trust_list', name: deps.displayName(), entries: isPublishing ? entries.slice(0, MAX_TRUST_ENTRIES) : [] };
  };
  const publish = () => void deps.transport().broadcast(ownList());

  /** 含履约评价的总体意见：我自己的评价作数，否则看订阅的名单 */
  const creditOf = (target: PeerId): number => {
    const own = credits.get(target);
    if (target === deps.peerId) return 0;
    return own ? (own.tag === 'reliable' ? 1 : -1) : opinionOf(target, follows.values(), Date.now(), 'all');
  };

  sync();
  return {
    creditOf,
    /** 某位持有人公开名单里信任的人；对方没公开名单就是空的 */
    trustedBy: (holder: PeerId): Set<PeerId> =>
      new Set(((heard.get(holder) ?? follows.get(holder)?.list)?.entries ?? []).filter((e) => e.stance === 1).map((e) => e.target)),
    /** 记下某人守约或失信；null 为撤回 */
    setCredit: (target: PeerId, tag: CreditTag | null, refDisputeId?: string) => {
      if (target === deps.peerId) return;
      credits.delete(target);
      if (tag) credits.set(target, { tag, ...(refDisputeId && { refDisputeId }) });
      if (credits.size > MAX_CREDITS) credits.delete(credits.keys().next().value!);
      save();
      if (isPublishing) publish();
    },
    opinion: (target: PeerId): number => (target === deps.peerId ? 0 : opinionOf(target, follows.values(), Date.now())),
    priority: (requester: Requester): number | null => priorityFor(mode, requester),
    share: (link: AuthedLink) => {
      if (isPublishing) deps.transport().send(link, ownList());
    },
    /** 我的名单有变时通知已连接的邻居 */
    republish: () => {
      if (isPublishing) publish();
    },
    onList: ({ payload, senderPeerId, timestamp }: SignedEnvelope<LinkPayload>) => {
      if (payload.type !== 'trust_list' || senderPeerId === deps.peerId) return;
      const followed = follows.get(senderPeerId);
      const known = heard.get(senderPeerId) ?? followed?.list;
      if (known && known.at >= timestamp) return;
      const list: TrustList = { name: payload.name, entries: payload.entries.map(({ target, stance, tag, refDisputeId }) => ({ target, stance, ...(tag && { tag }), ...(refDisputeId && { refDisputeId }) })), at: timestamp };
      heard.delete(senderPeerId);
      if (list.entries.length) heard.set(senderPeerId, list);
      if (heard.size > MAX_HEARD) heard.delete(heard.keys().next().value!);
      if (!followed) return sync();
      follows.set(senderPeerId, { ...followed, list });
      save();
    },
    /** 权重 0 即取消订阅 */
    follow: (publisher: PeerId, weight: number) => {
      if (publisher === deps.peerId) return;
      if (weight <= 0) follows.delete(publisher);
      else if (follows.has(publisher) || follows.size < MAX_FOLLOWED) {
        follows.set(publisher, { weight: Math.min(1, weight), list: heard.get(publisher) ?? follows.get(publisher)?.list ?? null });
      }
      save();
    },
    setMode: (next: ServeMode) => {
      mode = next;
      save();
    },
    setPublishing: (next: boolean) => {
      isPublishing = next;
      save();
      publish(); // 关闭时发出空名单，请订阅者撤下
    },
  };
};
