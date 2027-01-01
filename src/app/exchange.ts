import { readRoomStorage, writeRoomStorage } from '../state/roomStorage';
import { isStartupWriteClosed } from '../crypto/writeGate';
import { isPeerId, type EnvelopeSigner } from '../crypto/signing';
import { conflictBetween, endorseClaim, holderOf, isAuthentic, issueClaim, isExpired, judge, type Verdict } from '../net/claims';
import { MAX_CLAIM_TEXT, MAX_DISPUTE_NOTE, MAX_ENDORSEMENTS } from '../net/claimShape';
import type { AuthedLink, Transport } from '../net/transport';
import { MAX_PROMPT } from '../net/validator';
import { patchTown, showToast } from '../state/useTownStore';
import type { ClaimKind, ClaimRejectReason, DisputeReason, DisputeRecord, LinkPayload, PeerId, SignedClaim } from '../types/protocol';
import { appraise, burn, dropHolding, give, idOf, parseLedger, patchHolding, receive, recordIssued, type Ledger } from './claimLedger';
import type { PactRequest } from './exchangeView';
import { MAX_BLOCKS, type Materials } from './materials';
import { t } from '../i18n';

/**
 * 交换：承诺函的签发、转让、兑付与举证。
 * 这里只保证三件事：谁承诺了什么可以验证，同一张函不能兑付两次，违约可以拿出来给众人看。
 * 哪种函值钱、谁的信用好、要不要追究，都不由代码规定。
 */
const KEY = 'claims';
const DAY_MS = 24 * 3_600_000;
/** 推理兑付迟迟没有结果时，允许对方再次出示 */
const SERVING_TTL_MS = 90_000;
const MAX_REQUESTS = 20;
const MAX_SHOWN_DISPUTES = 30;
const MAX_VERDICTS = 200;

export const REJECT_LABEL: Record<ClaimRejectReason, string> = {
  already_burned: t('签发人说这张函已经兑付过'), expired: t('已经过期'), invalid_chain: t('签名链对不上'),
  insufficient: t('签发人手头不够'), unavailable: t('签发人此刻办不到'), declined: t('签发人拒绝兑付'),
};

export interface IssueDraft {
  to: PeerId;
  kind: ClaimKind;
  amount: number;
  description: string;
  isTransferable: boolean;
  isOneTime: boolean;
  /** 0 为不设期限 */
  days: number;
}

export interface ExchangeDeps {
  signer: EnvelopeSigner;
  transport: () => Transport;
  materials: Materials;
  displayName: () => string;
  isHidden: (id: PeerId) => boolean;
  /** 让本机的模型替持有人作答；做不到返回 false */
  serve: (link: AuthedLink, requestId: string, prompt: string) => boolean;
  /** 等候某人的回答 */
  expect: (requestId: string, provider: PeerId) => void;
  publishDispute: (record: DisputeRecord) => Promise<void>;
  /** Room namespace for the local claim ledger (defaults to the public town). */
  roomId?: string;
}

type Redeem = Extract<LinkPayload, { type: 'claim_redeem_request' }>;
type Ack = Extract<LinkPayload, { type: 'claim_redeem_ack' }>;

