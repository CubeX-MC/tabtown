import type { NoteBrief, Perception } from '../types';

/** Tier 0 的语言能力：关键词意图 + 模板。目标是得体、简短、不装懂。 */

type Rng = () => number;
const pick = <T>(rng: Rng, list: readonly T[]): T => list[Math.floor(rng() * list.length)]!;

export const greeting = (rng: Rng, me: Perception, name: string): string =>
  pick(rng, [
    `${name}，你好呀。`,
    `嗨，${name}，出来走走？`,
    me.weatherLabel === '小雨' ? `${name}，下雨了，路滑。` : `${name}，今天的广场挺舒服的。`,
    `又遇到你了，${name}。`,
  ]);

interface Intent {
  test: RegExp;
  reply: (me: Perception, name: string) => readonly string[];
}

const INTENTS: readonly Intent[] = [
  { test: /再见|拜拜|回头见|走了|晚安/, reply: (_, n) => [`慢走，${n}。`, '回头见，路上小心。'] },
  { test: /谢谢|多谢|感谢/, reply: () => ['不客气。', '小事，别放在心上。'] },
  { test: /你是谁|叫什么|名字/, reply: (me) => [`我叫${me.name}，住在广场附近。`, `${me.name}。${me.persona}。`] },
  { test: /机器人|人工智能|智能体|\bAI\b/i, reply: (me) => [me.kind === 'agent' ? '我是住在这里的智能体，由某位邻居的浏览器托管着。' : '我是主人的分身，主人暂时走开了，回来会看到我们聊了什么。'] },
  { test: /几点|时间/, reply: (me) => [`小镇时间 ${me.timeLabel}。`, `现在是 ${me.timeLabel}，${me.weatherLabel}。`] },
  { test: /天气|下雨|晴/, reply: (me) => [`现在是${me.weatherLabel}。`, `${me.weatherLabel}，适合在喷泉边坐会儿。`] },
  { test: /怎么玩|怎么用|帮助|能做什么|干什么|干嘛/, reply: () => ['按 B 可以在草地上摆东西，公告板在喷泉东北边。', '走到公告板或图书馆门口按 E，可以留言或者提问。'] },
  { test: /建造|盖|摆|搭/, reply: () => ['东边围栏那片草坪最适合摆东西，按 B 就能开始。', '我喜欢有长椅的地方，你可以摆一张。'] },
  { test: /公告|留言/, reply: (me) => [me.notes[0] ? `公告板上最新一条是《${me.notes[0].title}》。` : '公告板还空着，你可以贴第一张。'] },
  { test: /图书馆|问题|知识/, reply: () => ['图书馆在西北边，可以在那里向大家提问。'] },
  { test: /传送|去哪|别的地方/, reply: () => ['北边的石拱门是传送门，能看到哪里人多。'] },
  { test: /喷泉|水声/, reply: () => ['傍晚的喷泉最好看，灯会映在水里。', '我也常在喷泉边坐着。'] },
  { test: /草坪|东边/, reply: () => ['还没呢，等会儿就去看看。', '去过了，有人搭得挺用心。'] },
  { test: /出来走走|又遇到你|挺舒服|在逛什么/, reply: (_, n) => [`是啊，${n}，正好透透气。`, '随便走走，看看大家在忙什么。'] },
  { test: /你好|您好|哈喽|嗨|hello|\bhi\b/i, reply: (_, n) => [`你好，${n}。`, `${n}，你好，在逛什么？`] },
  { test: /在做什么|在干什么|忙什么/, reply: (me) => [me.activity ? `我正${me.activity}。` : '没忙什么，随便走走。'] },
  { test: /喜欢|爱好/, reply: (me) => [`${me.persona}。你呢？`, '我喜欢傍晚路灯刚亮的时候。'] },
];

const FALLBACKS = [
  '嗯，我听着呢，接着说。',
  '这个我得想想。你自己怎么看？',
  '有意思，可以贴到公告板上让大家看看。',
  '我不太懂这个，图书馆里也许有人知道。',
] as const;

export const replyTo = (rng: Rng, me: Perception, name: string, text: string): string => {
  const intent = INTENTS.find((i) => i.test.test(text));
  return pick(rng, intent ? intent.reply(me, name) : FALLBACKS);
};

export const smallTalk = (rng: Rng, me: Perception): { text: string; topic: string } => {
  const note = me.notes[0];
  return pick(rng, [
    ...(me.activity ? [{ text: `我正${me.activity}，你先坐会儿。`, topic: me.activity }] : []),
    { text: '我刚绕着喷泉走了一圈，水声让人静下来。', topic: '喷泉' },
    { text: `已经 ${me.timeLabel} 了，时间过得真快。`, topic: '时间' },
    { text: '东边草坪又多了些东西，你去看过吗？', topic: '草坪' },
    ...(note ? [{ text: `你看到公告板上的《${note.title}》了吗？`, topic: note.title }] : []),
  ]);
};

/** 群体提问：不同角色给出不同立场，凑成一场讨论 */
export const swarmView = (rng: Rng, me: Perception, question: string): string => {
  const known = answerFor({ id: '', title: question, body: '', author: '', isMine: false }, me.knowledge);
  if (known) return known;
  return pick(rng, [
    `我是${me.name}，${me.persona}。换我会先找经历过的人问问。`,
    '我偏向先小范围试一试，不行再改。',
    '反过来想：如果什么都不做，会怎么样？',
    '我没有把握，不过可以去图书馆发起问答，留给更多人看。',
  ]);
};

export const commentOnNote = (rng: Rng, note: NoteBrief): string =>
  pick(rng, [`《${note.title}》，${note.author}写的，我记下了。`, `原来${note.author}贴了《${note.title}》。`]);

const bigrams = (text: string): Set<string> => {
  const clean = text.toLowerCase().replace(/[\s\p{P}]/gu, '');
  return new Set(Array.from({ length: Math.max(0, clean.length - 1) }, (_, i) => clean.slice(i, i + 2)));
};

/** 用二元组重合度在知识卡片中检索，适用于中文且无需分词 */
export const findRelated = (question: NoteBrief, cards: readonly NoteBrief[]): NoteBrief | null => {
  const query = bigrams(question.title + question.body);
  const ranked = cards
    .map((card) => ({ card, score: [...bigrams(card.title + card.body)].filter((g) => query.has(g)).length }))
    .sort((a, b) => b.score - a.score);
  return ranked[0] && ranked[0].score >= 2 ? ranked[0].card : null;
};

export const answerFor = (question: NoteBrief, cards: readonly NoteBrief[]): string | null => {
  const card = findRelated(question, cards);
  return card ? `${card.author}的卡片《${card.title}》里提到：${card.body.slice(0, 160) || card.title}` : null;
};
