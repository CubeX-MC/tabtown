import { kvGet, kvSet } from '../crypto/idb';
import { isStartupWriteClosed } from '../crypto/writeGate';
import type { Transport } from '../net/transport';
import { isOpposed } from '../net/policy';
import type { Reputation } from '../net/reputation';
import { createTrustNetwork } from '../net/trust';
import { actors } from '../state/actors';
import { useTownStore, type PeerRow } from '../state/useTownStore';
import type { ChunkKey, PeerId } from '../types/protocol';
import { isPeerId } from '../crypto/signing';
import { t } from '../i18n';

const MUTED_KEY = 'muted-peers';
const NAMES_KEY = 'muted-names';

export interface StoredMutes {
  ids: PeerId[];
  names: Record<PeerId, string>;
}

export const loadMutes = async (): Promise<StoredMutes> => {
  const [ids, names] = await Promise.all([kvGet<unknown>(MUTED_KEY), kvGet<Record<PeerId, string>>(NAMES_KEY)]);
  return { ids: Array.isArray(ids) ? ids.filter(isPeerId) : [], names: names ?? {} };
};

export interface SocialDeps {
  peerId: PeerId;
  transport: () => Transport;
  currentChunk: () => ChunkKey;
  reputation: () => Reputation;
  /** 订阅名单对此人的意见，-1 到 1 */
  opinion: (id: PeerId) => number;
}

/** 信任网络的运行时：本地拉黑名单、投票广播、共识折叠与名单订阅。 */
export const createSocial = (stored: StoredMutes, { peerId, transport, currentChunk, reputation, opinion }: SocialDeps) => {
  const trust = createTrustNetwork(stored.ids);
  const names = new Map<PeerId, string>(Object.entries(stored.names));

  /** 一人一票：同一身份的多台设备只计一次，也不含自己 */
  const activePeers = (): PeerId[] =>
    [...new Set(transport().links().filter((l) => l.chunk === currentChunk()).map((l) => l.peerId))].filter((id) => id !== peerId);
  const isListed = (id: PeerId): boolean => isOpposed(opinion(id)) && !reputation().isTrusted(id);
  const nameOf = (id: PeerId): string =>
    [...actors.values()].find((a) => a.ownerPeerId === id && a.id.endsWith(':self'))?.name ?? names.get(id) ?? t('未知居民');
  const isHidden = (id: PeerId): boolean => trust.isHidden(id, activePeers(), useTownStore.getState().useConsensus, isListed(id));

  const persist = () => {
    if (isStartupWriteClosed('mutes')) return;
    const ids = trust.mutedList();
    Promise.all([kvSet(MUTED_KEY, ids), kvSet(NAMES_KEY, Object.fromEntries(ids.map((id) => [id, nameOf(id)])))])
      .catch((err: unknown) => console.warn('[trust] 拉黑名单保存失败', err));
  };

  return {
    nameOf,
    isMuted: trust.isMuted,
    mutedList: trust.mutedList,
    isHidden,
    recordSignal: (voter: PeerId, target: PeerId, isMuted: boolean) => {
      if (!trust.isMuted(voter)) trust.recordSignal(voter, target, isMuted);
    },
    setMuted: (id: PeerId, isMuted: boolean) => {
      names.set(id, nameOf(id));
      trust.setMuted(id, isMuted);
      persist();
      transport().broadcast({ type: 'mute_signal', targetPeerId: id, muted: isMuted }, (l) => l.peerId !== id);
    },
    /** 新邻居到来时补发自己的投票，使共识不依赖在线先后 */
    shareVotes: (send: (target: PeerId) => void) => trust.mutedList().slice(0, 20).forEach(send),
    rows: (): PeerRow[] => {
      const active = activePeers();
      const links = [...new Map(transport().links().filter((l) => l.peerId !== peerId).map((l) => [l.peerId, l])).values()];
      const offline = trust.mutedList().filter((id) => !links.some((l) => l.peerId === id));
      return [...links.map((l) => ({ id: l.peerId, chunk: l.chunk })), ...offline.map((id) => ({ id, chunk: currentChunk() }))]
        .map(({ id, chunk }) => {
          const { votes, eligible, isFlagged } = trust.consensus(id, active);
          return { peerId: id, name: nameOf(id), chunk, isMuted: trust.isMuted(id), isFlagged, isHidden: isHidden(id), votes, eligible,
            ...reputation().standing(id), isTrusted: reputation().isTrusted(id), isPinned: reputation().isPinned(id), isListed: isListed(id) };
        });
    },
  };
};
