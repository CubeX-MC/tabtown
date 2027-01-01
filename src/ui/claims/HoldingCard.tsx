import { useState } from 'react';
import type { Holding } from '../../app/claimLedger';
import { useTown } from '../../app/context';
import { actorDisplayName } from '../../app/actorCopy';
import { REJECT_LABEL } from '../../app/exchange';
import { isExpired } from '../../net/claims';
import { MAX_DISPUTE_NOTE } from '../../net/claimShape';
import { MAX_PROMPT } from '../../net/validator';
import { useTownStore } from '../../state/useTownStore';
import type { DisputeReason } from '../../types/protocol';
import { termsOf, titleOf } from './text';
import { t } from '../../i18n';

type Mode = 'none' | 'redeem' | 'transfer' | 'accuse';

export const PartyName = ({ id }: { id: string }) => {
  const town = useTown();
  const credit = town.creditOf(id);
  return (
    <>
      <b>{id === town.peerId ? t('我') : town.nameOf(id)}</b>
      {credit < 0 && <em className="flag" title={t('你的评价或你参考的名单认为此人失信')}>{t('失信记录')}</em>}
      {credit > 0 && <em className="flag good" title={t('你的评价或你参考的名单认为此人守约')}>{t('守约')}</em>}
    </>
  );
};

/** 我手里的一张函：兑付、转让，或在对方不认账时举证 */
export const HoldingCard = ({ holding }: { holding: Holding }) => {
  const town = useTown();
  const peers = useTownStore((s) => s.peers);
  const [mode, setMode] = useState<Mode>('none');
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const { claim, returned, rejected, counter } = holding;
  const { terms, signature: id } = claim;
  const others = peers.filter((p) => !p.isHidden && p.peerId !== terms.issuerPeerId);
  const finish = (result: string | null) => {
    setProblem(result);
    if (!result) { setMode('none'); setText(''); }
  };
  const accuse = (reason: DisputeReason) =>
    void town.exchange.accuse(id, reason, text).then(finish, (err: unknown) => {
      console.warn('[exchange] 举证失败', err);
      setProblem(t('没能贴出去，请再试一次'));
    });
  const toggle = (next: Mode) => () => { setProblem(null); setMode(mode === next ? 'none' : next); };
  return (
    <li className="claim" data-claim={terms.claimId}>
      <header><strong>{titleOf(claim)}</strong><span><PartyName id={terms.issuerPeerId} />{' '}{t('（签发人）')}</span></header>
      {terms.description && <p>{terms.description}</p>}
      <p className="hint">{termsOf(claim)}</p>
      {counter && <p className="warn">{t('发现另一份签名不同的同一张函：有人把它给了两个人。')}</p>}
      {rejected ? <p className="warn">{t('上次没能兑付：')}{REJECT_LABEL[rejected]}</p> : returned && <p className="hint">{t('已出示，等签发人答复')}</p>}
      <div className="row wrap">
        {!isExpired(claim, Date.now()) && (
          <button type="button" className="primary" onClick={terms.kind === 'proxy_inference' ? toggle('redeem') : () => finish(town.exchange.redeem(id))}>{returned ? t('再次出示') : t('兑付')}</button>
        )}
        {terms.transferable && !returned && <button type="button" aria-pressed={mode === 'transfer'} onClick={toggle('transfer')}>{t('转让')}</button>}
        {(rejected || counter) && <button type="button" aria-pressed={mode === 'accuse'} onClick={toggle('accuse')}>{t('举证')}</button>}
        <button type="button" onClick={() => town.exchange.discard(id)}>{t('放弃')}</button>
      </div>
      {mode === 'redeem' && (
        <form className="row" onSubmit={(e) => { e.preventDefault(); finish(town.exchange.redeem(id, text)); }}>
          <input value={text} maxLength={MAX_PROMPT} aria-label={t('想问的问题')} placeholder={t('想问什么')} onChange={(e) => setText(e.target.value)} />
          <button type="submit" className="primary">{t('提问')}</button>
        </form>
      )}
      {mode === 'transfer' && (
        <div className="row wrap">
          {others.length === 0 && <p className="hint">{t('附近没有可以转给的人。')}</p>}
          {others.map((p) => <button key={p.peerId} type="button" onClick={() => finish(town.exchange.transfer(id, p.peerId))}>{t('转给')}{' '}{actorDisplayName(p.name)}</button>)}
        </div>
      )}
      {mode === 'accuse' && (
        <div className="stack">
          <input value={text} maxLength={MAX_DISPUTE_NOTE} aria-label={t('经过')} placeholder={t('简单说说经过（可不填）')} onChange={(e) => setText(e.target.value)} />
          <p className="hint">{t('会连同这张函的签名一起公开贴出，任何人都能自己验证。')}</p>
          <div className="row wrap">
            {counter && <button type="button" onClick={() => accuse('double_spend')}>{t('有人一券两转')}</button>}
            {rejected && <button type="button" onClick={() => accuse(terms.kind === 'custom_pact' ? 'breach_of_pact' : 'refused_redeem')}>{t('签发人不兑付')}</button>}
          </div>
        </div>
      )}
      {problem && <p className="warn" role="alert">{problem}</p>}
    </li>
  );
};
