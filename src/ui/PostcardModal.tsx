import { useTown } from '../app/context';
import { loadAlbum, type PostcardDelivery } from '../app/postcards';
import { patchTown } from '../state/useTownStore';
import type { EpisodicHighlight, EpisodicPostcard } from '../types/protocol';
import { useEffect, useState } from 'react';
import { Modal } from './Modal';
import { t } from '../i18n';

const KIND_TITLE: Record<EpisodicHighlight['kind'], string> = {
  ritual: t('共鸣时刻'), rescue_ruin: t('抢救旧物'), human_chat: t('有人搭话'), quirk_clash: t('小小摩擦'), portal_found: t('新的门'), encounter: t('路上偶遇'),
};
const SKIES = [['#f6c995', '#f3e3c3'], ['#9cc7d8', '#e8f1ea'], ['#c9a6c8', '#f4dccf'], ['#6d7fae', '#d9c7d8']] as const;

/** 后台没有画面可拍时的插画：由区块坐标决定色调与地形，同一处总是同一幅 */
const Illustration = ({ card: { leadChunk, highlights } }: { card: EpisodicPostcard }) => {
  const [cx, cz] = leadChunk.split('_').map(Number) as [number, number];
  const [top, low] = SKIES[Math.abs(cx * 3 + cz) % SKIES.length]!;
  const kind = highlights[0]?.kind ?? 'encounter';
  const id = `sky-${leadChunk}`;
  return (
    <svg viewBox="0 0 320 180" role="img" aria-label={t('{0}的插画', KIND_TITLE[kind])}>
      <defs><linearGradient id={id} x2="0" y2="1"><stop stopColor={top} /><stop offset="1" stopColor={low} /></linearGradient></defs>
      <rect width="320" height="180" fill={`url(#${id})`} />
      <circle cx={70 + (Math.abs(cx) * 37) % 180} cy="48" r="17" fill="#fff4d6" />
      <path d={`M0 128 L70 ${92 - Math.abs(cz) % 5 * 5} L140 126 L215 86 L320 122 V180 H0Z`} fill="#7f9f73" />
      <path d="M0 148 Q160 118 320 150 V180 H0Z" fill="#94b86b" />
      {kind === 'portal_found' && <><path d="M140 150 V112 a20 20 0 0 1 40 0 V150" fill="#6fb7b0" stroke="#8f8577" strokeWidth="7" /></>}
      {kind === 'ritual' && <><ellipse cx="160" cy="150" rx="58" ry="11" fill="none" stroke="#ffe08a" strokeWidth="4" />{[110, 160, 210].map((x) => <path key={x} d={`M${x} 146 L160 102`} stroke="#ffe08a" strokeWidth="3" />)}</>}
      {kind === 'rescue_ruin' && <path d="M130 150 V118 L160 100 L190 118 V150Z M145 150 V130 H175 V150" fill="none" stroke="#e9fbff" strokeWidth="3" strokeDasharray="6 4" />}
      {kind === 'quirk_clash' && [100, 150, 206].map((x, i) => <path key={x} d="M0 0 H34 M4 0 V12 M30 0 V12 M0 -10 H34" transform={`translate(${x} 140) rotate(${i === 2 ? 18 : 0})`} stroke="#8a5f3e" strokeWidth="4" />)}
      {(kind === 'human_chat' || kind === 'encounter') && [132, 176].map((x, i) => <g key={x} transform={`translate(${x} 128)`}><circle r="7" fill="#e0a878" /><path d="M-8 24 L-5 8 H5 L8 24Z" fill={i ? '#4f8a8b' : '#c8553d'} /></g>)}
    </svg>
  );
};

export const PostcardModal = ({ delivery: { postcard: card, friends, lines } }: { delivery: PostcardDelivery }) => {
  const town = useTown();
  const [page, setPage] = useState(0);
  const [album, setAlbum] = useState<EpisodicPostcard[]>([]);
  useEffect(() => {
    loadAlbum().then((cards) => setAlbum(cards.filter((c) => c.id !== card.id)), (err: unknown) => console.warn('[postcard] 相册读取失败', err));
  }, [card.id]);
  const close = () => patchTown({ postcard: null });
  // 正面是手账，之后每页一件高光，可逐页翻看
  const pages = card.highlights.length + 1;
  const shown = page === 0 ? null : card.highlights[page - 1]!;
  const lead = shown ?? { chunk: card.leadChunk, pos: card.leadPos };
  const follow = () => {
    town.follow(lead.pos);
    close();
  };
  return (
    <Modal title={t('分身见闻明信片')} onClose={close}>
      <article className="postcard" data-testid="postcard">
        {card.thumbnailDataUrl ? <img src={card.thumbnailDataUrl} width={320} height={180} alt={t('分身拍下的画面')} /> : <Illustration card={card} />}
        <div className="postcard-text">
          {shown ? <><h3>{KIND_TITLE[shown.kind]}</h3><p>{shown.rawSummary}{shown.otherActorName && t('，同行的是{0}', shown.otherActorName)}</p></> : <p className="narrative" data-testid="narrative">{card.narrativeText}</p>}
          <p className="hint">{t('离开')}{' '}{card.afkDurationMinutes}{' '}{t('分钟，寄自 (')}{lead.chunk.replace('_', ', ')})</p>
        </div>
      </article>
      <div className="row">
        <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>{t('上一页')}</button>
        <span className="hint">{page + 1}/{pages}</span>
        <button type="button" disabled={page === pages - 1} onClick={() => setPage(page + 1)}>{t('下一页')}</button>
        <button type="button" className="primary push" onClick={follow}>{t('循着线索前往')}</button>
      </div>
      {friends.length > 0 && <p data-testid="friends">{t('结识了：')}{friends.join(t('、'))}</p>}
      {lines.length > 0 && (
        <details>
          <summary>{t('完整经历')}</summary>
          <ul className="summary">{lines.map((line, i) => <li key={i}>{line}</li>)}</ul>
        </details>
      )}
      {album.length > 0 && (
        <details>
          <summary>{t('以往的明信片（')}{album.length}{t('）')}</summary>
          {album.map((old) => (
            <article key={old.id} className="postcard past">
              {old.thumbnailDataUrl ? <img src={old.thumbnailDataUrl} width={320} height={180} alt="" /> : <Illustration card={old} />}
              <p className="narrative">{old.narrativeText}</p>
            </article>
          ))}
        </details>
      )}
    </Modal>
  );
};
