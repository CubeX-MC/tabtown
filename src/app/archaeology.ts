import type { AuthedLink } from '../net/transport';
import { actorIdFor } from '../net/validator';
import { actors, type ActorRuntime } from '../state/actors';
import { pushRipple } from '../state/ripples';
import { showToast } from '../state/useTownStore';
import type { ChunkDigest, ChunkKey, PeerId } from '../types/protocol';
import { TOWN_CHUNK } from './builder';
import { t } from '../i18n';

/** 同一位旅人的捷报间隔，防止反复灌入摘要刷屏 */
const COOLDOWN_MS = 60_000;

export interface ArchaeologyDeps {
  self: ActorRuntime;
  current: () => ChunkKey;
  /** 背包中濒危遗迹的数量 */
  carriedRuins: () => number;
  hasNeighbors: () => boolean;
}

/** 考古捷报：旅人把边缘区块“虚影期”遗迹的摘要带回中心广场 */
export const createArchaeology = ({ self, current, carriedRuins, hasNeighbors }: ArchaeologyDeps) => {
  const reportedAt = new Map<PeerId | 'me', number>();
  const isCooling = (who: PeerId | 'me') => Date.now() - (reportedAt.get(who) ?? -Infinity) < COOLDOWN_MS;
  const herald = (who: PeerId | 'me', at: { x: number; z: number }, text: string) => {
    reportedAt.set(who, Date.now());
    pushRipple(at.x, at.z, { isGolden: true });
    showToast(text);
  };
  return {
    onRuins: (link: AuthedLink, { chunk, ruinCount }: ChunkDigest) => {
      if (current() !== TOWN_CHUNK || link.chunk !== TOWN_CHUNK || chunk === TOWN_CHUNK || isCooling(link.peerId)) return;
      const carrier = actors.get(actorIdFor(link.peerId, 'self', link.device));
      herald(link.peerId, carrier?.pos ?? self.pos, t('考古捷报：{0} 从 ({1}) 带回了 {2} 处濒危遗迹的消息', carrier?.name ?? t('一位旅人'), chunk.replace('_', ', '), ruinCount));
    },
    /** 自己带着消息回到广场，且确实有人听见 */
    onReturn: () => {
      const count = carriedRuins();
      if (current() !== TOWN_CHUNK || !count || !hasNeighbors() || isCooling('me')) return;
      herald('me', self.pos, t('考古捷报：你带回了 {0} 处濒危遗迹的消息，邻居们都听见了', count));
    },
  };
};
