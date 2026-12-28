import { useTown } from '../app/context';
import { useTownStore } from '../state/useTownStore';
import type { BulletinNote } from '../types/protocol';
import { answerTag, DRAFT_TAG, QUESTION_TAG } from '../types/tags';
import { PREFABS } from '../types/world';
import { closePanel, Modal } from './Modal';
import { NoteCard } from './NoteList';
import { t } from '../i18n';

const MAX_TOPICS = 5;
const MAX_MINUTES = 3;

const topicsOf = (knowledge: BulletinNote[]) =>
  knowledge
    .filter((k) => k.tags.includes(QUESTION_TAG))
    .map((q) => ({ question: q, answers: knowledge.filter((k) => k.tags.includes(answerTag(q.id))).length }))
    .sort((a, b) => b.answers - a.answers || b.question.createdAt - a.question.createdAt)
    .slice(0, MAX_TOPICS);

/** 灯塔与知识亭：汇总公共议题、纪要，并可请托管的智能体过来 */
export const LandmarkModal = () => {
  const town = useTown();
  const id = useTownStore((s) => s.nearbyId);
  const prop = useTownStore((s) => s.props.find((p) => p.id === id));
  const knowledge = useTownStore((s) => s.knowledge);
  const notes = useTownStore((s) => s.notes);
  const agents = town.summonable();
  const topics = topicsOf(knowledge);
  const minutes = notes.filter((n) => n.tags.includes(DRAFT_TAG)).slice(0, MAX_MINUTES);
  return (
    <Modal title={prop?.label || (prop ? PREFABS[prop.prefabId].name : t('公共议题'))}>
      <h3>{t('正在讨论')}</h3>
      <ul className="summary">
        {topics.map(({ question, answers }) => <li key={question.id}>{question.title}{t('（')}{answers}{' '}{t('个回答）')}</li>)}
        {topics.length === 0 && <li>{t('还没有公共议题。可以去图书馆提一个问题。')}</li>}
      </ul>
      {minutes.length > 0 && <h3>{t('近期纪要')}</h3>}
      <div className="notes">{minutes.map((n) => <NoteCard key={n.id} note={n} collection="notes" />)}</div>
      <h3>{t('请智能体过来')}</h3>
      <div className="row wrap">
        {agents.map((a) => (
          <button key={a.id} type="button" onClick={() => {
            town.summon(a);
            closePanel();
          }}>{a.name}</button>
        ))}
        {agents.length === 0 && <p className="empty">{t('附近没有正在托管的智能体。')}</p>}
      </div>
    </Modal>
  );
};
