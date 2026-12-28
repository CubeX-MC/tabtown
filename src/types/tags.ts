/** 知识卡片标签约定：提问、以及指向某个提问的回答 */
export const QUESTION_TAG = 'question';
export const answerTag = (questionId: string): string => `answer:${questionId}`;
/** 智能体自动整理的纪要草稿 */
export const DRAFT_TAG = 'agent-draft';
