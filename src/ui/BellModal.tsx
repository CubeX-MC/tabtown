import { useState, type FormEvent } from 'react';
import { useTown } from '../app/context';
import { showToast } from '../state/useTownStore';
import { MAX_BELL_TEXT } from '../types/world';
import { closePanel, Modal } from './Modal';
import { t } from '../i18n';

export const BellModal = () => {
  const town = useTown();
  const [text, setText] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const problem = town.ringBell(text);
    if (problem) return showToast(problem);
    closePanel();
  };
  return (
    <Modal title={t('共鸣钟楼')}>
      <form className="stack" onSubmit={submit}>
        <input name="bell" value={text} maxLength={MAX_BELL_TEXT} placeholder={t('想让整个区块听见的一句话')} aria-label={t('钟声传话')} onChange={(e) => setText(e.target.value)} />
        <button type="submit" className="primary" disabled={!text.trim()}>{t('敲钟')}</button>
      </form>
      <p className="hint">{t('钟声每 60 秒只能响一次，全区共用。')}</p>
    </Modal>
  );
};
