import type { ActorKind, PeerId } from '../types/protocol';
import type { TuringCard } from './turingGame';
import { t } from '../i18n';

/**
 * 图灵摊位的真题：只收发言者自己选择“可匿名出题”的公开发言。
 * 只在内存里，关掉页面就没了；不写进共享文档，也不再转发给别人。
 */
const MAX_POOL = 60;
const MIN_CHARS = 6;
const MAX_CHARS = 80;
const SOURCE = t('镇上真实发言 · 说话者同意匿名出题 · 身份由对方客户端自报，无法核实');

export interface QuizLine {
  id: string;
  peerId: PeerId;
  kind: ActorKind;
  text: string;
  /** 在场角色的名字，出题前要从原话里抹掉 */
  names: readonly string[];
}
interface PooledCard { peerId: PeerId; card: TuringCard }

const anonymize = (text: string, names: readonly string[]): string =>
  [...names].filter((n) => n.length > 1).sort((a, b) => b.length - a.length).reduce((masked, name) => masked.replaceAll(name, t('某人')), text).trim();

export const createQuizPool = () => {
  let pool: PooledCard[] = [];
  return {
    offer: ({ id, peerId, kind, text, names }: QuizLine): boolean => {
      const clue = anonymize(text, names);
      const length = [...clue].length;
      if (length < MIN_CHARS || length > MAX_CHARS || pool.some((p) => p.card.clue === clue)) return false;
      const isHuman = kind === 'human';
      const card: TuringCard = {
        id: `live-${id}`, kind: 'speech', clue, truth: isHuman ? 'human' : 'ai', source: SOURCE,
        tell: isHuman ? t('这是一位访客亲手打的字。') : t('这句由接了模型的居民或分身说出。'),
      };
      pool = [...pool, { peerId, card }].slice(-MAX_POOL);
      return true;
    },
    /** 拉黑某人后，他的发言不再出现在题目里 */
    cards: (isHidden: (id: PeerId) => boolean): TuringCard[] => pool.filter((p) => !isHidden(p.peerId)).map((p) => p.card),
  };
};
export type QuizPool = ReturnType<typeof createQuizPool>;
