/**
 * 广场图灵摊位（纯逻辑，无渲染/UI/网络）。
 *
 * 诚实原则：镇上已砍掉 Tier 0 假 NPC——没有真模型就不生成居民、
 * 不拿模板闲聊冒充真人。题目有两个来源，揭晓时逐题标注：
 * 下面这份预置示例题库，以及镇上的人自己同意匿名出题的发言
 * （见 quizPool.ts）。想猜眼前某个人的身份，用点开名片的「图灵直觉」。
 */
import { t } from '../i18n';

export type TuringTruth = 'human' | 'ai';
export type TuringClueKind = 'speech' | 'behavior';

export interface TuringCard {
  id: string;
  kind: TuringClueKind;
  /** 匿名线索：一段发言，或一段行为描述 */
  clue: string;
  truth: TuringTruth;
  /** 揭晓时展示的诚实来源标注 */
  source: string;
  /** 判读要点：这条线索为什么偏向这一边 */
  tell: string;
}

const HUMAN_SOURCE = t('预置题库 · 真人手写示例（非镇上访客原话）');
const SCRIPT_SOURCE = t('预置题库 · 脚本模板示例句');
const AI_SOURCE = t('预置题库 · AI 常见句式示例');
const HUMAN_BEHAVIOR_SOURCE = t('预置题库 · 真人行为示例（非真实访客记录）');
const SCRIPT_BEHAVIOR_SOURCE = t('预置题库 · 脚本行为示例（非真实访客记录）');

export const TURING_CARDS: readonly TuringCard[] = [
  { id: 'h-speech-wall', kind: 'speech', truth: 'human', source: HUMAN_SOURCE,
    clue: t('刚把像素墙画歪了……算了歪着也挺好看，别帮我改啊'),
    tell: t('自曝具体失误还不在乎，模板句不会主动给自己拆台。') },
  { id: 'h-speech-bench', kind: 'speech', truth: 'human', source: HUMAN_SOURCE,
    clue: t('谁把长椅挪到喷泉边了？我昨天坐那儿晒太阳的位置没了'),
    tell: t('带私人记忆和具体诉求，是冲着某件小事来的。') },
  { id: 'h-speech-cat', kind: 'speech', truth: 'human', source: HUMAN_SOURCE,
    clue: t('打字打一半猫踩键盘了，刚才那串乱码不是我发的'),
    tell: t('解释屏幕外的意外，脚本没有屏幕外。') },
  { id: 'h-speech-street', kind: 'speech', truth: 'human', source: HUMAN_SOURCE,
    clue: t('这镇子晚上灯一亮还挺像我老家那条街，就是没卖烤串的'),
    tell: t('联想跳到个人经历，落点还很具体（烤串）。') },
  { id: 'h-behavior-board', kind: 'behavior', truth: 'human', source: HUMAN_BEHAVIOR_SOURCE,
    clue: t('在公告板前站了两分钟，删删改改，最后只贴了三个字：「来啦。」'),
    tell: t('犹豫、删改、最后只剩三个字——决策过程留下了痕迹。') },
  { id: 'h-behavior-forgot', kind: 'behavior', truth: 'human', source: HUMAN_BEHAVIOR_SOURCE,
    clue: t('走两步停一下，绕着喷泉走了半圈又折回去，好像忘了拿什么东西'),
    tell: t('路线不连贯，像是中途想起别的事。') },
  { id: 'h-behavior-wave', kind: 'behavior', truth: 'human', source: HUMAN_BEHAVIOR_SOURCE,
    clue: t('对着空长椅招了招手，反应过来没人，自己先笑了'),
    tell: t('认错人还会自嘲，脚本只会执行招手动作。') },
  { id: 'h-behavior-rain', kind: 'behavior', truth: 'human', source: HUMAN_BEHAVIOR_SOURCE,
    clue: t('下雨了先跑去屋檐下，又跑回来把自己摆的盆栽往里挪了挪'),
    tell: t('先顾自己、再惦记自己摆的东西，优先级很人。') },
  { id: 'a-speech-greeting', kind: 'speech', truth: 'ai', source: SCRIPT_SOURCE,
    clue: t('你好呀，今天的广场挺舒服的，出来走走？'),
    tell: t('万能问候模板，换个天气、换个人都能原样复用。') },
  { id: 'a-speech-agent', kind: 'speech', truth: 'ai', source: AI_SOURCE,
    clue: t('作为一个智能体，我很乐意陪你聊聊小镇的历史与未来。'),
    tell: t('自报家门加宏大话题，是模型的安全开场白。') },
  { id: 'a-speech-three', kind: 'speech', truth: 'ai', source: AI_SOURCE,
    clue: t('这个问题很有意思。让我们从三个方面来分析：首先……'),
    tell: t('还没听清问题就先列提纲，典型的模型腔。') },
  { id: 'a-speech-empathy', kind: 'speech', truth: 'ai', source: AI_SOURCE,
    clue: t('我完全理解你的感受。无论你需要什么帮助，我都在这里陪着你。'),
    tell: t('无条件共情加全天候待命，真人很少这样保证。') },
  { id: 'a-behavior-lap', kind: 'behavior', truth: 'ai', source: SCRIPT_BEHAVIOR_SOURCE,
    clue: t('每隔整 30 秒绕喷泉走一圈，落脚点和上一圈分毫不差'),
    tell: t('周期精确、轨迹复现，是定时脚本的指纹。') },
  { id: 'a-behavior-beckon', kind: 'behavior', truth: 'ai', source: SCRIPT_BEHAVIOR_SOURCE,
    clue: t('被招手后 0.2 秒内转身，匀速直线走来，停在正好 2 米处'),
    tell: t('反应延迟和停靠距离都像参数，不像人。') },
  { id: 'a-behavior-rhythm', kind: 'behavior', truth: 'ai', source: SCRIPT_BEHAVIOR_SOURCE,
    clue: t('下雨、刮风、半夜三点，活动节奏和白天完全一样'),
    tell: t('不受天气和作息影响，背后没有一具身体。') },
  { id: 'a-behavior-echo', kind: 'behavior', truth: 'ai', source: SCRIPT_BEHAVIOR_SOURCE,
    clue: t('同时对三个人说了同一句问候，连标点都一样'),
    tell: t('同一模板并发发送，真人打字快不到这个程度。') },
];

