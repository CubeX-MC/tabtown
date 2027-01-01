import { afterEach, describe, expect, test, vi } from 'vitest';
import * as Y from 'yjs';
import { adviseTier, probeHardware, type HardwareReport } from '../src/agent/hardware';
import { buildMinutesPrompt, isWorthMinutes, parseMinutes } from '../src/agent/minutes';
import { cacheStateOf } from '../src/agent/modelCache';
import { canRun, formatSize, MODELS, recommendModel, vramOf } from '../src/agent/modelCatalog';
import { createPriorityQueue, INFERENCE_PRIORITY } from '../packages/core/src/agent/priorityQueue';
import type { Episode } from '../src/agent/types';
import { arrivalOf, effectivePortals, freeSlot, GATE_SLOTS, gateNear, newAnchor } from '../src/app/portals';
import { createReputation, type Vouch } from '../src/net/reputation';
import { isLinkPayload, isPortalAnchor, isValidTransit } from '../src/net/validator';
import { listStoredChunks, readCold, stateHashOf, writeCold } from '../src/state/coldStore';
import { packMemorySlice, parseMemorySlice } from '../src/state/memorySlice';
import { pushRipple, RIPPLE_LIFETIME_MS, ripples } from '../src/state/ripples';
import { enforceBuildLimits } from '../src/state/records';
import { createYjsWorld, wipeLocalWorld, type Restoration, type YjsWorld } from '../src/state/yjsWorld';
import type { AuthedLink } from '../src/net/transport';
import type { ChunkKey, LinkPayload, SemanticArtifact } from '../src/types/protocol';
import { isBuildable, resolveCollisions } from '../src/world/layout';
import { makeProp, newSigner, perception, wait } from './helpers';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const id = (c: string) => c.repeat(64);
const [ME, P, X, Y1, Y2] = [id('a'), id('b'), id('c'), id('d'), id('e')] as [string, string, string, string, string];

describe('本地信任网络', () => {
  const setup = (options: { muted?: string[]; presence?: number } = {}) => {
    let n = 0;
    const rep = createReputation({ self: ME, isMuted: (p) => options.muted?.includes(p) ?? false, presenceMs: () => options.presence ?? 0 });
    const vouch = (voucher: string, provider: string, patch: Partial<Vouch> = {}) => rep.record({ voucher, provider, kind: 'proxy_inference', seq: (n += 1), at: Date.now(), ...patch });
    return { rep, vouch };
  };
  test('陌生小号互相签发的回执权重为 0', () => {
    const { rep, vouch } = setup(); for (let i = 0; i < 10; i += 1) { vouch(Y1, Y2); vouch(Y2, Y1); }
    expect(rep.standing(Y1)).toEqual({ score: 0, isLighthouse: false }); expect(rep.standing(Y2).score).toBe(0);
  });
  test('久留的陌生人权重低且合计封顶，数量再多也成不了灯塔', () => {
    const { rep, vouch } = setup({ presence: 10 * 60_000 }); for (let i = 0; i < 40; i += 1) vouch(i.toString(16).padStart(64, '0'), P);
    expect(rep.standing(P)).toEqual({ score: 1, isLighthouse: false });
    const mutual = setup({ presence: 10 * 60_000 }); mutual.vouch(Y1, Y2); mutual.vouch(Y2, Y1); expect(mutual.rep.standing(Y1).score).toBe(0);
  });
  test('信任沿一跳传递；灯塔需要至少两位签发者', () => {
    const { rep, vouch } = setup(); rep.setTrusted(X, true); expect(rep.isPinned(X)).toBe(true);
    for (let i = 0; i < 5; i += 1) vouch(X, P); expect(rep.standing(P)).toEqual({ score: 3, isLighthouse: false }); // 单人最多计 3 次
    vouch(ME, P); expect(rep.standing(P).isLighthouse).toBe(true); expect(rep.isTrusted(P)).toBe(true);
    const hop = setup(); hop.rep.setTrusted(X, true); hop.vouch(X, Y1); hop.vouch(Y1, Y2); expect(hop.rep.standing(Y2).score).toBe(0.5);
  });
  test('做种回执只计分，不会让对方成为可信签发者', () => {
    const { rep, vouch } = setup(); vouch(ME, X, { kind: 'chunk_seed' }); expect(rep.standing(X).score).toBe(1); expect(rep.isTrusted(X)).toBe(false); vouch(X, P); expect(rep.standing(P).score).toBe(0);
  });
  test('拉黑者的回执无效，被拉黑者没有分数', () => {
    const muted = [X]; const { rep, vouch } = setup({ muted }); rep.setTrusted(X, true); vouch(X, P); vouch(ME, X); expect(rep.standing(P).score).toBe(0); expect(rep.standing(X).score).toBe(0);
  });
  test('评价自己时只认真正服务过的人；重复与自签无效；过期失效；可存取', () => {
    const { rep, vouch } = setup(); vouch(X, ME); expect(rep.standing(ME).score).toBe(0); rep.noteServed(X); expect(rep.standing(ME).score).toBe(1);
    expect(vouch(X, X)).toBe(false); expect(vouch(X, P, { seq: 1 })).toBe(false); vouch(ME, P, { at: Date.now() - 40 * 24 * 3_600_000 }); expect(rep.standing(P).score).toBe(0);
    const copy = createReputation({ self: ME, isMuted: () => false, presenceMs: () => 0 }, rep.snapshot()); expect(copy.standing(ME).score).toBe(1);
    rep.setTrusted(X, true); rep.setTrusted(X, false); expect(rep.isTrusted(X)).toBe(false);
  });
});

