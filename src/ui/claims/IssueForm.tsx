import { useState, type FormEvent } from 'react';
import { useTown } from '../../app/context';
import { actorDisplayName } from '../../app/actorCopy';
import type { IssueDraft } from '../../app/exchange';
import { CLAIM_KINDS, MAX_CLAIM_BLOCKS, MAX_CLAIM_TEXT } from '../../net/claimShape';
import { useTownStore } from '../../state/useTownStore';
import type { ClaimKind } from '../../types/protocol';
import { KIND_LABEL } from './text';
import { t } from '../../i18n';

const DAYS = [{ value: 1, label: t('1 天') }, { value: 7, label: t('7 天') }, { value: 30, label: t('30 天') }, { value: 0, label: t('不设期限') }] as const;
const EMPTY: IssueDraft = { to: '', kind: 'materials', amount: 32, description: '', isTransferable: true, isOneTime: true, days: 7 };

/** 签一张承诺函：答应给谁什么、什么条件，都由签的人写明 */
export const IssueForm = () => {
  const town = useTown();
  const peers = useTownStore((s) => s.peers);
  const blocks = useTownStore((s) => s.blocks);
  const [draft, setDraft] = useState<IssueDraft>(EMPTY);
  const [notice, setNotice] = useState<{ text: string; isProblem: boolean } | null>(null);
  const present = peers.filter((p) => !p.isHidden);
  const to = present.some((p) => p.peerId === draft.to) ? draft.to : present[0]?.peerId ?? '';
  const patch = (change: Partial<IssueDraft>) => { setDraft({ ...draft, ...change }); setNotice(null); };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const problem = town.exchange.issue({ ...draft, to });
    setNotice(problem ? { text: problem, isProblem: true } : { text: t('已签给{0}', town.nameOf(to)), isProblem: false });
    if (!problem) setDraft({ ...draft, description: '' });
  };
  if (!present.length) return <p className="empty">{t('附近没有人。等有人来了，就能给对方签一张承诺函。')}</p>;
  return (
    <form className="stack" onSubmit={submit}>
      <div className="row">
        <label>{t('给谁')}<select value={to} onChange={(e) => patch({ to: e.target.value })}>{present.map((p) => <option key={p.peerId} value={p.peerId}>{actorDisplayName(p.name)}</option>)}</select></label>
        <label>{t('承诺什么')}<select value={draft.kind} onChange={(e) => patch({ kind: e.target.value as ClaimKind })}>{CLAIM_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select></label>
        {draft.kind === 'materials' && (
          <label>{t('数量')}<input type="number" min={1} max={MAX_CLAIM_BLOCKS} step={1} required value={draft.amount || ''} onChange={(e) => patch({ amount: Math.trunc(Number(e.target.value)) })} /></label>
        )}
        <label>{t('期限')}<select value={draft.days} onChange={(e) => patch({ days: Number(e.target.value) })}>{DAYS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}</select></label>
      </div>
      <label>{t('条款')}<input value={draft.description} maxLength={MAX_CLAIM_TEXT} placeholder={draft.kind === 'custom_pact' ? t('例如：周五晚帮你一起点亮灯塔') : t('可不填')} onChange={(e) => patch({ description: e.target.value })} /></label>
      <label className="check"><input type="checkbox" checked={draft.isTransferable} onChange={(e) => patch({ isTransferable: e.target.checked })} />{t('允许转让：谁拿着，谁就能来找你兑')}</label>
      {draft.kind === 'proxy_inference' && (
        <label className="check"><input type="checkbox" checked={draft.isOneTime} onChange={(e) => patch({ isOneTime: e.target.checked })} />{t('只能兑一次；不勾选则期限内可反复兑付')}</label>
      )}
      {draft.kind === 'materials' && draft.amount > blocks && <p className="hint">{t('你手头只有')}{' '}{blocks}{' '}{t('份。可以先签后备，但到时拿不出来，对方可以公开举证。')}</p>}
      <div className="row"><button type="submit" className="primary">{t('签发')}</button>{notice && <span className={notice.isProblem ? 'warn' : 'hint'} role="status">{notice.text}</span>}</div>
    </form>
  );
};
