import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { EMPTY_LEDGER, MAX_HOLDINGS, appraise, burn, give, parseLedger, receive, recordIssued, type Ledger } from '../src/app/claimLedger';
import { createDelegation, loadDelegation } from '../src/app/delegation';
import { createExchange, type ExchangeDeps, type IssueDraft } from '../src/app/exchange';
import type { ExchangeView } from '../src/app/exchangeView';
import { createMaterials, MAX_BLOCKS } from '../src/app/materials';
import { conflictBetween, endorseClaim, holderOf, isAuthentic, issueClaim, isExpired, judge } from '../src/net/claims';
import { isDisputeRecord, isSignedClaim, MAX_ENDORSEMENTS } from '../src/net/claimShape';
import { priorityFor } from '../src/net/policy';
import type { AuthedLink, Transport } from '../src/net/transport';
import { isLinkPayload } from '../src/net/validator';
import { useTownStore } from '../src/state/useTownStore';
import { createYjsWorld, type YjsWorld } from '../src/state/yjsWorld';
import type { ClaimTerms, DisputeRecord, LinkPayload, SignedClaim } from '../src/types/protocol';
import { newSigner, wait } from './helpers';

const NOW = 1_800_000_000_000;
const [issuer, holder, third, fourth] = [newSigner(), newSigner(), newSigner(), newSigner()];
const terms = (patch: Partial<ClaimTerms> = {}): Omit<ClaimTerms, 'issuerPeerId'> => ({
  claimId: crypto.randomUUID(), issuerName: '甲', beneficiaryPeerId: holder.peerId, kind: 'materials', amount: 20, description: '', transferable: true, burnOnRedeem: true, issuedAt: NOW, ...patch,
});
const claimOf = (patch: Partial<ClaimTerms> = {}) => issueClaim(issuer, terms(patch));
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe('承诺函的签名链', () => {
  test('签发、转手、交还都可验证，改动任何一处即失效', () => {
    const claim = claimOf(); const passed = endorseClaim(holder, claim, third.peerId, NOW + 1); const back = endorseClaim(third, passed, issuer.peerId, NOW + 2);
    for (const c of [claim, passed, back]) { expect(isSignedClaim(c)).toBe(true); expect(isAuthentic(c)).toBe(true); } expect([claim, passed, back].map(holderOf)).toEqual([holder.peerId, third.peerId, issuer.peerId]);
    expect(isAuthentic({ ...claim, terms: { ...claim.terms, amount: 500 } })).toBe(false); expect(isAuthentic({ ...passed, endorsements: [{ ...passed.endorsements[0]!, to: fourth.peerId }] })).toBe(false); expect(isAuthentic(endorseClaim(third, claim, fourth.peerId, NOW))).toBe(false); expect(isAuthentic(endorseClaim(issuer, back, fourth.peerId, NOW))).toBe(false);
  });
  test('别处的背书搬不过来；不可转让的函只能交还签发人', () => {
    const [a, b] = [claimOf(), claimOf()]; expect(isAuthentic({ ...b, endorsements: endorseClaim(holder, a, third.peerId, NOW).endorsements })).toBe(false);
    const personal = claimOf({ transferable: false }); expect(isAuthentic(endorseClaim(holder, personal, third.peerId, NOW))).toBe(false); expect(isAuthentic(endorseClaim(holder, personal, issuer.peerId, NOW))).toBe(true);
  });
  test('形状校验挡下离谱的条款', () => {
    const claim = claimOf(); const bad = (patch: object) => expect(isSignedClaim({ ...claim, terms: { ...claim.terms, ...patch } })).toBe(false);
    bad({ amount: 0 }); bad({ amount: 513 }); bad({ amount: 1.5 }); bad({ kind: 'coin' }); bad({ kind: 'custom_pact', amount: 2 }); bad({ burnOnRedeem: false }); bad({ beneficiaryPeerId: issuer.peerId }); bad({ expiresAt: NOW }); bad({ description: '长'.repeat(121) });
    expect(isSignedClaim(null)).toBe(false); expect(isSignedClaim({ ...claim, signature: 'x' })).toBe(false); expect(isSignedClaim({ ...claim, endorsements: Array(MAX_ENDORSEMENTS + 1).fill(endorseClaim(holder, claim, third.peerId, NOW).endorsements[0]) })).toBe(false); expect(isExpired(claimOf({ expiresAt: NOW + 5 }), NOW + 5)).toBe(true);
  });
});

