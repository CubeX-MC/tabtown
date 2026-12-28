import { useState, type FormEvent } from 'react';
import { useTown } from '../app/context';
import { showToast, useTownStore } from '../state/useTownStore';
import type { BulletinNote } from '../types/protocol';
import { answerTag, QUESTION_TAG } from '../types/tags';
import { MAX_NOTE_BODY, MAX_NOTE_TITLE } from '../types/world';
import { Modal } from './Modal';
import { NoteCard } from './NoteList';
import { t } from '../i18n';

const Question = ({ question, answers }: { question: BulletinNote; answers: BulletinNote[] }) => {
  const town = useTown();
  const [text, setText] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const problem = town.post('knowledge', { title: t('答：{0}', question.title).slice(0, MAX_NOTE_TITLE), body: text, tags: [answerTag(question.id)] });
    if (problem) showToast(problem);
    else setText('');
  };
  return (
    <section className="question">
      <NoteCard note={question} collection="knowledge" />
      <div className="answers">
        {answers.map((a) => <NoteCard key={a.id} note={{ ...a, title: '' }} collection="knowledge" />)}
        <form className="row" onSubmit={submit}>
          <input value={text} maxLength={MAX_NOTE_BODY} placeholder={t('写下你的回答')} aria-label={t('回答')} onChange={(e) => setText(e.target.value)} />
          <button type="submit" disabled={!text.trim()}>{t('回答')}</button>
        </form>
      </div>
    </section>
  );
};

export const LibraryModal = () => {
  const town = useTown();
  const cards = useTownStore((s) => s.knowledge);
  const [kind, setKind] = useState<'question' | 'card'>('question');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const questions = cards.filter((c) => c.tags.includes(QUESTION_TAG));
  const plain = cards.filter((c) => !c.tags.some((t) => t === QUESTION_TAG || t.startsWith('answer:')));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const problem = town.post('knowledge', { title, body, tags: kind === 'question' ? [QUESTION_TAG] : [] });
    if (problem) return showToast(problem);
    setTitle('');
    setBody('');
  };

  return (
    <Modal title={t('共识图书馆')}>
      <nav className="tabs">
        <button type="button" aria-pressed={kind === 'question'} onClick={() => setKind('question')}>{t('提问')}</button>
        <button type="button" aria-pressed={kind === 'card'} onClick={() => setKind('card')}>{t('知识卡片')}</button>
      </nav>
      <form className="stack" onSubmit={submit}>
        <input value={title} maxLength={MAX_NOTE_TITLE} aria-label={t('标题')} placeholder={kind === 'question' ? t('想问大家什么？') : t('卡片标题')} onChange={(e) => setTitle(e.target.value)} />
        <textarea value={body} maxLength={MAX_NOTE_BODY} rows={2} aria-label={t('正文')} placeholder={kind === 'question' ? t('补充一点背景（可不填）') : t('用几句话写下你知道的')} onChange={(e) => setBody(e.target.value)} />
        <button type="submit" className="primary" disabled={!title.trim()}>{kind === 'question' ? t('发起问答') : t('存入图书馆')}</button>
      </form>
      <div className="notes">
        {kind === 'question'
          ? questions.map((q) => <Question key={q.id} question={q} answers={cards.filter((c) => c.tags.includes(answerTag(q.id)))} />)
          : plain.map((c) => <NoteCard key={c.id} note={c} collection="knowledge" />)}
        {(kind === 'question' ? questions : plain).length === 0 && (
          <p className="empty">{kind === 'question' ? t('还没有人提问。居民和智能体都会来回答。') : t('书架还是空的。智能体回答问题时会参考这些卡片。')}</p>
        )}
      </div>
    </Modal>
  );
};