export const TURING_ROUND_SIZE = 5;

export type TuringPhase = 'asking' | 'revealed' | 'done';

export interface TuringGameState {
  /** 本局题目顺序（卡 id），局内不重复 */
  deck: readonly string[];
  /** 当前题在 deck 中的下标；done 时等于 deck.length */
  index: number;
  phase: TuringPhase;
  answered: number;
  correct: number;
  streak: number;
  bestStreak: number;
  lastGuess: TuringTruth | null;
  lastCorrect: boolean | null;
}

export const cardById = (id: string, bank: readonly TuringCard[] = TURING_CARDS): TuringCard => {
  const card = bank.find((c) => c.id === id);
  if (!card) throw new RangeError(`题库里没有这张卡：${id}`);
  return card;
};

export const currentCard = (state: TuringGameState, bank: readonly TuringCard[] = TURING_CARDS): TuringCard | null =>
  state.phase === 'done' ? null : cardById(state.deck[state.index]!, bank);

/**
 * 开一局：洗牌抽 size 张，局内不重复；
 * avoidId（上一局最后一题）不排在本局第一张，避免连着两局撞同一题。
 */
export const startTuringRound = (
  rng: () => number,
  bank: readonly TuringCard[] = TURING_CARDS,
  size: number = TURING_ROUND_SIZE,
  avoidId?: string,
): TuringGameState => {
  if (!Number.isInteger(size) || size < 1 || size > bank.length) {
    throw new RangeError(`每局题数须为 1..${bank.length}：${size}`);
  }
  const ids = bank.map((c) => c.id);
  for (let i = ids.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
  }
  const deck = ids.slice(0, size);
  if (avoidId && deck[0] === avoidId && deck.length > 1) {
    [deck[0], deck[1]] = [deck[1]!, deck[0]!];
  }
  return {
    deck, index: 0, phase: 'asking',
    answered: 0, correct: 0, streak: 0, bestStreak: 0,
    lastGuess: null, lastCorrect: null,
  };
};

export const MAX_LIVE_PER_ROUND = 3;
/** 本局题库：预置题全带上，真题随机抽几道混进去，保证每局都凑得满 */
export const mixBank = (rng: () => number, live: readonly TuringCard[], bank: readonly TuringCard[] = TURING_CARDS): TuringCard[] => {
  const picked = [...live].map((card) => ({ card, order: rng() })).sort((a, b) => a.order - b.order).slice(0, MAX_LIVE_PER_ROUND).map((p) => p.card);
  const filler = startTuringRound(rng, bank, Math.min(bank.length, TURING_ROUND_SIZE - picked.length)).deck.map((id) => cardById(id, bank));
  return [...picked, ...filler];
};

/** 答一题并揭晓；非 asking 阶段（已揭晓/已结束）原样返回，防重复计分 */
export const answerTuring = (
  state: TuringGameState,
  guess: TuringTruth,
  bank: readonly TuringCard[] = TURING_CARDS,
): TuringGameState => {
  if (state.phase !== 'asking') return state;
  const isCorrect = currentCard(state, bank)!.truth === guess;
  const streak = isCorrect ? state.streak + 1 : 0;
  return {
    ...state,
    phase: 'revealed',
    answered: state.answered + 1,
    correct: state.correct + Number(isCorrect),
    streak,
    bestStreak: Math.max(state.bestStreak, streak),
    lastGuess: guess,
    lastCorrect: isCorrect,
  };
};

/** 揭晓后进下一题；最后一题后进入 done。非 revealed 阶段原样返回 */
export const nextTuring = (state: TuringGameState): TuringGameState => {
  if (state.phase !== 'revealed') return state;
  const index = state.index + 1;
  return index >= state.deck.length
    ? { ...state, index, phase: 'done' }
    : { ...state, index, phase: 'asking', lastGuess: null, lastCorrect: null };
};

/** 一局结束后的评语（只看本局正确率，不冒充任何排名） */
export const turingVerdict = (correct: number, total: number): string => {
  if (total <= 0) return t('还没答题');
  const rate = correct / total;
  if (rate === 1) return t('全对——模板和真人，在你这儿分得很开');
  if (rate >= 0.8) return t('很准，只被一两句唬住');
  if (rate >= 0.6) return t('过半了，剩下的多半是写得太像人的那几句');
  if (rate >= 0.4) return t('接近抛硬币——这正是图灵测试难的地方');
  return t('这次被唬住了，看看每题的判读要点再来一局');
};
