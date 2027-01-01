import { describe, expect, it } from 'vitest';
import {
  appraise,
  BALLOT_CLOCK_GRACE_MS,
  BELL_LANDMARK_POS,
  canAcceptBallotCommit,
  canAcceptBallotReveal,
  canOpenContainer,
  clarityAt,
  clampBubble,
  computeChunkMerkleRoot,
  createEchoLedger,
  createReputation,
  createRitualTracker,
  createSigner,
  createTrustNetwork,
  DAMAGE_COOLDOWN_MS,
  DAMAGE_PROP_COOLDOWN_MS,
  EMPTY_LEDGER,
  endorseCoreClaim,
  extractFirstBalancedJson,
  extractFirstBalancedJsonArray,
  garble,
  generateSecretKeyHex,
  isHeavyTool,
  isSmelterFuelItem,
  isSmelterInputItem,
  isValidTurnEndpoint,
  issueCoreClaim,
  LIGHTHOUSE_SCORE,
  opinionOf,
  parseLedger,
  priorityFor,
  receive,
  recordIssued,
  RESONATORS,
  RITUAL_HOLD_MS,
  SALVAGE_MIN_RATIO,
  schedulerToServeMode,
  serveModeToScheduler,
  signCheckpoint,
  spillMaterialsOnBreak,
  SYSTEM_PEER,
  verifyCheckpoint,
  type BallotCommit,
  type BallotPoll,
  type BallotReveal,
  type CoreTransformPacket,
  type PeerId,
  type SignedEnvelope,
  type StorageAdapter,
  type TransportAdapter,
} from '../packages/core/src/index';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';
import { runDoctor } from '../packages/daemon/src/fleet/doctor';
import { parseDayPlan, parseReflections } from '../src/agent/planner';
import { parseAffordanceOutput } from '../src/agent/prompt';
import { fromBase64, toBase64 } from '../src/state/base64';
import { applyTransform, actors, createActor, interpolateRemotes, selvesOf, showEmote, toPacket } from '../src/state/actors';
import { buildChronicleEntries } from '../src/state/chronicle';
import { parseCustomIceJson } from '../src/net/turn';
import { acquireTabLease } from '../src/crypto/tabLease';
import { house, library } from '../src/world/buildings';
import { buildCatalogHeroModel, hasCatalogHeroModel } from '../src/world/artifactModels';
import { buildChunkGeometry } from '../src/world/terrainGeometry';
import { millSails, wonder } from '../src/world/wonders';
import { resolveCrosshairTarget } from '../src/world/crosshairTarget';
import { classifySmelterInsert } from '../src/world/directActions';
import { newSigner, wait } from './helpers';

const makeMemoryStorage = (): StorageAdapter => {
  const map = new Map<string, unknown>();
  return {
    get: async <T>(k: string) => map.get(k) as T | undefined,
    set: async <T>(k: string, v: T) => { map.set(k, v); },
    delete: async (k: string) => { map.delete(k); },
    keys: async (prefix = '') => [...map.keys()].filter((k) => k.startsWith(prefix)),
  };
};

interface MockTransport extends TransportAdapter {
  emitIncoming: (env: SignedEnvelope<unknown>, from: PeerId) => void;
  emitTransform: (pkt: CoreTransformPacket, from: PeerId) => void;
  sent: Array<{ to: PeerId; env: SignedEnvelope<unknown> }>;
  broadcasts: SignedEnvelope<unknown>[];
  addPeer: (p: PeerId) => void;
}

const makeMockTransport = (kind: TransportAdapter['kind'] = 'node-datachannel'): MockTransport => {
  const peers = new Set<PeerId>();
  const handlers = new Set<(env: SignedEnvelope<unknown>, from: PeerId) => void>();
  const tfHandlers = new Set<(pkt: CoreTransformPacket, from: PeerId) => void>();
  const sent: Array<{ to: PeerId; env: SignedEnvelope<unknown> }> = [];
  const broadcasts: SignedEnvelope<unknown>[] = [];
  return {
    kind,
    sent,
    broadcasts,
    addPeer: (p: PeerId) => peers.add(p),
    emitIncoming: (env: SignedEnvelope<unknown>, from: PeerId) => handlers.forEach((h) => h(env, from)),
    emitTransform: (pkt: CoreTransformPacket, from: PeerId) => tfHandlers.forEach((h) => h(pkt, from)),
    start: async () => {},
    stop: async () => {},
    setChunks: () => {},
    send: (to: PeerId, env: SignedEnvelope<unknown>) => { sent.push({ to, env }); },
    broadcast: (env: SignedEnvelope<unknown>) => { broadcasts.push(env); },
    onMessage: (h: (env: SignedEnvelope<unknown>, from: PeerId) => void) => {
      handlers.add(h);
      return () => handlers.delete(h);
    },
    onTransform: (h: (pkt: CoreTransformPacket, from: PeerId) => void) => {
      tfHandlers.add(h);
      return () => tfHandlers.delete(h);
    },
    sendTransform: (_p: CoreTransformPacket) => {},
    peers: () => [...peers],
  } as unknown as MockTransport;
};