export const createExchange = (stored: unknown, deps: ExchangeDeps) => {
  const { signer, transport, materials } = deps;
  const me = signer.peerId;
  let ledger = parseLedger(stored);
  let requests: PactRequest[] = [];
  let records: readonly DisputeRecord[] = [];
  const verdicts = new Map<string, Verdict>();
  const serving = new Map<string, { claim: SignedClaim; from: PeerId; at: number }>();

  const verdictOf = (d: DisputeRecord): Verdict => {
    const known = verdicts.get(d.id);
    if (known) return known;
    const verdict = judge(d); // 验签不便宜，每条只判一次
    verdicts.set(d.id, verdict);
    if (verdicts.size > MAX_VERDICTS) verdicts.delete(verdicts.keys().next().value!);
    return verdict;
  };
  const show = () => patchTown({ exchange: {
    ...ledger, requests: requests.filter((r) => !deps.isHidden(r.from)),
    disputes: records.filter((d) => !deps.isHidden(d.complainantPeerId)).slice(0, MAX_SHOWN_DISPUTES).map((d) => ({ ...d, verdict: verdictOf(d) })),
  } });
  const commit = (next: Ledger) => {
    if (next === ledger) return;
    ledger = next;
    show();
    // P3-10：启动读取失败后本次会话仍可操作，但不再把内存账簿写回覆盖原存储。
    if (isStartupWriteClosed('claims')) return;
    writeRoomStorage(KEY, deps.roomId, ledger).catch((err: unknown) => {
      console.warn('[exchange] 账簿保存失败', err);
      showToast(t('承诺函没能存到这台设备，刷新后可能丢失'));
    });
  };
  /** 同一身份可能有几台设备在场，逐台送到 */
  const sendTo = (peerId: PeerId, payload: LinkPayload): boolean => {
    const links = transport().links().filter((l) => l.peerId === peerId);
    links.forEach((l) => transport().send(l, payload));
    return links.length > 0;
  };
  const answer = (to: PeerId, claim: SignedClaim, requestId: string, rejectReason?: ClaimRejectReason, counter?: SignedClaim) =>
    void sendTo(to, { type: 'claim_redeem_ack', claimId: claim.terms.claimId, requestId, accepted: !rejectReason, ...(rejectReason && { rejectReason }), ...(counter && { counter }) });
  const settle = (to: PeerId, claim: SignedClaim, requestId: string) => {
    if (claim.terms.burnOnRedeem) commit(burn(ledger, claim));
    answer(to, claim, requestId);
  };
  /** 手里由某人签发、仍可出示的函 */
  const claimFrom = (issuer: PeerId | undefined) =>
    ledger.holdings.find((h) => !h.returned && h.claim.terms.issuerPeerId === issuer)?.claim;
  const findHolding = (id: string) => ledger.holdings.find((h) => idOf(h.claim) === id);

  // ---------- 签发人一侧 ----------
  const startServing = ({ claim, requestId, promptText }: Redeem, link: AuthedLink): ClaimRejectReason | null => {
    const now = Date.now();
    for (const [id, s] of serving) if (now - s.at > SERVING_TTL_MS) serving.delete(id);
    const isBusy = [...serving.values()].some((s) => idOf(s.claim) === idOf(claim));
    if (isBusy || !promptText) return 'unavailable';
    serving.set(requestId, { claim, from: link.peerId, at: now });
    if (deps.serve(link, requestId, promptText)) return null;
    serving.delete(requestId);
    return 'unavailable';
  };
  const askMyself = ({ claim, requestId }: Redeem, link: AuthedLink): ClaimRejectReason | null => {
    const others = requests.filter((r) => idOf(r.claim) !== idOf(claim));
    if (others.length >= MAX_REQUESTS) return 'unavailable';
    requests = [...others, { requestId, from: link.peerId, claim }];
    show();
    showToast(t('有人拿着你签的约定来兑付，请到“承诺函”里答复'));
    return null;
  };
  const onRedeem = (payload: Redeem, link: AuthedLink) => {
    const { claim, requestId } = payload;
    const appraisal = appraise(ledger, claim, me, link.peerId, Date.now());
    if (!appraisal.ok) return answer(link.peerId, claim, requestId, appraisal.reason, appraisal.counter);
    if (appraisal.isRepeat) return answer(link.peerId, claim, requestId); // 上次的回音丢了，不重复支付
    if (claim.terms.kind === 'materials') {
      if (!materials.settle(claim.terms.amount)) return answer(link.peerId, claim, requestId, 'insufficient');
      showToast(t('兑付了 {0} 份建材', claim.terms.amount));
      return settle(link.peerId, claim, requestId);
    }
    const problem = claim.terms.kind === 'proxy_inference' ? startServing(payload, link) : askMyself(payload, link);
    if (problem) answer(link.peerId, claim, requestId, problem);
  };

  // ---------- 持有人一侧 ----------
  const onAck = (ack: Ack, sender: PeerId) => {
    const holding = ledger.holdings.find(({ claim }) => claim.terms.claimId === ack.claimId && claim.terms.issuerPeerId === sender);
    if (!holding || (!holding.returned && holding.claim.terms.burnOnRedeem)) return;
    const { claim } = holding;
    if (ack.accepted) {
      if (!claim.terms.burnOnRedeem) return commit(patchHolding(ledger, claim, { rejected: undefined }));
      commit(dropHolding(ledger, claim));
      if (claim.terms.kind === 'materials') materials.settle(-claim.terms.amount);
      return showToast(claim.terms.kind === 'materials' ? t('兑到了 {0} 份建材', claim.terms.amount) : t('承诺已兑现'));
    }
    const reason = ack.rejectReason ?? 'declined';
    // 对方拿出的另一份必须真的与我这份矛盾，否则等于空口说已兑付
    const counter = ack.counter && conflictBetween(ack.counter, holding.returned ?? claim) && isAuthentic(ack.counter) ? ack.counter : undefined;
    commit(patchHolding(ledger, claim, { rejected: reason, ...(counter && { counter }) }));
    showToast(t('没能兑付：{0}', REJECT_LABEL[reason]));
  };

  const redeem = (id: string, prompt = ''): string | null => {
    const holding = findHolding(id);
    if (!holding) return t('这张函不在你手里了');
    const { claim } = holding;
    const { terms } = claim;
    const text = prompt.trim().slice(0, MAX_PROMPT);
    if (isExpired(claim, Date.now())) return t('这张函已经过期');
    if (terms.kind === 'proxy_inference' && !text) return t('写下想问的问题');
    if (terms.kind === 'materials' && materials.blocks() + terms.amount > MAX_BLOCKS) return t('建材放不下了，先用掉一些再来兑');
    if (!transport().linkOf(terms.issuerPeerId)) return t('{0}不在附近，等对方上线再兑', terms.issuerName);
    const returned = terms.burnOnRedeem ? holding.returned ?? endorseClaim(signer, claim, terms.issuerPeerId, Date.now()) : undefined;
    const requestId = crypto.randomUUID();
    commit(patchHolding(ledger, claim, { returned, rejected: undefined }));
    if (terms.kind === 'proxy_inference') deps.expect(requestId, terms.issuerPeerId);
    sendTo(terms.issuerPeerId, { type: 'claim_redeem_request', claim: returned ?? claim, requestId, ...(text && { promptText: text }) });
    return null;
  };

  const issue = (draft: IssueDraft): string | null => {
    const description = draft.description.trim().slice(0, MAX_CLAIM_TEXT);
    if (!isPeerId(draft.to) || !transport().linkOf(draft.to)) return t('选一位此刻在场的人');
    if (draft.kind === 'custom_pact' && !description) return t('写清楚你答应了什么');
    const now = Date.now();
    const claim = issueClaim(signer, {
      claimId: crypto.randomUUID(), issuerName: deps.displayName(), beneficiaryPeerId: draft.to, kind: draft.kind,
      amount: draft.kind === 'materials' ? draft.amount : 1, description, transferable: draft.isTransferable,
      burnOnRedeem: draft.isOneTime || draft.kind !== 'proxy_inference', issuedAt: now, ...(draft.days > 0 && { expiresAt: now + draft.days * DAY_MS }),
    });
    commit(recordIssued(ledger, claim));
    sendTo(draft.to, { type: 'claim_transfer', claim });
    return null;
  };

  const transfer = (id: string, to: PeerId): string | null => {
    const holding = findHolding(id);
    if (!holding) return t('这张函不在你手里了');
    const { claim, returned } = holding;
    if (!claim.terms.transferable) return t('签发人写明了不可转让');
    if (returned) return t('已经交还签发人兑付，不能再转给别人');
    if (claim.endorsements.length >= MAX_ENDORSEMENTS - 1) return t('转手次数太多，只能直接找签发人兑付');
    if (to === claim.terms.issuerPeerId) return t('交还签发人请用“兑付”');
    if (!transport().linkOf(to)) return t('选一位此刻在场的人');
    const endorsed = endorseClaim(signer, claim, to, Date.now());
    commit(give(ledger, endorsed));
    sendTo(to, { type: 'claim_transfer', claim: endorsed });
    return null;
  };

  show();
  return {
    claimFrom,
    issue,
    transfer,
    redeem,
    /** 对方说没收到时，把同一份再送一次 */
    resend: (id: string): string | null => {
      const claim = ledger.given.find((g) => idOf(g) === id) ?? ledger.issued.find((i) => idOf(i.claim) === id)?.claim;
      return claim && sendTo(holderOf(claim), { type: 'claim_transfer', claim }) ? null : t('对方不在附近');
    },
    discard: (id: string) => {
      const holding = findHolding(id);
      if (holding) commit(dropHolding(ledger, holding.claim));
    },
    /** 答复别人拿来兑付的约定 */
    respond: (requestId: string, isAccepted: boolean) => {
      const request = requests.find((r) => r.requestId === requestId);
      if (!request) return;
      requests = requests.filter((r) => r !== request);
      if (isAccepted) settle(request.from, request.claim, requestId);
      else answer(request.from, request.claim, requestId, 'declined');
      show();
    },
    /** 把手里的凭据贴出来，任何人都能自己验签 */
    accuse: async (id: string, reason: DisputeReason, note: string): Promise<string | null> => {
      const holding = findHolding(id);
      if (!holding) return t('这张函不在你手里了');
      const { claim, counter } = holding;
      const conflict = reason === 'double_spend' && counter ? conflictBetween(claim, counter) ?? (holding.returned && conflictBetween(holding.returned, counter)) : null;
      if (reason === 'double_spend' && !conflict) return t('还没有能证明一券两转的另一份签名');
      const evidence = conflict && !conflictBetween(claim, counter!) ? holding.returned! : claim;
      await deps.publishDispute({
        id: crypto.randomUUID(), complainantPeerId: me, complainantName: deps.displayName(), accusedPeerId: conflict?.peerId ?? claim.terms.issuerPeerId,
        reason, claim: evidence, ...(conflict && { counter }), note: note.trim().slice(0, MAX_DISPUTE_NOTE), createdAt: Date.now(),
      });
      return null;
    },
    /** 小镇上的举证有变化 */
    onDisputes: (next: readonly DisputeRecord[]) => {
      if (next.length === records.length && next.every((d, i) => d.id === records[i]!.id)) return;
      records = next;
      show();
    },
    onEvent: (payload: Extract<LinkPayload, { type: 'claim_transfer' | 'claim_redeem_request' | 'claim_redeem_ack' }>, link: AuthedLink) => {
      if (payload.type === 'claim_redeem_request') return onRedeem(payload, link);
      if (payload.type === 'claim_redeem_ack') return onAck(payload, link.peerId);
      const { ledger: next, receipt } = receive(ledger, payload.claim, me, link.peerId, Date.now());
      commit(next);
      if (receipt === 'added') showToast(t('收到一张承诺函，在“承诺函”里可以看到'));
      if (receipt === 'full') showToast(t('承诺函放不下了，有一张没能收下'));
    },
    /** 推理兑付的结果：答出来才作废，没答出来就让对方留着 */
    onServed: (requestId: string, isDone: boolean) => {
      const job = serving.get(requestId);
      if (!job) return;
      serving.delete(requestId);
      if (isDone) settle(job.from, job.claim, requestId);
      else answer(job.from, job.claim, requestId, 'unavailable');
    },
  };
};
export const loadExchange = (roomId?: string) => readRoomStorage<unknown>(KEY, roomId);
