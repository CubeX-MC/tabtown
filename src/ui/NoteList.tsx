import { useEffect, useState } from 'react';
import { useTown } from '../app/context';
import type { NoteCollection } from '../state/yjsWorld';
import { ageOf, STAGE_LABEL, stageAt, wearAt } from '../state/decay';
import { useTownStore } from '../state/useTownStore';
import type { BulletinNote } from '../types/protocol';
import { DRAFT_TAG } from '../types/tags';
import { KIND_LABEL } from '../world/ActorMesh';
import { LOCALE, t } from '../i18n';

export const timeAgo = (at: number): string => {
  const minutes = Math.floor((Date.now() - at) / 60_000);
  if (minutes < 1) return t('刚刚');
  if (minutes < 60) return t('{0} 分钟前', minutes);
  if (minutes < 1440) return t('{0} 小时前', Math.floor(minutes / 60));
  return new Date(at).toLocaleDateString(LOCALE);
};

const SAMPLE_MS = 2_000;
const FADED_SATURATION = 0.45;

export const NoteCard = ({ note, collection }: { note: BulletinNote; collection: NoteCollection }) => {
  const town = useTown();
  const isTuring = useTownStore((s) => s.isTuring);
  const [, resample] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => resample((n) => n + 1), SAMPLE_MS);
    return () => clearInterval(timer);
  }, []);
  // 知识卡片是工具书，不随时间褪色
  const age = collection === 'notes' ? ageOf(note) : 0;
  const stage = stageAt(age);
  const isForgotten = stage === 'forgotten';
  return (
    <article className={`note ${stage}`} data-stage={stage} style={stage === 'weathered' ? { filter: `saturate(${1 - wearAt(age) * FADED_SATURATION})` } : undefined}>
      <h3>{isForgotten ? t('一张褪尽字迹的纸') : note.title}</h3>
      {note.body && !isForgotten && <p>{note.body}</p>}
      {stage !== 'fresh' && (
        <p className="hint">{STAGE_LABEL[stage]}{stage === 'phantom' && t('：正在从集体记忆中淡出')} <button type="button" onClick={() => town.rememberNote(note)}>{isForgotten ? t('考古复原') : t('铭记')}</button></p>
      )}
      <footer>
        <span>{note.authorName}{!isTuring && note.authorKind !== 'human' && t('（{0}）', KIND_LABEL[note.authorKind])}</span>
        {note.isPoeticReplyTo && <span>{t('批注诗')}</span>}
        {note.tags.includes(DRAFT_TAG) && <span>{t('自动整理的草稿')}</span>}
        <time>{timeAgo(note.createdAt)}</time>
        {note.authorPeerId === town.peerId && (
          <button type="button" className="link" onClick={() => town.builder.removeNote(collection, note)}>{t('撕下')}</button>
        )}
      </footer>
    </article>
  );
};