describe('举证的判定', () => {
  const record = (patch: Partial<DisputeRecord>): DisputeRecord => ({ id: 'd', complainantPeerId: third.peerId, complainantName: '丙', accusedPeerId: holder.peerId, reason: 'double_spend', claim: claimOf(), note: '', createdAt: NOW, ...patch });
  test('同一张给了两个人：签名足以定案；栽赃给别人不成立', () => {
    const claim = claimOf(); const [x, y] = [endorseClaim(holder, claim, third.peerId, NOW), endorseClaim(holder, claim, fourth.peerId, NOW)]; expect(conflictBetween(x, y)).toEqual({ peerId: holder.peerId, isReturnInvolved: false });
    expect(judge(record({ claim: x, counter: y }))).toBe('proven'); expect(judge(record({ claim: x, counter: y, accusedPeerId: issuer.peerId }))).toBe('forged'); expect(judge(record({ claim: x }))).toBe('forged'); expect(judge(record({ claim: x, counter: x }))).toBe('forged'); expect(judge(record({ claim: x, counter: claimOf() }))).toBe('forged');
    expect(judge(record({ claim: x, counter: endorseClaim(holder, claim, issuer.peerId, NOW) }))).toBe('authentic'); expect(conflictBetween(x, endorseClaim(holder, claim, third.peerId, NOW + 9))).toBeNull();
  });
  test('拒兑只能证明函是真的；假函与无关的人不成立', () => {
    const claim = claimOf(); const refused = record({ reason: 'refused_redeem', claim, accusedPeerId: issuer.peerId }); expect(isDisputeRecord(refused)).toBe(true); expect(judge(refused)).toBe('authentic'); expect(judge({ ...refused, accusedPeerId: fourth.peerId })).toBe('forged'); expect(judge({ ...refused, claim: { ...claim, signature: '0'.repeat(128) } })).toBe('forged');
    expect(isDisputeRecord({ ...refused, reason: 'x' })).toBe(false); expect(isDisputeRecord({ ...refused, accusedPeerId: refused.complainantPeerId })).toBe(false);
  });
  test('举证随世界同步，别人不能冒名张贴', async () => {
    const signers = [third, fourth]; const worlds: YjsWorld[] = []; const links = signers.map((s, i) => ({ id: `l${i}`, peerId: s.peerId, interest: ['0_0'] }) as unknown as AuthedLink);
    signers.forEach((s, i) => worlds.push(createYjsWorld({ signer: s, onChange: () => {}, links: () => links.filter((_, j) => j !== i), send: (to, p) => queueMicrotask(() => worlds[links.indexOf(to)]!.receive(p, links[i]!)) }))); const [a, b] = worlds as [YjsWorld, YjsWorld];
    a.setWindow(['0_0']); b.setWindow(['0_0']); await wait(60); const real = record({ reason: 'refused_redeem', accusedPeerId: issuer.peerId, createdAt: Date.now() }); await a.addDispute('0_0', real); await vi.waitFor(() => expect(b.view('0_0').disputes).toEqual([real]));
    await b.addDispute('0_0', { ...real, id: 'fake' }); await wait(60); expect(a.view('0_0').disputes.map((d) => d.id)).toEqual(['d']); worlds.forEach((w) => w.close());
  });
});

