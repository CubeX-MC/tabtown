import { useTown } from '../../app/context';
import type { JudgedDispute } from '../../app/exchangeView';
import type { Verdict } from '../../net/claims';
import { useTownStore } from '../../state/useTownStore';
import type { DisputeReason } from '../../types/protocol';
import { PartyName } from './HoldingCard';
import { titleOf } from './text';

const REASON: Record<DisputeReason, string> = { double_spend: '把同一张函给了两个人', refused_redeem: '不肯兑付', breach_of_pact: '没有履行约定' };
const VERDICT: Record<Verdict, { label: string; hint: string; isGood: boolean }> = {
  proven: { label: '签名确证', hint: '两份互相矛盾的签名都出自同一人，你的浏览器刚刚验过', isGood: false },
  authentic: { label: '函件属实', hint: '函是真的，但有没有违约只是一面之词，请自己判断', isGood: true },
  forged: { label: '证据不成立', hint: '签名对不上，或与指控无关', isGood: false },
};

const DisputeRow = ({ dispute }: { dispute: JudgedDispute }) => {
  const town = useTown();
  const tag = useTownStore((s) => s.credits[dispute.accusedPeerId]);
  const verdict = VERDICT[dispute.verdict];
  const isMine = dispute.accusedPeerId === town.peerId;
  return (
    <li className="claim">
      <p>
        <b>{dispute.complainantName}</b> 指 <PartyName id={dispute.accusedPeerId} /> {REASON[dispute.reason]}（{titleOf(dispute.claim)}）
        <em className={verdict.isGood ? 'flag good' : 'flag'} title={verdict.hint}>{verdict.label}</em>
      </p>
      <p className="hint">{verdict.hint}</p>
      {dispute.note && <p>{dispute.note}</p>}
      {!isMine && dispute.verdict !== 'forged' && (
        <button type="button" aria-pressed={tag === 'defaulted'} onClick={() => town.setCredit(dispute.accusedPeerId, tag === 'defaulted' ? null : 'defaulted', dispute.id)}>
          {tag === 'defaulted' ? '撤回失信标记' : '我也认为此人失信'}
        </button>
      )}
    </li>
  );
};

export const DisputeList = () => {
  const disputes = useTownStore((s) => s.exchange.disputes);
  return (
    <ul className="claims">
      {disputes.length === 0 && <li className="empty">还没有人贴出纠纷。</li>}
      {disputes.map((d) => <DisputeRow key={d.id} dispute={d} />)}
    </ul>
  );
};
