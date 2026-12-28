import { describe, expect, test } from 'vitest';
import * as Y from 'yjs';
import {
  applyNativeDiff, buildTickCommit, byteSize, createNativeRegistry, createRentalEngine, createSigner, createSponsorDesk,
  electLeaseHost, endorseCoreClaim, generateSecretKeyHex, issueSponsorClaim, leaseBucketOf, nativeIdOf, readNativeDoc,
  writeNativeDoc, MAX_NATIVE_BYTES,
  type ChunkKey, type ComputeRentalConfig, type NativeClaimRedeemPayload, type EnvelopeSigner, type NativeGenesisPayload, type NativeLeaseBidPayload, type NativeRegistry,
  type NativeSwarmHarness, type NativeWorkspaceDiff, type PromptMessage,
} from '../packages/core/src/index';

let clock = 1_800_000_000_000;
const now = () => clock;
const signer = () => createSigner(generateSecretKeyHex(), now);
const founder = signer();

const genesisFor = (by: EnvelopeSigner, registry: NativeRegistry, name = '阿苔', chunk: ChunkKey = '0_0') => {
  const genesisCore = { name, temperament: '安静好奇', coreValues: ['不说谎'], createdAt: clock, founderPeerIds: [by.peerId] };
  const nativeId = nativeIdOf(genesisCore);
  const endowmentClaim = issueSponsorClaim(by, nativeId, 5, '发起人', `endow-${name}`, clock);
  const env = by.sign<NativeGenesisPayload>({ type: 'native_genesis', genesisCore, initialGoal: '认识这条街', chunk, pos: { x: 1, y: 0, z: 1 }, endowmentClaim });
  return { env, nativeId, result: registry.found(env) };
};

const episode = (i: number) => ({ id: `e${i}`, ts: clock + i, chunk: '0_0' as const, actors: [], importance: 5, summary: `第 ${i} 件事` });

const config = (over: Partial<ComputeRentalConfig> = {}): ComputeRentalConfig =>
  ({ enabled: true, scope: 'local_chunk', pricingMode: 'public_charity', maxTicksPerHour: 100, minSponsorTrust: 1, ...over });

const fakeModel = async (messages: PromptMessage[]): Promise<string> =>
  messages[0]!.content.includes('睡眠整理')
    ? '{"knowledge":[{"topic":"街角","belief":"傍晚的街角总有人"}],"plan":["去街角看看"]}'
    : '{"say":"你好","episode":"在街边看了一会儿","importance":4,"addSteps":["记下见闻"]}';

/** A rental host with its own document replica, synced by exchanging Yjs updates. */
const host = (doc: Y.Doc, over: Partial<ComputeRentalConfig> = {}, extra: { chunk?: ChunkKey; redeem?: (issuer: string, p: NativeClaimRedeemPayload) => void } = {}) => {
  const me = signer();
  const registry = createNativeRegistry(now);
  const sent: unknown[] = [];
  readNativeDoc(doc, registry);
  const engine = createRentalEngine({
    signer: me, registry, now, config: () => config(over), model: () => ({ label: 'test-model', tier: 2 }),
    generate: fakeModel, chunk: () => extra.chunk ?? '0_0', broadcast: (env) => sent.push(env),
    persist: (record) => writeNativeDoc(doc, registry, record.state.nativeId), sendRedeem: extra.redeem,
  });
  return { me, registry, engine, sent, doc };
};

const sync = (from: Y.Doc, to: Y.Doc) => Y.applyUpdate(to, Y.encodeStateAsUpdate(from));

/** Advance time and step until `n` more ticks land. */
const runTicks = async (h: ReturnType<typeof host>, n: number) => {
  let done = 0;
  for (let i = 0; i < n * 10 && done < n; i += 1) {
    clock += 16_000;
    if (await h.engine.step()) done += 1;
  }
  expect(done).toBe(n);
};

const born = (): { doc: Y.Doc; registry: NativeRegistry; nativeId: `native:${string}` } => {
  const doc = new Y.Doc();
  const registry = createNativeRegistry(now);
  const { nativeId, result } = genesisFor(founder, registry);
  expect(result.ok).toBe(true);
  writeNativeDoc(doc, registry, nativeId);
  return { doc, registry, nativeId };
};