describe('账簿', () => {
  test('收函只认归我的、由上家亲手交来的、没过期的', () => {
    const claim = claimOf(); const take = (l: Ledger, c: SignedClaim, me = holder.peerId, from = issuer.peerId, now = NOW) => receive(l, c, me, from, now); const got = take(EMPTY_LEDGER, claim); expect(got.receipt).toBe('added'); expect(take(got.ledger, claim).receipt).toBe('known');
    expect(take(EMPTY_LEDGER, claim, third.peerId).receipt).toBe('invalid'); expect(take(EMPTY_LEDGER, claim, holder.peerId, fourth.peerId).receipt).toBe('invalid'); expect(take(EMPTY_LEDGER, claimOf({ expiresAt: NOW + 1 }), holder.peerId, issuer.peerId, NOW + 2).receipt).toBe('invalid');
    expect(take({ ...EMPTY_LEDGER, holdings: Array.from({ length: MAX_HOLDINGS }, () => ({ claim })).map((h, i) => ({ claim: { ...h.claim, signature: String(i) } })) }, claim).receipt).toBe('full');
  });
  test('转出去又转回来以长的为准；与留底矛盾时记下另一份', () => {
    const claim = claimOf(); const out = endorseClaim(holder, claim, third.peerId, NOW); const ledger = give({ ...EMPTY_LEDGER, holdings: [{ claim }] }, out); expect(ledger).toMatchObject({ holdings: [], given: [out] });
    const back = endorseClaim(third, out, holder.peerId, NOW + 1); const again = receive(ledger, back, holder.peerId, third.peerId, NOW); expect(again.ledger.holdings).toEqual([{ claim: back }]);
    const other = endorseClaim(third, endorseClaim(fourth, endorseClaim(third, out, fourth.peerId, NOW), third.peerId, NOW), holder.peerId, NOW); expect(receive(again.ledger, other, holder.peerId, third.peerId, NOW).ledger.holdings[0]!.counter).toEqual(back);
  });
  test('签发人验收：没签过、已兑付、重发、过期各有说法', () => {
    const claim = claimOf({ expiresAt: NOW + 100 }); const mine = recordIssued(EMPTY_LEDGER, claim); const back = endorseClaim(holder, claim, issuer.peerId, NOW); const check = (l: Ledger, c: SignedClaim, from = holder.peerId, now = NOW) => appraise(l, c, issuer.peerId, from, now);
    expect(check(mine, back)).toEqual({ ok: true, isRepeat: false }); expect(check(mine, claim)).toMatchObject({ reason: 'invalid_chain' }); expect(check(mine, back, fourth.peerId)).toMatchObject({ reason: 'invalid_chain' }); expect(check(EMPTY_LEDGER, back)).toMatchObject({ reason: 'unavailable' }); expect(check(mine, back, holder.peerId, NOW + 200)).toMatchObject({ reason: 'expired' }); expect(appraise(mine, back, third.peerId, holder.peerId, NOW)).toMatchObject({ reason: 'invalid_chain' });
    const burned = burn(mine, back); expect(check(burned, back)).toEqual({ ok: true, isRepeat: true }); const twice = endorseClaim(third, endorseClaim(holder, claim, third.peerId, NOW), issuer.peerId, NOW); expect(check(burned, twice, third.peerId)).toEqual({ ok: false, reason: 'already_burned', counter: back });
    expect(receive(mine, back, issuer.peerId, holder.peerId, NOW).receipt).toBe('returned');
  });
  test('读档容错；签发太多时先忘掉已了结的', () => {
    expect(parseLedger(null)).toEqual(EMPTY_LEDGER); const claim = claimOf(); expect(parseLedger({ holdings: [{ claim }, null, 3], issued: [{ claim, burned: 'x' }, {}], given: ['x', claim] })).toMatchObject({ holdings: [{ claim }], issued: [{ claim }], given: [claim] });
    const filler = Array.from({ length: 300 }, (_, i) => ({ claim: { ...claim, signature: `s${i}` }, ...(i === 7 && { burned: claim }) })); const next = recordIssued({ ...EMPTY_LEDGER, issued: filler }, claimOf()); expect(next.issued).toHaveLength(300); expect(next.issued.some((i) => i.burned)).toBe(false);
  });
});

