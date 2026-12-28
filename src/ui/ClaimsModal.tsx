import { useState } from 'react';
import { useTown } from '../app/context';
import { holderOf } from '../net/claims';
import { useTownStore } from '../state/useTownStore';
import type { SignedClaim } from '../types/protocol';
import { DisputeList } from './claims/DisputeList';
import { HoldingCard, PartyName } from './claims/HoldingCard';
import { IssueForm } from './claims/IssueForm';
import { termsOf, titleOf } from './claims/text';
import { Modal } from './Modal';
import { t } from '../i18n';

type Tab = 'held' | 'issue' | 'disputes';

const SentRow = ({ claim, isSettled }: { claim: SignedClaim; isSettled: boolean }) => {
  const town = useTown();
  const [notice, setNotice] = useState('');
  return (
    <li>
      <div><b>{titleOf(claim)}</b>{' '}{t('给')}{' '}<PartyName id={isSettled ? claim.endorsements.at(-1)!.from : holderOf(claim)} /><br />
        <span className="hint">{claim.terms.description || termsOf(claim)}</span></div>
      {isSettled ? <em className="flag good">{t('已兑付')}</em> : (
        <span className="row">{notice && <span className="hint">{notice}</span>}
          <button type="button" title={t('对方没收到时，把同一张再送一次')} onClick={() => setNotice(town.exchange.resend(claim.signature) ?? t('已重发'))}>{t('重发')}</button></span>
      )}
    </li>
  );
};

/** 承诺函：人与人之间的交换凭据。小镇只负责验签与防重兑，不发行任何代币 */
export const ClaimsModal = () => {
  const town = useTown();
  const { holdings, issued, given, requests, disputes } = useTownStore((s) => s.exchange);
  const blocks = useTownStore((s) => s.blocks);
  const [tab, setTab] = useState<Tab>('held');
  const tabs: { id: Tab; label: string }[] = [
    { id: 'held', label: t('我持有的 {0}', holdings.length) }, { id: 'issue', label: t('签发') }, { id: 'disputes', label: t('纠纷 {0}', disputes.length) },
  ];
  return (
    <Modal title={t('承诺函')}>
      <p className="hint">{t('用签名写下“我答应给你什么”。可以兑付，写明可转让的还能转给别人。小镇不发行货币，也不替任何人担保。')}</p>
      {requests.map((r) => (
        <div key={r.requestId} className="confirm">
          <p><PartyName id={r.from} />{' '}{t('来兑付你签的约定：')}{r.claim.terms.description}</p>
          <div className="row"><button type="button" className="primary" onClick={() => town.exchange.respond(r.requestId, true)}>{t('确认已履行')}</button>
            <button type="button" onClick={() => town.exchange.respond(r.requestId, false)}>{t('拒绝')}</button></div>
        </div>
      ))}
      <nav className="tabs">{tabs.map((t) => <button key={t.id} type="button" aria-pressed={tab === t.id} onClick={() => setTab(t.id)}>{t.label}</button>)}</nav>
      {tab === 'held' && (
        <ul className="claims">
          {holdings.length === 0 && <li className="empty">{t('还没有人给过你承诺函。你手头有')}{' '}{blocks}{' '}{t('份建材，可以先签一张给别人。')}</li>}
          {holdings.map((h) => <HoldingCard key={h.claim.signature} holding={h} />)}
        </ul>
      )}
      {tab === 'issue' && (
        <>
          <IssueForm />
          {issued.length + given.length > 0 && <h3>{t('签出与转出的')}</h3>}
          <ul className="peers">
            {[...issued].reverse().map((i) => <SentRow key={i.claim.signature} claim={i.burned ?? i.claim} isSettled={!!i.burned} />)}
            {given.map((g) => <SentRow key={`given-${g.signature}`} claim={g} isSettled={false} />)}
          </ul>
        </>
      )}
      {tab === 'disputes' && <DisputeList />}
    </Modal>
  );
};