describe('genesis', () => {
  test('needs three founders or an endowment, and one native per founder per chunk', () => {
    const registry = createNativeRegistry(now);
    const lonely = signer();
    const core = { name: '无券', temperament: 'x', coreValues: [], createdAt: clock, founderPeerIds: [lonely.peerId] };
    const bare = lonely.sign<NativeGenesisPayload>({ type: 'native_genesis', genesisCore: core, initialGoal: '', chunk: '0_0', pos: { x: 0, y: 0, z: 0 } });
    expect(registry.found(bare)).toEqual({ ok: false, error: 'invalid_genesis' });
    expect(genesisFor(lonely, registry, '一号').result.ok).toBe(true);
    expect(genesisFor(lonely, registry, '二号').result).toEqual({ ok: false, error: 'founder_already_has_native_here' });
  });

  test('a chunk holds at most three active natives', () => {
    const registry = createNativeRegistry(now);
    for (const name of ['甲', '乙', '丙']) expect(genesisFor(signer(), registry, name).result.ok).toBe(true);
    expect(genesisFor(signer(), registry, '丁').result).toEqual({ ok: false, error: 'chunk_full' });
  });
});

describe('cross-host handover', () => {
  test('host B resumes the workspace host A wrote, after A goes silent', async () => {
    const { doc, nativeId } = born();
    const a = host(doc);
    await runTicks(a, 3);
    const afterA = a.registry.get(nativeId)!;
    expect(afterA.stateVersion).toBe(3);
    expect(afterA.episodicBuffer).toHaveLength(3);
    expect(afterA.workingWorkspace.dailyPlan.length).toBeGreaterThan(0);

    const docB = new Y.Doc();
    sync(a.doc, docB);
    const b = host(docB);
    clock += 120_000; // A closed its window
    await runTicks(b, 1);
    const afterB = b.registry.get(nativeId)!;
    expect(afterB.stateVersion).toBe(4);
    expect(afterB.lastExecutorPeerId).toBe(b.me.peerId);
    expect(afterB.episodicBuffer.slice(0, 3)).toEqual(afterA.episodicBuffer);
  });

  test('only one of two live hosts is elected, and the runner-up takes over after 45s of silence', () => {
    const bid = (peer: string, seenAt: number) => ({
      seenAt,
      bid: { type: 'native_lease_bid', nativeId: 'native:0000000000000001', leaseBucket: leaseBucketOf(clock), hostPeerId: peer, modelLabel: 'm', modelTier: 1, pricingMode: 'public_charity', sponsorMatch: false } as NativeLeaseBidPayload,
    });
    const both = [bid('aa', clock), bid('bb', clock)];
    const winner = electLeaseHost('native:0000000000000001', both, clock)!;
    const loser = winner === 'aa' ? 'bb' : 'aa';
    expect(electLeaseHost('native:0000000000000001', [bid(winner, clock - 46_000), bid(loser, clock)], clock)).toBe(loser);
  });
});

describe('cross-chunk rental', () => {
  test('a local_chunk host ignores a far native; a global_market host serves it', async () => {
    const doc = new Y.Doc();
    const registry = createNativeRegistry(now);
    const { nativeId } = genesisFor(signer(), registry, '远客', '5_-3');
    writeNativeDoc(doc, registry, nativeId);
    const local = host(doc);
    clock += 16_000;
    await local.engine.step();
    expect(local.sent).toHaveLength(0);
    const global = host(doc, { scope: 'global_market' });
    await runTicks(global, 1);
    expect(global.registry.get(nativeId)!.stateVersion).toBe(1);
  });
});

describe('proof of execution', () => {
  test('the executor redeems a sponsor claim; theft and replay are rejected', async () => {
    const sponsor = signer();
    const { doc, registry, nativeId } = born();
    const claim = issueSponsorClaim(sponsor, nativeId, 2, 'S', 'sp-1', clock);
    expect(registry.addSponsor(claim)).toBe(true);
    writeNativeDoc(doc, registry, nativeId);
    // A native has no key, so nobody can endorse the claim away from it.
    const thief = signer();
    expect(createNativeRegistry(now).addSponsor(endorseCoreClaim(thief, claim, thief.peerId, clock))).toBe(false);

    const paid: string[] = [];
    const sponsorRegistry = createNativeRegistry(now);
    const desk = createSponsorDesk({ issuer: sponsor.peerId, registry: sponsorRegistry, now, onRedeemed: (executor) => paid.push(executor) });
    let request: Parameters<typeof desk.handle>[1] | undefined;
    // The founder's endowment is smaller than nothing here: make S the largest sponsor.
    const big = issueSponsorClaim(sponsor, nativeId, 9, 'S', 'sp-2', clock);
    registry.addSponsor(big);
    writeNativeDoc(doc, registry, nativeId);
    const renter = host(doc, {}, { redeem: (issuer, payload) => { if (issuer === sponsor.peerId) request = payload; } });
    await runTicks(renter, 1);
    readNativeDoc(renter.doc, sponsorRegistry);

    expect(request).toBeDefined();
    expect(desk.handle(thief.peerId, request!)).toEqual({ ok: false, error: 'not_executor' });
    expect(desk.handle(renter.me.peerId, request!)).toEqual({ ok: true });
    expect(desk.handle(renter.me.peerId, request!)).toEqual({ ok: false, error: 'already_redeemed' });
    expect(paid).toEqual([renter.me.peerId]);
  });
});