describe('在人与人之间流通', () => {
  type Town = ReturnType<typeof townOf>;
  /** 几个人连成一片，消息同步送达；down 里的人断线 */
  const townOf = (names: string[]) => {
    const down = new Set<string>(); const wire: LinkPayload[] = []; const disputes: DisputeRecord[] = []; const asked: { requestId: string; prompt: string }[] = [];
    const people = names.map((name) => {
      const signer = newSigner(); const state = { canServe: true };
      const link = (peerId: string) => ({ peerId, device: 'd' }) as unknown as AuthedLink; const reachable = () => people.filter((p) => p.id !== signer.peerId && !down.has(p.id) && !down.has(signer.peerId));
      const transport = { links: () => reachable().map((p) => link(p.id)), linkOf: (id: string) => reachable().some((p) => p.id === id) ? link(id) : undefined, send: (to: AuthedLink, payload: LinkPayload) => { expect(isLinkPayload(payload, signer.peerId)).toBe(true); wire.push(payload); people.find((p) => p.id === to.peerId)!.exchange.onEvent(payload as never, link(signer.peerId)); } };
      const materials = createMaterials({ blocks: 100, day: new Date().toLocaleDateString('sv'), visited: [] });
      const deps: ExchangeDeps = { signer, transport: () => transport as unknown as Transport, materials, displayName: () => name, isHidden: (id) => id === 'ghost', serve: (_, requestId, prompt) => { if (state.canServe) asked.push({ requestId, prompt }); return state.canServe; }, expect: vi.fn(), publishDispute: async (d) => void disputes.push(d) };
      const exchange = createExchange(null, deps); let flip = false;
      /** 界面状态是全局的，借一次刷新读出此人的那份 */
      const view = (): ExchangeView => { flip = !flip; exchange.onDisputes(flip ? [{ id: 'x', complainantPeerId: 'ghost' } as DisputeRecord] : []); return useTownStore.getState().exchange; };
      return { id: signer.peerId, signer, exchange, materials, state, deps, view };
    });
    return { people, down, wire, disputes, asked };
  };
  const draft = (to: string, patch: Partial<IssueDraft> = {}): IssueDraft => ({ to, kind: 'materials', amount: 30, description: '', isTransferable: true, isOneTime: true, days: 7, ...patch });
  let town: Town; beforeEach(() => { town = townOf(['甲', '乙', '丙']); });
  const heldBy = (p: Town['people'][number]) => p.view().holdings.map((h) => h.claim.signature);

  test('建材经由函件换手：甲签给乙，乙转给丙，丙找甲兑，只兑一次', () => {
    const [a, b, c] = town.people as [Town['people'][0], Town['people'][0], Town['people'][0]]; expect(a.exchange.issue(draft(b.id))).toBeNull(); const [id] = heldBy(b) as [string]; expect(b.exchange.transfer(id, c.id)).toBeNull(); expect(heldBy(b)).toEqual([]); expect(heldBy(c)).toEqual([id]); expect(b.exchange.redeem(id)).toContain('不在你手里');
    expect(c.exchange.redeem(id)).toBeNull(); expect([a, b, c].map((p) => p.materials.blocks())).toEqual([70, 100, 130]); expect(heldBy(c)).toEqual([]); expect(a.view().issued[0]!.burned).toBeDefined();
    const request = town.wire.find((p) => p.type === 'claim_redeem_request')!; a.exchange.onEvent(request as never, { peerId: c.id } as AuthedLink); expect(a.materials.blocks()).toBe(70); expect(c.materials.blocks()).toBe(130);
  });
  test('一券两转：后到的人兑不了，拿到矛盾的签名后可以举证定案', async () => {
    const [a, b, c] = town.people as [Town['people'][0], Town['people'][0], Town['people'][0]]; a.exchange.issue(draft(b.id)); const [{ claim }] = b.view().holdings as [{ claim: SignedClaim }]; b.exchange.redeem(claim.signature);
    c.exchange.onEvent({ type: 'claim_transfer', claim: endorseClaim(b.signer, claim, c.id, Date.now()) }, { peerId: b.id } as AuthedLink); const [id] = heldBy(c) as [string]; expect(await c.exchange.accuse(id, 'double_spend', '')).toContain('还没有');
    c.exchange.redeem(id); expect(c.view().holdings[0]).toMatchObject({ rejected: 'already_burned', counter: expect.anything() }); expect(a.materials.blocks()).toBe(70); expect(await c.exchange.accuse(id, 'double_spend', ' 骗我 ')).toBeNull(); expect(town.disputes[0]).toMatchObject({ accusedPeerId: b.id, note: '骗我' }); expect(isDisputeRecord(town.disputes[0])).toBe(true); expect(judge(town.disputes[0]!)).toBe('authentic');
    a.exchange.onDisputes(town.disputes); expect(useTownStore.getState().exchange.disputes).toMatchObject([{ verdict: 'authentic' }]);
  });
  test('签发人拿不出来就如实拒绝，函仍在对方手里，可以举证或以后再兑', async () => {
    const [a, b] = town.people as [Town['people'][0], Town['people'][0]]; a.exchange.issue(draft(b.id, { amount: 150 })); const [id] = heldBy(b) as [string]; b.exchange.redeem(id); expect(b.view().holdings[0]!.rejected).toBe('insufficient'); expect(b.materials.blocks()).toBe(100); expect(b.exchange.transfer(id, town.people[2]!.id)).toContain('不能再转');
    await b.exchange.accuse(id, 'refused_redeem', ''); expect(judge(town.disputes[0]!)).toBe('authentic'); a.materials.settle(-100); b.exchange.redeem(id); expect([a, b].map((p) => p.materials.blocks())).toEqual([50, 250]);
  });
  test('约定要签发人亲口确认；拒绝后可重提', () => {
    const [a, b] = town.people as [Town['people'][0], Town['people'][0]]; expect(a.exchange.issue(draft(b.id, { kind: 'custom_pact' }))).toContain('答应了什么'); a.exchange.issue(draft(b.id, { kind: 'custom_pact', description: '周五点亮灯塔' })); const [id] = heldBy(b) as [string]; b.exchange.redeem(id); b.exchange.redeem(id); const [request, ...more] = a.view().requests; expect(more).toEqual([]);
    a.exchange.respond(request!.requestId, false); expect(b.view().holdings[0]!.rejected).toBe('declined'); b.exchange.redeem(id); a.exchange.respond(a.view().requests[0]!.requestId, true); expect(heldBy(b)).toEqual([]); a.exchange.respond('没有', true);
  });
  test('推理券：答出来才作废；长期券可反复用；忙不过来时留着', () => {
    const [a, b] = town.people as [Town['people'][0], Town['people'][0]]; a.exchange.issue(draft(b.id, { kind: 'proxy_inference' })); const [id] = heldBy(b) as [string]; expect(b.exchange.redeem(id, ' ')).toContain('问题'); b.exchange.redeem(id, '先修桥吗'); expect(town.asked).toMatchObject([{ prompt: '先修桥吗' }]); expect(b.deps.expect).toHaveBeenCalled(); b.exchange.redeem(id, '再问'); expect(town.asked).toHaveLength(1); expect(b.view().holdings[0]!.rejected).toBe('unavailable');
    a.exchange.onServed(town.asked[0]!.requestId, false); expect(heldBy(b)).toEqual([id]); b.exchange.redeem(id, '再问'); a.exchange.onServed(town.asked[1]!.requestId, true); expect(heldBy(b)).toEqual([]); a.exchange.onServed('没有', true);
    a.exchange.issue(draft(b.id, { kind: 'proxy_inference', isOneTime: false })); const [pass] = heldBy(b) as [string]; for (let i = 2; i < 4; i += 1) { b.exchange.redeem(pass, '又来'); a.exchange.onServed(town.asked[i]!.requestId, true); } expect(heldBy(b)).toEqual([pass]); a.state.canServe = false; b.exchange.redeem(pass, 'x'); expect(b.view().holdings[0]!.rejected).toBe('unavailable');
  });
  test('各种办不到的情形给出说法', () => {
    const [a, b, c] = town.people as [Town['people'][0], Town['people'][0], Town['people'][0]]; town.down.add(b.id); expect(a.exchange.issue(draft(b.id))).toContain('在场'); town.down.clear(); a.exchange.issue(draft(b.id, { isTransferable: false })); const [id] = heldBy(b) as [string]; expect(b.exchange.transfer(id, c.id)).toContain('不可转让'); expect(b.exchange.transfer('无', c.id)).toContain('不在');
    town.down.add(a.id); expect(b.exchange.redeem(id)).toContain('不在附近'); expect(a.exchange.resend(id)).toContain('不在附近'); town.down.clear(); expect(a.exchange.resend(id)).toBeNull(); expect(heldBy(b)).toEqual([id]); b.materials.settle(-MAX_BLOCKS); expect(b.exchange.redeem(id)).toContain('放不下');
    vi.useFakeTimers(); vi.setSystemTime(Date.now() + 8 * 86_400_000); expect(b.exchange.redeem(id)).toContain('过期'); b.exchange.discard(id); expect(heldBy(b)).toEqual([]);
    a.exchange.issue(draft(b.id)); const [next] = heldBy(b) as [string]; expect(b.exchange.transfer(next, a.id)).toContain('兑付'); town.down.add(c.id); expect(b.exchange.transfer(next, c.id)).toContain('在场');
  });
});