describe('Wave 3A core parity, claim safety, trust/policy, ritual/echo, and combat/ballot/checkpoint', () => {
  it('shares balanced JSON extraction, base64, SYSTEM_PEER, TURN [::1], smelter helpers, and doctor probes', async () => {
    expect(extractFirstBalancedJson('pre {"choiceIndex": 1, "speech": "ok {not end}"} trailing {bad}')).toBe(
      '{"choiceIndex": 1, "speech": "ok {not end}"}',
    );
    expect(extractFirstBalancedJsonArray('prefix [{"startHour":8,"endHour":12,"goal":"hi","preferredKind":"stroll"}] [noise]')).toBe(
      '[{"startHour":8,"endHour":12,"goal":"hi","preferredKind":"stroll"}]',
    );
    expect(parseAffordanceOutput('{"choiceIndex":2,"speech":"hello"} ignore {oops}', 5)).toEqual({
      choiceIndex: 2,
      speech: 'hello',
    });
    expect(parseDayPlan('[{"startHour":9,"endHour":11,"goal":"read","preferredKind":"read_note"}] [trailing]')).toHaveLength(1);
    expect(parseReflections('["Keep helping neighbors"] [noise]')).toEqual(['Keep helping neighbors']);

    const bytes = new Uint8Array([0, 1, 2, 250, 254, 255]);
    expect(Array.from(fromBase64(toBase64(bytes)))).toEqual(Array.from(bytes));
    expect(SYSTEM_PEER).toBe('0'.repeat(64));

    expect(isValidTurnEndpoint('http://[::1]:3478/turn')).toBe(true);
    expect(isValidTurnEndpoint('http://127.0.0.1:3478/turn')).toBe(true);
    expect(isValidTurnEndpoint('http://example.com/turn')).toBe(false);

    expect(isSmelterFuelItem('charcoal')).toBe(true);
    expect(isSmelterFuelItem('iron_ore')).toBe(false);
    expect(isSmelterInputItem('iron_ore')).toBe(true);
    expect(classifySmelterInsert('charcoal')).toBe('fuel');
    expect(classifySmelterInsert('iron_ore')).toBe('input');
    expect(classifySmelterInsert('timber')).toBe('fuel');
    expect(classifySmelterInsert('timber', { altKey: true })).toBe('input');

    const report = await runDoctor({ skipNetwork: true, llmBaseUrl: 'http://127.0.0.1:1' });
    expect(Array.isArray(report.checks)).toBe(true);
  });

  it('unifies hearing attenuation, echo quorum, and ritual tracker in core and daemon', async () => {
    expect(clarityAt(10)).toBe(1);
    expect(clarityAt(35)).toBeCloseTo(0.5, 5);
    expect(clarityAt(40)).toBe(0);
    expect(garble('你好世界测试一下', 1)).toBe('你好世界测试一下');
    expect(garble('你好世界测试一下', 0.2)).toContain('·');
    expect(clampBubble('字'.repeat(150)).length).toBeLessThanOrEqual(100);

    const a = newSigner();
    const b = newSigner();
    const c = newSigner();
    const echo = createEchoLedger<string>();
    echo.record(a.peerId, 1, { entry: 'hi', pos: { x: 0, y: 0, z: 0 }, at: 1_000 });
    expect(echo.echo(a.peerId, 1, a.peerId, 2_000, () => true)).toBeNull();
    expect(echo.echo(a.peerId, 1, b.peerId, 2_000, () => false)).toBeNull();
    expect(echo.echo(a.peerId, 1, b.peerId, 2_000, () => true)).toBeNull();
    expect(echo.echo(a.peerId, 1, b.peerId, 2_500, () => true)).toBeNull();
    expect(echo.echo(a.peerId, 1, c.peerId, 3_000, () => true)).toBe('hi');

    const ritual = createRitualTracker();
    ritual.pulse('bp', 'a', 10_000);
    ritual.pulse('bp', 'b', 10_000);
    ritual.pulse('bp', 'c', 10_000);
    expect(ritual.read('bp', RESONATORS, 1_000).heldMs).toBe(0);
    expect(ritual.read('bp', RESONATORS, 1_000 + RITUAL_HOLD_MS).heldMs).toBe(RITUAL_HOLD_MS);
    expect(ritual.read('bp', RESONATORS, 12_000).present).toEqual([]);

    // Daemon proximity cutoff (>38m dropped) & garble (32-38m)
    let t = 1_800_000_000_000;
    const tr = makeMockTransport('node-datachannel');
    const aClk = createSigner(generateSecretKeyHex(), () => t);
    const daemon = await createDaemonCitizen({
      secretKeyHex: generateSecretKeyHex(),
      displayName: 'EarBot',
      storage: makeMemoryStorage(),
      transport: tr,
      now: () => t,
      nativeStepMs: 0,
    });
    await daemon.start();
    tr.addPeer(aClk.peerId);
    tr.emitIncoming(aClk.sign({ type: 'chat', actorId: `${aClk.peerId.slice(0, 24)}:self`, channel: 'proximity', text: 'Too far away to hear', pos: { x: 0, y: 0, z: 50 } }), aClk.peerId);
    tr.emitIncoming(aClk.sign({ type: 'chat', actorId: `${aClk.peerId.slice(0, 24)}:self`, channel: 'proximity', text: 'Muffled words across the square', pos: { x: 0, y: 0, z: 44 } }), aClk.peerId);
    await wait(20);
    const heard = (daemon.readResource('town://chat') as Array<{ text: string }>).map((m) => m.text);
    expect(heard).not.toContain('Too far away to hear');
    expect(heard.some((m) => m.includes('·'))).toBe(true);

    // Bell landmark reach enforced on daemon
    expect((await daemon.callTool('ring_bell', { text: 'Far bell' })).error).toBe('too_far_from_bell');
    await daemon.callTool('move_to', { x: BELL_LANDMARK_POS.x, z: BELL_LANDMARK_POS.z });
    expect((await daemon.callTool('ring_bell', { text: 'Near bell' })).ok).toBe(true);
    await daemon.stop();
  });

  it('persists claimLedger across restarts, refuses fake proxy_inference burns, delivers materials, and supports idempotent repeat acks', async () => {
    let t = 1_800_000_000_000;
    const storage = makeMemoryStorage();
    const key = generateSecretKeyHex();
    const tr = makeMockTransport('node-datachannel');
    const holder = createSigner(generateSecretKeyHex(), () => t);
    tr.addPeer(holder.peerId);

    // No onProxyPrompt handler wired -> proxy_inference must reject unavailable & NOT burn!
    const daemon = await createDaemonCitizen({
      secretKeyHex: key,
      displayName: 'BankBot',
      storage,
      transport: tr,
      now: () => t,
      nativeStepMs: 0,
    });
    await daemon.start();
    const proxyIssue = await daemon.callTool('issue_claim', {
      beneficiaryPeerId: holder.peerId,
      kind: 'proxy_inference',
      description: 'no llm',
      burnOnRedeem: true,
    });
    expect(proxyIssue.ok).toBe(true);
    const proxyClaim = (proxyIssue.data as { claim: Parameters<typeof endorseCoreClaim>[1] }).claim;
    const proxyBack = endorseCoreClaim(holder, proxyClaim, daemon.peerId, t + 10);
    tr.emitIncoming(holder.sign({ type: 'claim_redeem_request', claim: proxyBack, requestId: 'r-no-llm', promptText: 'hi?' }), holder.peerId);
    await wait(20);
    const noLlmAck = tr.sent.find((s) => (s.env.payload as { requestId?: string }).requestId === 'r-no-llm')!.env.payload as { accepted: boolean; rejectReason?: string };
    expect(noLlmAck).toMatchObject({ accepted: false, rejectReason: 'unavailable' });

    // Materials claim deducts materials, burns, and gives idempotent ack on identical repeat endorsement
    const matIssue = await daemon.callTool('issue_claim', {
      beneficiaryPeerId: holder.peerId,
      kind: 'materials',
      amount: 10,
      description: '10 timber',
      burnOnRedeem: true,
    });
    const matClaim = (matIssue.data as { claim: Parameters<typeof endorseCoreClaim>[1] }).claim;
    const matBack = endorseCoreClaim(holder, matClaim, daemon.peerId, t + 20);
    const beforeMats = (daemon.readResource('town://self') as { materials: number }).materials;
    tr.emitIncoming(holder.sign({ type: 'claim_redeem_request', claim: matBack, requestId: 'r-mat-1' }), holder.peerId);
    await wait(20);
    expect((daemon.readResource('town://self') as { materials: number }).materials).toBe(beforeMats - 10);
    // Identical repeat endorsement -> idempotent accepted ack without double-deducting
    tr.emitIncoming(holder.sign({ type: 'claim_redeem_request', claim: matBack, requestId: 'r-mat-repeat' }), holder.peerId);
    await wait(20);
    expect((daemon.readResource('town://self') as { materials: number }).materials).toBe(beforeMats - 10);
    const repeatAck = tr.sent.find((s) => (s.env.payload as { requestId?: string }).requestId === 'r-mat-repeat')!.env.payload as { accepted: boolean };
    expect(repeatAck.accepted).toBe(true);

    // Custom pact without handler -> unavailable
    const pactIssue = await daemon.callTool('issue_claim', {
      beneficiaryPeerId: holder.peerId,
      kind: 'custom_pact',
      description: 'build bridge',
      burnOnRedeem: true,
    });
    const pactClaim = (pactIssue.data as { claim: Parameters<typeof endorseCoreClaim>[1] }).claim;
    const pactBack = endorseCoreClaim(holder, pactClaim, daemon.peerId, t + 30);
    tr.emitIncoming(holder.sign({ type: 'claim_redeem_request', claim: pactBack, requestId: 'r-pact' }), holder.peerId);
    await wait(20);
    expect((tr.sent.find((s) => (s.env.payload as { requestId?: string }).requestId === 'r-pact')!.env.payload as { accepted: boolean; rejectReason?: string }))
      .toMatchObject({ accepted: false, rejectReason: 'unavailable' });

    // Receive valid claim from holder, persist via stop(), and verify reloaded on restart
    const incomingClaim = issueCoreClaim(holder, {
      claimId: 'persist-1',
      issuerName: 'Holder',
      beneficiaryPeerId: daemon.peerId,
      kind: 'proxy_inference',
      amount: 1,
      description: 'keep me',
      transferable: true,
      burnOnRedeem: true,
      issuedAt: t,
    });
    tr.emitIncoming(holder.sign({ type: 'claim_transfer', claim: incomingClaim }), holder.peerId);
    await wait(20);
    await daemon.stop();

    const reloaded = await createDaemonCitizen({
      secretKeyHex: key,
      displayName: 'BankBot',
      storage,
      transport: makeMockTransport('node-datachannel'),
      now: () => t,
      nativeStepMs: 0,
    });
    await reloaded.start();
    const state = reloaded.readResource('town://claims') as { held: Array<{ terms: { claimId: string } }>; issued: Array<{ claimId: string; burned: boolean }> };
    expect(state.held.some((c) => c.terms.claimId === 'persist-1')).toBe(true);
    expect(state.issued.some((i) => i.claimId === matClaim.terms.claimId && i.burned)).toBe(true);
    await reloaded.stop();

    // Pure core claimLedger sanity checks
    const parsed = parseLedger(EMPTY_LEDGER);
    const issuedLedger = recordIssued(parsed, matClaim);
    expect(appraise(issuedLedger, matBack, daemon.peerId, holder.peerId, t + 25).ok).toBe(true);
    const received = receive(parsed, incomingClaim, daemon.peerId, holder.peerId, t);
    expect(received.receipt).toBe('added');
    expect(receive(parsed, incomingClaim, daemon.peerId, createSigner(generateSecretKeyHex()).peerId, t).receipt).toBe('invalid');
  });

  it('unifies reputation, trust, policy, container gating, midi validation, combat/poise desync, ballot deadlines, and checkpoint merkle checks', async () => {
    const me = newSigner();
    const p1 = newSigner();
    const p2 = newSigner();
    const trust = createTrustNetwork();
    trust.recordSignal(p1.peerId, p2.peerId, true);
    expect(trust.consensus(p2.peerId, [p1.peerId]).isFlagged).toBe(false);
    trust.setMuted(p2.peerId, true);
    expect(trust.isHidden(p2.peerId, [], true)).toBe(true);

    const rep = createReputation({ self: me.peerId, isMuted: trust.isMuted, presenceMs: () => 5 * 60_000, now: () => 10_000 });
    rep.noteServed(p1.peerId);
    rep.noteServed(p1.peerId);
    rep.noteServed(p1.peerId);
    rep.setTrusted(p1.peerId, true);
    expect(rep.record({ voucher: p1.peerId, provider: me.peerId, kind: 'proxy_inference', seq: 1, at: 10_000 })).toBe(true);
    expect(rep.record({ voucher: p1.peerId, provider: me.peerId, kind: 'proxy_inference', seq: 1, at: 10_000 })).toBe(false);
    expect(rep.standing(me.peerId).score).toBe(1);
    expect(LIGHTHOUSE_SCORE).toBe(3);

    expect(serveModeToScheduler(schedulerToServeMode('claim_priority'))).toBe('claim_priority');
    expect(opinionOf(p2.peerId, [{ weight: 1, list: { name: 'L', at: 10_000, entries: [{ target: p2.peerId, stance: -1 }] } }], 10_000)).toBe(-1);
    expect(priorityFor('trusted', { score: 0, isTrusted: false, opinion: 0, hasClaim: false })).toBeNull();
    expect(priorityFor('trusted', { score: 0, isTrusted: false, opinion: 0, hasClaim: true })).toBe(0);
    expect(canOpenContainer({
      id: 'c1', kind: 'crate', chunk: '0_0', pos: { x: 0, y: 0, z: 0 }, rotY: 0, creatorPeerId: p1.peerId,
      capacity: 8, durability: 100, maxDurability: 100, lockKind: 'claim_gated', slots: Array.from({ length: 8 }, () => null),
      createdAt: 1, lastMutatedAt: 1,
    }, me.peerId, { capacity: 12, heldSlot: 0, slots: Array.from({ length: 12 }, () => null) }, { hasValidClaim: true })).toBe(true);

    // Combat/damage/salvage constant alignment
    expect(isHeavyTool('stone_axe')).toBe(true);
    expect(DAMAGE_COOLDOWN_MS).toBe(DAMAGE_PROP_COOLDOWN_MS);
    expect(SALVAGE_MIN_RATIO).toBe(0.4);
    expect(spillMaterialsOnBreak({ timber: 10 }, 0)[0]!.qty).toBe(4);

    // Ballot deadline grace & earliest-commit protection
    const poll: BallotPoll = {
      pollId: 'poll-1', question: 'Q?', options: ['A', 'B'], creatorMasterId: me.peerId,
      createdAt: 1_000, commitDeadline: 100_000, revealDeadline: 200_000,
    };
    const earlyCommit: BallotCommit = { pollId: 'poll-1', masterId: p1.peerId, commitHash: 'a'.repeat(64), ts: 50_000 };
    const lateReplace: BallotCommit = { pollId: 'poll-1', masterId: p1.peerId, commitHash: 'b'.repeat(64), ts: 60_000 };
    expect(canAcceptBallotCommit(poll, earlyCommit, undefined, 50_000)).toBe(true);
    expect(canAcceptBallotCommit(poll, lateReplace, earlyCommit, 60_000)).toBe(false);
    expect(canAcceptBallotCommit(poll, earlyCommit, undefined, 100_000 + BALLOT_CLOCK_GRACE_MS + 1)).toBe(false);
    const reveal: BallotReveal = { pollId: 'poll-1', masterId: p1.peerId, choice: 0, salt: '12345678', ts: 120_000 };
    expect(canAcceptBallotReveal(poll, reveal, 120_000)).toBe(true);
    expect(canAcceptBallotReveal(poll, reveal, 200_000 + BALLOT_CLOCK_GRACE_MS + 1)).toBe(false);

    // Checkpoint expectedMerkleRoot divergence detection
    const rootA = await computeChunkMerkleRoot({ chunkKey: '0_0', placeNames: ['Plaza'] });
    const rootB = await computeChunkMerkleRoot({ chunkKey: '0_0', placeNames: ['Tampered'] });
    const cp = signCheckpoint(me, { chunkKey: '0_0', epoch: 1, timestamp: 1_000, merkleRoot: rootA.merkleRoot, itemCount: 1, signatures: {} });
    expect(verifyCheckpoint(cp, rootA.merkleRoot).ok).toBe(true);
    expect(verifyCheckpoint(cp, rootB.merkleRoot)).toMatchObject({ ok: false, diverged: true });

    // Daemon policy enforcement, actorId-keyed cards, poise desync detection, and invalid MIDI/base64 rejection
    let t = 1_800_000_000_000;
    const tr = makeMockTransport('node-datachannel');
    const p1Clk = createSigner(generateSecretKeyHex(), () => t);
    const p2Clk = createSigner(generateSecretKeyHex(), () => t);
    const daemon = await createDaemonCitizen({
      secretKeyHex: generateSecretKeyHex(),
      displayName: 'PolicyBot',
      storage: makeMemoryStorage(),
      transport: tr,
      now: () => t,
      nativeStepMs: 0,
      onProxyPrompt: async (p) => `ans:${p}`,
    });
    await daemon.start();
    tr.addPeer(p1Clk.peerId);
    expect((await daemon.callTool('set_scheduler_policy', { mode: 'whitelist', whitelistPeerIds: [] })).ok).toBe(true);
    tr.emitIncoming(p1Clk.sign({ type: 'proxy_chat_request', targetAgentActorId: `${daemon.peerId.slice(0, 24)}:self`, requestId: 'wl-1', promptText: 'Hello?' }), p1Clk.peerId);
    await wait(20);
    expect(tr.sent.some((s) => (s.env.payload as { type: string; requestId?: string }).type === 'proxy_decline' && (s.env.payload as { requestId?: string }).requestId === 'wl-1')).toBe(true);

    expect((await daemon.callTool('mint_relic', { title: 'BadB64', ext: '.md', dataBase64: '!!!' })).error).toBe('invalid_base64');
    expect((await daemon.callTool('mint_relic', { title: 'BadMidi', ext: '.mid', dataBase64: toBase64(new Uint8Array([1, 2, 3, 4])) })).error).toBe('invalid_midi');

    // Multiple actors under same peerId stay distinct via actorId keying
    tr.emitTransform({ type: 'transform', actorId: `${p1Clk.peerId.slice(0, 24)}:self`, ownerPeerId: p1Clk.peerId, kind: 'human', displayName: 'Self', avatarSeed: 1, pos: { x: 1, y: 0, z: 8 }, rotY: 0, anim: 'idle', ts: t }, p1Clk.peerId);
    tr.emitTransform({ type: 'transform', actorId: `${p1Clk.peerId.slice(0, 24)}:agent1`, ownerPeerId: p1Clk.peerId, kind: 'agent', displayName: 'Agent1', avatarSeed: 2, pos: { x: 2, y: 0, z: 8 }, rotY: 0, anim: 'idle', ts: t }, p1Clk.peerId);
    expect((daemon.readResource('town://nearby') as Array<{ actorId: string }>)[0]?.actorId).toBe(`${p1Clk.peerId.slice(0, 24)}:self`);

    // 4 heavy strikes knock poise to 0; advancing clock past grace triggers combat_desync incident
    for (let i = 0; i < 4; i += 1) {
      tr.emitIncoming(p1Clk.sign({ type: 'strike', actorId: `${p1Clk.peerId.slice(0, 24)}:self`, targetActorId: `${p2Clk.peerId.slice(0, 24)}:self`, damage: 30, pos: { x: 0, y: 0, z: 8 }, chunk: '0_0' }), p1Clk.peerId);
    }
    t += 5_000;
    tr.emitTransform({ type: 'transform', actorId: `${p2Clk.peerId.slice(0, 24)}:self`, ownerPeerId: p2Clk.peerId, kind: 'human', displayName: 'Tank', avatarSeed: 3, pos: { x: 0, y: 0, z: 9 }, rotY: 0, anim: 'idle', ts: t }, p2Clk.peerId);
    await wait(10);
    expect((daemon.readResource('town://spatial-context') as { recentIncidents: Array<{ kind: string }> }).recentIncidents.some((i) => i.kind === 'combat_desync')).toBe(true);

    await daemon.stop();
  });

  it('covers src/ world buildings, actors, chronicle, turn custom ICE, and tabLease branches', async () => {
    // All 7 roof styles + library geometry
    for (const roof of ['gable', 'snowy', 'tall', 'thatch', 'flat', 'dome', 'cap'] as const) {
      const h = house({ kind: 'house', x: 0, z: 0, rotY: 0, size: [6, 3.5, 5], color: '#eee', accent: '#c53', roof });
      expect(h.solid.length).toBeGreaterThan(5);
    }
    const lib = library({ kind: 'library', x: 0, z: 0, rotY: 0, size: [12, 6, 9], color: '#eadfcf', accent: '#5b7a8c' });
    expect(lib.solid.length).toBeGreaterThan(10);

    // actors.ts lifecycle
    const p = newSigner().peerId;
    actors.clear();
    const rt = createActor({ id: `${p.slice(0, 24)}:self`, ownerPeerId: p, kind: 'human', name: 'A', avatarSeed: 1, pos: { x: 0, y: 0, z: 0 } }, false);
    actors.set(rt.id, rt);
    showEmote(rt, '♪');
    applyTransform(rt, {
      type: 'transform', actorId: rt.id, ownerPeerId: p, kind: 'hybrid_afk', displayName: 'A', avatarSeed: 1,
      pos: { x: 2, y: 0, z: 3 }, rotY: 1, anim: 'walk', emote: '♪', restingSince: 1_000,
      heldItemId: 'timber', heldArtifactId: 'art1', poise: 80, isStaggered: true, hp: 70, hunger: 60, vitalState: 'healthy', ts: 1_000,
    }, 1_100);
    expect(selvesOf(p)).toHaveLength(1);
    interpolateRemotes(1_200);
    const pkt = toPacket(rt, 1_300);
    expect(pkt.kind).toBe('hybrid_afk');
    expect(pkt.restingSince).toBe(1_000);
    applyTransform(rt, { ...pkt, kind: 'agent', restingSince: undefined, emote: undefined }, 1_400);
    expect(rt.restingSince).toBeNull();
    actors.clear();

    // chronicle.ts all source categories
    const entries = buildChronicleEntries({
      artifacts: [
        { artifactId: 'a1', name: 'Box', catalogId: 'ballot_box', parentKind: 'chunk_ground', parentId: '0_0', creatorPeerId: p, holderPeerId: p, stateText: 'open', accessRule: 'public', portable: false, createdAt: 1, lastMutatedAt: 2_000, lastWitnessedAt: 2_000, recentWitnesses: [], historyTail: [] },
        { artifactId: 'a2', name: 'Lamp', parentKind: 'chunk_ground', parentId: '0_0', creatorPeerId: p, holderPeerId: p, stateText: '', accessRule: 'public', portable: false, createdAt: 1_500, lastMutatedAt: 0, lastWitnessedAt: 0, recentWitnesses: [], historyTail: [] },
      ],
      props: [{ id: 'pr1', prefabId: 'bench', pos: { x: 1, y: 0, z: 1 }, rotY: 0, colorHex: '#fff', label: 'Oak', creatorPeerId: p, createdAt: 1_600 }],
      worldLog: [{ id: 'l1', text: 'Founded town', authorPeerId: p, createdAt: 1_700 }],
      incidents: [{ id: 'i1', kind: 'strike', perpetratorPeerId: p, targetId: 'x', chunk: '0_0', pos: { x: 0, y: 0, z: 0 }, eventSeq: 1, eventSignature: 'ab', detail: 'bonk', ts: 1_800 }],
      ballots: [{
        poll: { pollId: 'b1', question: 'Tea?', options: ['Green', 'Black'], creatorMasterId: p, createdAt: 1_900, commitDeadline: 2_000, revealDeadline: 3_000 },
        tally: { pollId: 'b1', phase: 'tallied', sealedCount: 1, revealedCount: 1, rejectedCount: 0, counts: [1, 0], winners: [0] },
      }],
      checkpoints: [{ chunkKey: '0_0', epoch: 1, timestamp: 3_100, merkleRoot: 'a'.repeat(64), itemCount: 2, signatures: { [p]: 'b'.repeat(128) } }],
      crops: [
        { id: 'c1', cropType: 'wheat', lastHarvestedAt: 3_200 },
        { id: 'c2', cropType: 'carrot', lastHarvestedAt: 3_300 },
        { id: 'c3', cropType: 'wheat' },
      ],
      animals: [
        { id: 'an1', species: 'sheep', bornAt: 500, adultAt: 5_000, chunkKey: '0_0' },
        { id: 'an2', species: 'sheep', bornAt: 2_000, adultAt: 2_100, chunkKey: '0_0' },
        { id: 'an3', species: 'sheep', bornAt: 2_000, adultAt: 9_000, chunkKey: '0_0' },
      ],
      relics: [{ id: 'r1', title: 'Song', kind: 'midi', authorId: p, authorName: 'A', createdAt: 3_400, pointerUri: 'https://example.com/a', pointerVerifiedAt: 3_500 }],
      rediscoveredRelics: [{ id: 'rr1', cid: 'c'.repeat(64), title: 'Found', ts: 3_600 }],
    });
    expect(entries.length).toBeGreaterThanOrEqual(10);

    // turn.ts parseCustomIceJson edge cases
    expect(parseCustomIceJson('')).toEqual({ stun: [], turn: [] });
    expect(() => parseCustomIceJson('{bad')).toThrow();
    expect(() => parseCustomIceJson('{}')).toThrow();
    const parsedIce = parseCustomIceJson(JSON.stringify({
      iceServers: [
        null,
        { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.cloudflare.com:3478', 123] },
        { urls: 'turns:turn.example.com:443?transport=tcp', username: 'u', credential: 'p' },
      ],
    }));
    expect(parsedIce.stun).toEqual(['stun:stun.cloudflare.com:3478']);
    expect(parsedIce.turn).toHaveLength(1);

    // tabLease.ts BroadcastChannel conflict, takeover, release & close
    const lease1 = await acquireTabLease({ masterId: p, probeMs: 20 });
    expect(lease1.conflict).toBe(false);
    let takenOver = false;
    const lease2 = await acquireTabLease({ masterId: p, probeMs: 40, onTakenOver: () => { takenOver = true; } });
    expect(lease2.conflict).toBe(true);
    lease2.handle.takeOver();
    await wait(20);
    expect(lease2.handle.isHolder).toBe(true);
    lease1.handle.takeOver();
    await wait(20);
    expect(takenOver).toBe(true);
    lease1.handle.release();
    lease1.handle.close();
    lease2.handle.close();

    // wonders.ts: all 8 wonder builders + millSails
    for (const w of ['pond', 'monolith', 'ruins', 'arch', 'ribs', 'windmill', 'elder', 'spire'] as const) {
      const part = wonder({ kind: 'wonder', wonder: w, x: 0, z: 0, rotY: 0, size: [1, 1, 1], color: '#5f8a55', accent: '#c9bfa9' });
      expect(part.solid.length).toBeGreaterThan(0);
    }
    expect(millSails().length).toBeGreaterThan(0);

    // terrainGeometry.ts: chunk 0_0 (plaza/town) and 1_0 (countryside)
    const g0 = buildChunkGeometry('0_0');
    const g1 = buildChunkGeometry('1_0');
    expect(g0.ground.attributes.position!.count).toBeGreaterThan(0);
    expect(g1.ground.attributes.position!.count).toBeGreaterThan(0);

    // crosshairTarget.ts: containers, ground items, crops, animals, actors, nodes & portal OBB
    const ray = { origin: { x: 0, y: 0.5, z: 4 }, direction: { x: 0, y: 0, z: -1 } };
    expect(resolveCrosshairTarget({
      ray, playerPos: { x: 0, y: 0, z: 3 }, artifacts: [], actors: [], crops: [], animals: [],
      containers: [{ id: 'c1', kind: 'crate', chunk: '0_0', pos: { x: 0, y: 0, z: 1 }, rotY: 0, creatorPeerId: p, capacity: 8, durability: 100, maxDurability: 100, lockKind: 'unlocked', slots: Array.from({ length: 8 }, () => null), createdAt: 1, lastMutatedAt: 1 }],
    })?.kind).toBe('container');
    expect(resolveCrosshairTarget({
      ray, playerPos: { x: 0, y: 0, z: 3 }, artifacts: [], actors: [], crops: [], animals: [],
      groundItems: [{ id: 'g1', chunk: '0_0', pos: { x: 0, y: 0, z: 1 }, slot: { kind: 'item', itemId: 'stone', qty: 1 }, droppedByPeerId: p, createdAt: 1 }],
    })?.kind).toBe('ground_item');
    expect(resolveCrosshairTarget({
      ray, playerPos: { x: 0, y: 0, z: 3 }, artifacts: [], actors: [],
      crops: [{ id: 'cr1', chunkKey: '0_0', x: 0, z: 1, cropType: 'wheat', plantedAt: 1, plantedBy: p, authorPeerId: p, createdAt: 1 }],
      animals: [],
    })?.kind).toBe('crop');
    expect(resolveCrosshairTarget({
      ray, playerPos: { x: 0, y: 0, z: 3 }, artifacts: [], actors: [], crops: [],
      animals: [{ id: 'an1', chunkKey: '0_0', species: 'chicken', x: 0, z: 1, homeX: 0, homeZ: 1, hp: 20, maxHp: 20, bornAt: 1, adultAt: 2, alive: true, authorPeerId: p, createdAt: 1 }],
    })?.kind).toBe('animal');
    expect(resolveCrosshairTarget({
      ray, playerPos: { x: 0, y: 0, z: 3 }, artifacts: [],
      actors: [{ id: 'a1', name: 'Peer', pos: { x: 0, y: 0, z: 1 }, vitalState: 'downed', hp: 0 }],
      crops: [], animals: [],
    })).toMatchObject({ kind: 'actor', isDowned: true });
    expect(resolveCrosshairTarget({
      ray, playerPos: { x: 0, y: 0, z: 3 }, artifacts: [], actors: [], crops: [], animals: [],
      nodes: [{ nodeId: 'n1', chunk: '0_0', pos: { x: 0, y: 0, z: 1 }, itemId: 'stone', yieldQty: 2 }],
    })?.kind).toBe('node');
    expect(resolveCrosshairTarget({
      ray, playerPos: { x: 0, y: 0, z: 3 },
      artifacts: [{ artifactId: 'p1', name: 'Portal', propKind: 'portal_arch', parentKind: 'chunk_ground', parentId: '0_0', pos: { x: 0, y: 0, z: 1 }, rot: 0, creatorPeerId: p, holderPeerId: p, stateText: '', accessRule: 'public', portable: false, createdAt: Date.now(), lastMutatedAt: Date.now(), lastWitnessedAt: Date.now(), recentWitnesses: [], historyTail: [] }],
      actors: [], crops: [], animals: [],
    })?.kind).toBe('artifact');

    // Hit all artifactHitRadius cases, portal miss, zero-dir ray, and edge skips
    const baseArt = (id: string, extra: Record<string, unknown>) => ({
      artifactId: id, name: id, parentKind: 'chunk_ground' as const, parentId: '0_0' as const,
      pos: { x: 0, y: 0, z: 1 }, creatorPeerId: p, holderPeerId: p, stateText: '', accessRule: 'public' as const,
      portable: false, createdAt: Date.now(), lastMutatedAt: Date.now(), lastWitnessedAt: Date.now(), recentWitnesses: [], historyTail: [], ...extra,
    });
    for (const [id, extra] of [
      ['lamp', { propKind: 'lamp' }], ['fountain', { propKind: 'fountain' }],
      ['gram', { catalogId: 'gramophone' }], ['lec', { catalogId: 'lectern' }],
      ['bs', { catalogId: 'bookshelf' }], ['desk', { catalogId: 'archive_desk' }],
      ['bench', { propKind: 'bench' }], ['chair', { catalogId: 'chair' }],
      ['piano', { catalogId: 'upright_piano' }], ['def', { catalogId: 'custom_x' }],
    ] as const) {
      expect(resolveCrosshairTarget({
        ray: { origin: { x: 0, y: 0.9, z: 4 }, direction: { x: 0, y: 0, z: -1 } },
        playerPos: { x: 0, y: 0, z: 3 }, artifacts: [baseArt(id, extra)], actors: [], crops: [], animals: [],
      })?.kind).toBe('artifact');
    }
    expect(resolveCrosshairTarget({
      ray: { origin: { x: 0, y: 0, z: 4 }, direction: { x: 0, y: 0, z: 0 } },
      playerPos: { x: 0, y: 0, z: 3 },
      artifacts: [baseArt('zero', { propKind: 'portal_arch' }), baseArt('gone', { dismantled: true })],
      actors: [{ id: 'self', name: 'Me', pos: { x: 0, y: 0, z: 1 } }, { id: 'sp', name: 'Sp', kind: 'sprite', pos: { x: 0, y: 0, z: 1 } }],
      crops: [{ id: 'far', chunkKey: '0_0', x: 50, z: 50, cropType: 'wheat', plantedAt: 1, plantedBy: p, authorPeerId: p, createdAt: 1 }],
      animals: [{ id: 'dead', chunkKey: '0_0', species: 'chicken', x: 0, z: 1, homeX: 0, homeZ: 1, hp: 0, maxHp: 20, bornAt: 1, adultAt: 2, alive: false, authorPeerId: p, createdAt: 1 }],
      selfActorId: 'self',
    })).toBeNull();
    expect(resolveCrosshairTarget({
      ray: { origin: { x: 20, y: 1.7, z: 4 }, direction: { x: 0, y: 0, z: -1 } },
      playerPos: { x: 0, y: 0, z: 3 },
      artifacts: [baseArt('miss-portal', { propKind: 'portal_arch' })],
      actors: [], crops: [], animals: [],
    })).toBeNull();
    expect(resolveCrosshairTarget({
      ray: { origin: { x: 0, y: 0.25, z: 4 }, direction: { x: 0, y: 0, z: -1 } },
      playerPos: { x: 0, y: 0, z: 3 },
      artifacts: [baseArt('rel', { relic: { id: 'r1', chunkKey: '0_0', x: 0, z: 1, title: 'T', kind: 'text', form: 'book', ext: '.md', cid: 'a'.repeat(64), byteLength: 5, authorId: p, authorName: 'A', createdAt: 1, lastTouchedAt: 1 } })],
      actors: [], crops: [], animals: [],
    })?.kind).toBe('artifact');

    // artifactModels.ts: hero lookup switches
    expect(hasCatalogHeroModel('upright_piano')).toBe(true);
    expect(hasCatalogHeroModel('unknown')).toBe(false);
    for (const id of ['upright_piano', 'cooking_stove', 'craft_workbench', 'espresso_machine', 'painting_easel', 'ballot_box', 'campfire_hearth', 'party_table', 'journal_desk', 'library_bookshelf', 'storage_chest', 'chair', 'stool']) {
      expect(buildCatalogHeroModel(id)).not.toBeNull();
    }
    expect(buildCatalogHeroModel('unknown')).toBeNull();

    // Additional countryside chunks for terrainGeometry branch coverage
    for (const ck of ['0_1', '1_1', '-1_0', '2_0'] as const) {
      expect(buildChunkGeometry(ck).ground.attributes.position!.count).toBeGreaterThan(0);
    }
  });
});
