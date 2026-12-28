import { useState, type FormEvent } from 'react';
import { useTown } from '../app/context';
import { showToast, useTownStore } from '../state/useTownStore';
import { MAX_NOTE_BODY, MAX_NOTE_TITLE } from '../types/world';
import { Modal } from './Modal';
import { NoteCard, timeAgo } from './NoteList';
import { t } from '../i18n';

export const BulletinModal = () => {
  const town = useTown();
  const notes = useTownStore((s) => s.notes);
  const log = useTownStore((s) => s.worldLog);
  const [tab, setTab] = useState<'notes' | 'log'>('notes');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const problem = town.post('notes', { title, body, tags: [] });
    if (problem) return showToast(problem);
    setTitle('');
    setBody('');
  };

  return (
    <Modal title={t('公告板')}>
      <nav className="tabs">
        <button type="button" aria-pressed={tab === 'notes'} onClick={() => setTab('notes')}>{t('留言')}</button>
        <button type="button" aria-pressed={tab === 'log'} onClick={() => setTab('log')}>{t('小镇日志')}</button>
      </nav>
      {tab === 'notes' ? (
        <>
          <form className="stack" onSubmit={submit}>
            <input name="title" value={title} maxLength={MAX_NOTE_TITLE} placeholder={t('标题')} aria-label={t('标题')} onChange={(e) => setTitle(e.target.value)} />
            <textarea name="body" value={body} maxLength={MAX_NOTE_BODY} rows={3} placeholder={t('想让路过的人知道什么？')} aria-label={t('正文')} onChange={(e) => setBody(e.target.value)} />
            <button type="submit" className="primary" disabled={!title.trim()}>{t('贴上去')}</button>
          </form>
          <div className="notes">
            {notes.length === 0 && <p className="empty">{t('还没有留言，来贴第一张。')}</p>}
            {notes.map((n) => <NoteCard key={n.id} note={n} collection="notes" />)}
          </div>
        </>
      ) : (
        <ul className="log">
          {log.length === 0 && <li className="empty">{t('这个区块还没有发生过什么。')}</li>}
          {log.map((e) => <li key={e.id}><time>{timeAgo(e.createdAt)}</time>{e.text}</li>)}
        </ul>
      )}
    </Modal>
  );
};