describe('信用与调度', () => {
  test('持函优先：凭函者排最前；只帮信任的人也得认自己签的函', () => {
    const who = { score: 0, isTrusted: false, opinion: 0 }; const top = { ...who, score: 500 }; expect(priorityFor('claims', { ...who, hasClaim: true })!).toBeGreaterThan(priorityFor('claims', top)!); expect(priorityFor('trusted', { ...who, hasClaim: true })).toBe(0); expect(priorityFor('trusted', who)).toBeNull();
  });
  test('失信标记只影响帮忙与收函，不隐藏对方；参考与取消都立即生效', async () => {
    const pub = newSigner(); const sent: LinkPayload[] = []; const target = third.peerId;
    const d = createDelegation(await loadDelegation(), { peerId: holder.peerId, transport: () => ({ broadcast: (p: LinkPayload) => void sent.push(p), send: vi.fn() }) as unknown as Transport, displayName: () => '乙', stances: () => ({ trusted: [target], muted: [] }) });
    d.onList(pub.sign<LinkPayload>({ type: 'trust_list', name: '公', entries: [{ target, stance: -1, tag: 'defaulted', refDisputeId: 'd1' }] })); expect(d.creditOf(target)).toBe(0); d.follow(pub.peerId, 1); expect(d.creditOf(target)).toBe(-1); expect(d.opinion(target)).toBe(0); d.follow(pub.peerId, 0); expect(d.creditOf(target)).toBe(0);
    d.setPublishing(true); d.setCredit(target, 'defaulted', 'd1'); expect(sent.at(-1)).toMatchObject({ entries: [{ target, stance: -1, tag: 'defaulted', refDisputeId: 'd1' }] }); expect(isLinkPayload(sent.at(-1), holder.peerId)).toBe(true); expect(d.creditOf(target)).toBe(-1); expect(useTownStore.getState().credits).toEqual({ [target]: 'defaulted' });
    d.setCredit(target, 'reliable'); expect(d.creditOf(target)).toBe(1); d.setCredit(target, null); expect(sent.at(-1)).toMatchObject({ entries: [{ target, stance: 1 }] }); d.setCredit(holder.peerId, 'reliable'); expect(d.creditOf(holder.peerId)).toBe(0); await wait(20);
  });
});