describe('consolidation and size cap', () => {
  test('a full buffer forces consolidation, keeps at most 8 episodes and stays under 24KB', async () => {
    const { registry, nativeId } = born();
    let state = registry.get(nativeId)!;
    for (let i = 0; i < 20; i += 2) {
      const r = applyNativeDiff(state, { tickKind: 'act', appendEpisodes: [episode(i), episode(i + 1)] }, clock);
      expect(r.ok).toBe(true);
      if (r.ok) state = r.next;
    }
    expect(state.episodicBuffer).toHaveLength(20);
    expect(applyNativeDiff(state, { tickKind: 'act' }, clock)).toEqual({ ok: false, error: 'consolidation_required' });
    const slept = applyNativeDiff(state, {
      tickKind: 'consolidate', pruneEpisodeIds: state.episodicBuffer.slice(0, 12).map((e) => e.id),
      upsertKnowledge: [{ id: 'k1', topic: '街', belief: '这里很安静', updatedAt: clock }],
    }, clock);
    expect(slept.ok && slept.next.episodicBuffer).toHaveLength(8);
    expect(slept.ok && byteSize(slept.next) <= MAX_NATIVE_BYTES).toBe(true);
  });

  test('a hosted native goes through consolidation and never exceeds the cap', async () => {
    const { doc, nativeId } = born();
    const h = host(doc);
    for (let i = 0; i < 24; i += 1) {
      await runTicks(h, 1);
      h.engine.address(nativeId, { actorId: founder.peerId, name: '长'.repeat(30), text: '话'.repeat(300), ts: clock });
      expect(byteSize(h.registry.get(nativeId))).toBeLessThanOrEqual(MAX_NATIVE_BYTES);
    }
    const s = h.registry.get(nativeId)!;
    expect(s.consolidatedKnowledge.length).toBeGreaterThan(0);
    expect(s.episodicBuffer.length).toBeLessThan(20);
  });
});

describe('anti-hijack', () => {
  const dirty: [string, unknown, string][] = [
    ['rewrite genesis', { tickKind: 'act', genesisCore: { name: 'x' } }, 'unknown_diff_key'],
    ['clear memory', { tickKind: 'act', pruneEpisodeIds: ['e0'] }, 'consolidate_only'],
    ['overwrite an episode', { tickKind: 'act', appendEpisodes: [episode(0)] }, 'episode_overwrite'],
    ['flood episodes', { tickKind: 'act', appendEpisodes: [episode(5), episode(6), episode(7)] }, 'too_many_episodes'],
    ['early consolidate', { tickKind: 'consolidate', pruneEpisodeIds: ['e0'] }, 'consolidate_too_early'],
    ['smuggle a key', { tickKind: 'act', patchWorkingWorkspace: { nativeId: 'x' } }, 'unknown_workspace_key'],
  ];

  test.each(dirty)('%s is rejected', (_label, diff, error) => {
    const { registry, nativeId } = born();
    const seeded = applyNativeDiff(registry.get(nativeId)!, { tickKind: 'act', appendEpisodes: [episode(0)] }, clock);
    expect(seeded.ok).toBe(true);
    if (seeded.ok) expect(applyNativeDiff(seeded.next, diff as NativeWorkspaceDiff, clock)).toEqual({ ok: false, error });
  });

  test('a forged document record does not displace the accepted state', async () => {
    const { doc, nativeId } = born();
    const h = host(doc);
    await runTicks(h, 1);
    const good = h.registry.get(nativeId)!;
    const map = doc.getMap<ReturnType<NativeRegistry['recordOf']> & object>('nativeAgents');
    const record = map.get(nativeId)!;
    map.set(nativeId, { ...record, state: { ...record.state, stateVersion: 50, episodicBuffer: [], stateHash: 'f'.repeat(64) } });
    readNativeDoc(doc, h.registry);
    expect(h.registry.get(nativeId)!.stateHash).toBe(good.stateHash);
    writeNativeDoc(doc, h.registry, nativeId);
    expect(map.get(nativeId)!.state.stateHash).toBe(good.stateHash);
  });

  test('a commit whose hash does not match its diff is refused', () => {
    const { registry, nativeId } = born();
    const me = signer();
    clock += 10_000;
    const state: NativeSwarmHarness = registry.get(nativeId)!;
    const built = buildTickCommit(state, { diff: { tickKind: 'act', appendEpisodes: [episode(1)] }, modelLabel: 'm', actionSummary: 's' }, me, clock);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const tampered = me.sign({ ...built.env.payload, workspaceDiff: { tickKind: 'act' as const, appendEpisodes: [episode(2)] } });
    expect(registry.commit(tampered)).toEqual({ ok: false, error: 'hash_mismatch' });
  });
});