test('推理队列：高优先级与高 boost 先得，严格串行且可观测峰值并发', async () => {
  const q = createPriorityQueue(1);
  const order: string[] = [];
  let releaseFirst!: () => void;
  const gate = new Promise<void>((resolve) => { releaseFirst = resolve; });
  const p0 = q.run(async () => { await gate; order.push('first'); }, { priority: INFERENCE_PRIORITY.autonomous });
  const p1 = q.run(async () => { order.push('stranger'); }, { priority: INFERENCE_PRIORITY.proxyService, boost: 0 });
  const p2 = q.run(async () => { order.push('friend'); }, { priority: INFERENCE_PRIORITY.proxyService, boost: 3 });
  const p3 = q.run(async () => { order.push('human'); }, { priority: INFERENCE_PRIORITY.humanDirect });
  releaseFirst();
  await Promise.all([p0, p1, p2, p3]);
  expect(order).toEqual(['first', 'human', 'friend', 'stranger']);
  expect(q.maxActiveObserved()).toBe(1);
});

describe('协议与传送门', () => {
  const vec = (x: number, z: number) => ({ x, y: 0, z });
  const slot = GATE_SLOTS[0]!; const anchor = newAnchor(P, 'gate-1', '山谷', vec(85, 18), slot, 'prop-1');
  test('新增载荷的校验', () => {
    const ok = (p: object, sender = P) => isLinkPayload(p, sender); const self = `${P.slice(0, 24)}:self`;
    expect(ok({ type: 'service_vouch', providerPeerId: X, serviceKind: 'chunk_seed', chunk: '0_0' })).toBe(true); expect(ok({ type: 'service_vouch', providerPeerId: P, serviceKind: 'chunk_seed', chunk: '0_0' })).toBe(false); expect(ok({ type: 'service_vouch', providerPeerId: X, serviceKind: 'gift', chunk: '0_0' })).toBe(false);
    const ask = { type: 'proxy_chat_request', targetAgentActorId: 'a:resident', promptText: '你好', requestId: 'r1' }; expect(ok(ask)).toBe(true); expect(ok({ ...ask, promptText: '' })).toBe(false); expect(ok({ ...ask, promptText: 'x'.repeat(281) })).toBe(false);
    const digest = { type: 'chunk_digest_gossip', chunk: '2_1', propCount: 3, stateHash: 'a'.repeat(32), updatedAt: 1 }; expect(ok(digest)).toBe(true); expect(ok({ ...digest, propCount: -1 })).toBe(false); expect(ok({ ...digest, stateHash: 'zz' })).toBe(false);
    const transit = { type: 'portal_transit', actorId: self, portalId: 'g', fromPos: vec(0, 0), toPos: vec(1, 1) }; expect(ok(transit)).toBe(true); expect(ok(transit, X)).toBe(false);
  });
  test('锚点坐标必须与所属区块一致', () => { expect(isPortalAnchor(anchor)).toBe(true); expect(isPortalAnchor({ ...anchor, sourceChunk: '3_3' })).toBe(false); expect(isPortalAnchor({ ...anchor, targetChunk: anchor.sourceChunk })).toBe(false); expect(isPortalAnchor(null)).toBe(false); });
  test('只有站在门口、两端吻合的瞬移才放行，双向均可', () => {
    const go = { fromPos: anchor.sourcePos, toPos: anchor.targetPos }; const back = { fromPos: anchor.targetPos, toPos: anchor.sourcePos };
    expect(isValidTransit(go, anchor, vec(86, 19))).toBe(true); expect(isValidTransit(back, anchor, slot)).toBe(true); expect(isValidTransit(go, anchor, vec(40, 0))).toBe(false); expect(isValidTransit({ ...go, toPos: vec(0, 0) }, anchor, anchor.sourcePos)).toBe(false); expect(isValidTransit(go, undefined, anchor.sourcePos)).toBe(false); expect(isValidTransit(go, anchor, null)).toBe(false);
  });
  test('门位确定性取舍：先到先得、每人两座、门位可达', () => {
    const at = (i: number, author: string, createdAt: number, target = GATE_SLOTS[i]!) => ({ ...newAnchor(author, `g${createdAt}`, '', vec(85, 18), target, `p${createdAt}`), createdAt });
    const all = [at(0, X, 5), at(0, P, 1), at(1, P, 2), at(2, P, 3), at(3, Y1, 4, vec(1, 1))]; expect(effectivePortals(all).map((a) => a.createdAt)).toEqual([1, 2]); expect(effectivePortals([...all].reverse())).toEqual(effectivePortals(all));
    expect(freeSlot(all, () => true)).toEqual(GATE_SLOTS[2]); expect(freeSlot([], () => false)).toBeNull();
    for (const s of GATE_SLOTS) { expect(isBuildable(s.x, s.z, 1.5)).toBe(true); const a = arrivalOf(s); expect(resolveCollisions(a.x, a.z)).toEqual({ x: a.x, z: a.z }); }
    expect(gateNear([anchor], vec(85, 19))).toBeNull(); const lit = { ...anchor, activationState: 'active' as const };
    expect(gateNear([lit], vec(85, 19))?.to).toEqual(slot); expect(gateNear([lit], slot)?.to).toEqual(anchor.sourcePos); expect(gateNear([lit], vec(0, 0))).toBeNull();
  });
  test('单区块硬上限 20 对所有人一致', () => { const props = Array.from({ length: 25 }, (_, i) => makeProp(P, { id: `p${i}`, createdAt: i * 60_000 })); expect(enforceBuildLimits(props)).toHaveLength(20); });
});

