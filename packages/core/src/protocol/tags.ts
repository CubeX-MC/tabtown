/** Knowledge card tag conventions: questions and replies pointing to a question id. Zero DOM. */
export const QUESTION_TAG = 'question';
export const answerTag = (questionId: string): string => `answer:${questionId}`;
/** Agent-drafted chronicle/minutes note tag. */
export const DRAFT_TAG = 'agent-draft';