describe('硬件与模型', () => {
  const report = (patch: Partial<HardwareReport> = {}): HardwareReport => ({ hasWebGpu: true, hasF16: true, gpuName: 'g', isApple: false, maxBufferMB: 4096, memoryGB: 8, isMobile: false, gflops: 500, probeMs: 1, ...patch });
  test('推荐一律比能力低一档', () => {
    expect(adviseTier(report())).toMatchObject({ capability: 1, recommended: 0 }); expect(adviseTier(report({ gflops: 3000 }))).toMatchObject({ capability: 2, recommended: 1 }); expect(adviseTier(report({ isApple: true }))).toMatchObject({ capability: 2, recommended: 1 }); expect(adviseTier(report({ gflops: 20_000 }))).toMatchObject({ capability: 3, recommended: 2 });
    for (const p of [{ isMobile: true }, { hasWebGpu: false }, { maxBufferMB: 128 }, { memoryGB: 2 }]) expect(adviseTier(report(p))).toMatchObject({ capability: 0, recommended: 0 });
  });
  test('没有 WebGPU 时体检也能完成', async () => { vi.stubGlobal('navigator', { userAgent: 'Mozilla iPhone' }); expect(await probeHardware()).toMatchObject({ hasWebGpu: false, isMobile: true, memoryGB: null, gflops: 0 }); });
  test('有 WebGPU 时测得算力且遵守时间预算；基准失败按最低估计', async () => {
    const pass = { setPipeline() {}, setBindGroup() {}, dispatchWorkgroups() {}, end() {} }; const destroy = vi.fn();
    const device = { createBuffer: () => ({ destroy }), createShaderModule: () => ({}), createComputePipelineAsync: async () => ({ getBindGroupLayout: () => ({}) }), createBindGroup: () => ({}), createCommandEncoder: () => ({ beginComputePass: () => pass, finish: () => ({}) }), queue: { submit() {}, onSubmittedWorkDone: () => wait(5) }, destroy };
    const adapter = { features: new Set(['shader-f16']), limits: { maxBufferSize: 2 ** 31, maxStorageBufferBindingSize: 2 ** 30 }, info: { vendor: 'apple' }, requestDevice: vi.fn(async () => device) };
    vi.stubGlobal('navigator', { gpu: { requestAdapter: async () => adapter }, userAgentData: { mobile: false }, deviceMemory: 8 }); const r = await probeHardware(); expect(r).toMatchObject({ hasWebGpu: true, hasF16: true, isApple: true, maxBufferMB: 2048 }); expect(r.gflops).toBeGreaterThan(0); expect(r.probeMs).toBeLessThan(500); expect(destroy).toHaveBeenCalledTimes(2);
    vi.spyOn(console, 'warn').mockImplementation(() => {}); adapter.requestDevice.mockRejectedValueOnce(new Error('x')); expect((await probeHardware()).gflops).toBe(0);
  });
  test('目录：体积齐全、Tier 0 不推荐下载、无 WebGPU 只剩兼容版', () => {
    expect(MODELS.every((m) => m.downloadMB > 0 && m.quant)).toBe(true); expect(recommendModel(0, report())).toBeNull(); expect(recommendModel(1, report())).toMatchObject({ tier: 1, backend: 'webllm' }); expect(MODELS.filter((m) => canRun(m, report({ hasWebGpu: false }))).map((m) => m.backend)).toEqual(['transformers']);
    expect(formatSize(880)).toBe('880 MB'); expect(formatSize(2279)).toBe('2.3 GB'); expect(vramOf(MODELS[0]!, false)).toBeGreaterThan(vramOf(MODELS[0]!, true)); expect(vramOf(MODELS[2]!, false)).toBe(0);
  });
  test('缓存状态只看浏览器缓存', async () => {
    const web = MODELS[0]!; const onnx = MODELS.find((m) => m.backend === 'transformers')!; expect(await cacheStateOf(web, true)).toBe('unknown');
    const store = new Map<string, Map<string, string>>(); vi.stubGlobal('caches', { has: async (n: string) => store.has(n), open: async (n: string) => ({ keys: async () => [...store.get(n)!.keys()].map((url) => ({ url })), match: async (u: string) => new Response(store.get(n)!.get(u)) }) });
    expect(await cacheStateOf(web, true)).toBe('none'); expect(await cacheStateOf(onnx, true)).toBe('none'); const base = `https://huggingface.co/mlc-ai/${web.id}/resolve/main`; const files = new Map([[`${base}/params_shard_0.bin`, '']]); store.set('webllm/model', files); expect(await cacheStateOf(web, true)).toBe('partial');
    files.set(`${base}/ndarray-cache.json`, JSON.stringify({ records: [{ dataPath: 'params_shard_0.bin' }, { dataPath: 'params_shard_1.bin' }] })); expect(await cacheStateOf(web, true)).toBe('partial'); files.set(`${base}/params_shard_1.bin`, ''); expect(await cacheStateOf(web, true)).toBe('cached');
    store.set('transformers-cache', new Map([[`https://huggingface.co/${onnx.repo}/resolve/main/onnx/model_q4.onnx_data`, '']])); expect(await cacheStateOf(onnx, true)).toBe('cached');
  });
  test('兼容引擎：上报进度、取出回复、使用本站运行时', async () => {
    const env = { backends: { onnx: { wasm: {} as { wasmPaths?: { wasm: string } } } } }; const dispose = vi.fn(); let output: unknown = [{ generated_text: [{ role: 'assistant', content: '你好' }] }];
    const pipeline = vi.fn(async (_t: string, _m: string, o: { progress_callback: (i: object) => void }) => { o.progress_callback({ status: 'progress', file: 'onnx/model_q4.onnx_data', loaded: 5e6, total: 10e6 }); o.progress_callback({ status: 'progress', file: 'tokenizer.json', loaded: 1, total: 1 }); o.progress_callback({ status: 'done' }); return Object.assign(async () => output, { dispose }); });
    vi.doMock('@huggingface/transformers', () => ({ env, pipeline })); vi.stubGlobal('self', { location: { href: 'https://town.example/' } }); const { createTransformersEngine } = await import('../src/agent/engines/transformersEngine'); const progress: number[] = []; const e = await createTransformersEngine('m', (p) => void progress.push(p));
    expect(progress).toEqual([0, 0.5, 0.98]); expect(e.usesGpu).toBe(false); expect(await e.generate([], 5)).toBe('你好'); output = [{ generated_text: '文本' }]; expect(await e.generate([], 5)).toBe('文本'); output = []; await expect(e.generate([], 5)).rejects.toThrow('无法识别'); await e.dispose(); expect(dispose).toHaveBeenCalled(); expect(env.backends.onnx.wasm.wasmPaths?.wasm).toMatch(/^https:\/\/town\.example\//);
  });
});

test('纪要：达到阈值才写，解析标题与正文，格式不对就放弃', () => {
  const now = 10_000_000; const talk = (n: number, who: (i: number) => string): Episode[] => Array.from({ length: n }, (_, i) => ({ at: now - 1000 + i, kind: 'heard', who: who(i), text: `句${i}` }));
  expect(isWorthMinutes(talk(8, (i) => `${i % 2}`), 0, now)).toBe(true); expect(isWorthMinutes(talk(8, () => '甲'), 0, now)).toBe(false); expect(isWorthMinutes(talk(7, (i) => `${i % 2}`), 0, now)).toBe(false); expect(isWorthMinutes(talk(8, (i) => `${i % 2}`), now - 1000, now)).toBe(false);
  expect(buildMinutesPrompt(perception(), [...talk(2, () => '甲'), { at: now, kind: 'said', text: '嗯' }], 0)[1]!.content).toContain('阿灯：嗯'); expect(parseMinutes('<think>…</think>## 标题：桥\n\n我觉得可以。')).toMatchObject({ title: '桥', body: '我觉得可以。' }); expect(parseMinutes('只有一行')).toBeNull();
});

describe('记忆', () => {
  test('光波有上限并会过期', () => { for (let i = 0; i < 6; i += 1) pushRipple(i, 0, { now: 1000 }); expect(ripples.list).toHaveLength(4); pushRipple(9, 9, { now: 1001 + RIPPLE_LIFETIME_MS }); expect(ripples.list).toHaveLength(1); });
  test('状态哈希只取决于内容', () => { const [a, b] = [new Y.Doc(), new Y.Doc()]; a.getMap('props').set('x', 1); const before = stateHashOf(a); expect(stateHashOf(b)).not.toBe(before); Y.applyUpdate(b, Y.encodeStateAsUpdate(a)); expect(stateHashOf(b)).toBe(before); expect(before).toMatch(/^[0-9a-f]{32}$/); });

  const pair = () => {
    const signers = [newSigner(), newSigner()]; const worlds: YjsWorld[] = []; const restored: Restoration[] = []; const cold: LinkPayload[] = []; const served = vi.fn();
    const links = signers.map((s) => ({ peerId: s.peerId, tid: s.peerId, interest: ['0_0', '3_0'], connectedAt: 0, chunk: '0_0' }) as unknown as AuthedLink);
    signers.forEach((s, i) => worlds.push(createYjsWorld({ signer: s, onChange: () => {}, links: () => links.filter((_, j) => j !== i), send: (to, p) => queueMicrotask(() => worlds[links.indexOf(to)]!.receive(p, links[i]!)), onServed: served, ...(i === 1 && { onRestored: (r: Restoration) => void restored.push(r), onCold: (p: LinkPayload) => void cold.push(p) }) })));
    return { signers, worlds: worlds as [YjsWorld, YjsWorld], links, restored, cold, served };
  };
  test('旅人带回的历史被清点一次；即时编辑不算', async () => {
    const { signers, worlds: [a, b], links, restored, served } = pair(); const c: ChunkKey = '0_0'; b.setWindow([c]); await wait(60);
    const benchArt = (artifactId: string, createdAt: number): SemanticArtifact => ({
      artifactId, name: 'Bench', parentKind: 'chunk_ground', parentId: c, pos: { x: 20, y: 0, z: 20 },
      creatorPeerId: signers[0]!.peerId, holderPeerId: signers[0]!.peerId, stateText: 'Bench', accessRule: 'public', portable: false,
      createdAt, lastMutatedAt: createdAt, lastWitnessedAt: createdAt, recentWitnesses: [], historyTail: [], propKind: 'bench', rot: 0,
    });
    const old = Date.now() - 60_000; const doc = new Y.Doc(); for (const i of [0, 1, 2]) { const p = benchArt(`old${i}`, old + i); doc.getMap('artifacts').set(p.artifactId, signers[0]!.sign({ ...p, id: p.artifactId })); }
    doc.getMap('artifacts').set('fake', { payload: { createdAt: 1 } });
    // Legacy Yjs `props` records are ignored completely by the clean-break reader.
    const legacy = makeProp(signers[0]!.peerId, { id: 'legacy-ignored', createdAt: old }); doc.getMap('props').set(legacy.id, signers[0]!.sign(legacy));
    Object.assign(links[0]!, { connectedAt: Date.now() + 5000 }); await a.absorb(c, Y.encodeStateAsUpdate(doc)); a.setWindow([c]); await wait(60); b.syncWith(links[0]!); await vi.waitFor(() => expect(restored).toHaveLength(1), 2000); expect(restored[0]).toMatchObject({ count: 3, isCarrier: true, chunk: c }); expect(served).toHaveBeenCalled();
    Object.assign(links[0]!, { connectedAt: Date.now() - 1000 }); expect(a.putArtifact(c, benchArt('prop_late', Date.now() + 500))).toBe(true); await wait(950); expect(restored).toHaveLength(1); a.close(); b.close(); await wait(30); await wipeLocalWorld();
  });
  test('锚点写入两端，未打开的一端直接落盘；可移除', async () => {
    const { signers, worlds: [a, b], cold, links } = pair(); const src: ChunkKey = '1_0'; a.setWindow([src]); await wait(50); const anchor = newAnchor(signers[0]!.peerId, 'g1', '', { x: 85, y: 0, z: 18 }, GATE_SLOTS[1]!, 'prop-1');
    await a.addPortal(anchor); await vi.waitFor(() => expect(a.portals()).toHaveLength(1)); expect(await a.portalsIn('0_0')).toEqual([anchor]); expect(await a.portalsIn(src)).toEqual([anchor]); expect(a.digestOf(src)?.stateHash).toMatch(/^[0-9a-f]{32}$/); expect(a.digestOf('9_9' as ChunkKey)).toBeNull(); expect(a.hasWorkOf(src, signers[0]!.peerId)).toBe(false);
    b.receive({ type: 'crdt_state_vector', chunk: '7_7', vector: '' }, links[0]!); expect(cold).toHaveLength(1);
    await a.removePortal(anchor); expect(await a.portalsIn('0_0')).toEqual([]); a.close(); b.close(); await wait(30); await wipeLocalWorld();
  });
  test('记忆切片：封装后可在清空的设备上载入；损坏文件整体拒绝', async () => {
    const signer = newSigner();
    const art: SemanticArtifact = {
      artifactId: 'slice_bench', name: 'Bench', parentKind: 'chunk_ground', parentId: '0_0', pos: { x: 20, y: 0, z: 20 },
      creatorPeerId: signer.peerId, holderPeerId: signer.peerId, stateText: 'Bench', accessRule: 'public', portable: false,
      createdAt: 100, lastMutatedAt: 100, lastWitnessedAt: 100, recentWitnesses: [], historyTail: [], propKind: 'bench', rot: 0,
    };
    await writeCold('0_0', (d) => void d.getMap('artifacts').set(art.artifactId, signer.sign({ ...art, id: art.artifactId }))); expect(await listStoredChunks()).toEqual(['0_0']); const { json, count } = await packMemorySlice(); expect(count).toBe(1); await wipeLocalWorld(); expect(await listStoredChunks()).toEqual([]);
    const { worlds: [a, b] } = pair(); a.setWindow(['0_0']); await wait(50); for (const [chunk, update] of parseMemorySlice(json)) await a.absorb(chunk, update); await vi.waitFor(() => expect(a.view('0_0').props.find((p) => p.id === 'slice_bench')).toMatchObject({ prefabId: 'bench', pos: { x: 20, y: 0, z: 20 } })); a.close(); b.close(); await wait(30); expect(await readCold('0_0', (d) => d.getMap('artifacts').size)).toBe(1); await wipeLocalWorld();
    for (const bad of ['x', '{}', 'null', JSON.stringify({ format: 'symbiotic-town-memory-slice', chunks: { bad: 'x' } }), JSON.stringify({ format: 'symbiotic-town-memory-slice', chunks: { '0_0': '!!' } }), JSON.stringify({ format: 'symbiotic-town-memory-slice', chunks: { '0_0': 'AQID' } })]) expect(() => parseMemorySlice(bad)).toThrow(/记忆切片/);
  });
});
