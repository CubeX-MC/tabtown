import { afterEach, describe, expect, test, vi } from 'vitest';
import { createNoiseBudget } from '../src/agent/noiseBudget';
import { createMind, decide, type Mind } from '../src/agent/engines/fsmEngine';
import { hawkLine, poemFor, symmetricPlan } from '../src/agent/engines/quirks';
import { buildPostcardPrompt, composeNarrative, fitNarrative, keepHighlight, makePostcard, pickHighlights, SALIENCE, toHighlight } from '../src/agent/postcard';
import { QUIRKS, quirkOf } from '../src/agent/quirkProfile';
import type { FurnitureBrief, HeardLine, Perception, RuinBrief } from '../src/agent/types';
import { createRitual, createRitualTracker } from '../src/app/ritual';
import { createEchoLedger, createVoice } from '../src/app/voice';
import { actorIdFor, isActivationRecord, isLinkPayload, isPoseRecord, isWitnessRecord, witnessIdOf } from '../src/net/validator';
import { actors, createActor } from '../src/state/actors';
import { ageOf, canWitness, HOUR_MS, stageAt, stageOf, timeWarp, wearAt } from '../src/state/decay';
import { pushRestoration, restorations, ritualViews } from '../src/state/fx';
import { clampBubble, clarityAt, clarityStep, garble } from '../src/state/hearing';
import { composePortals, composeProps, isValidPose } from '../src/state/overlays';
import { capturePhoto, setCamera } from '../src/state/photo';
import { EMPTY_TURING, placeGuess, settle } from '../src/state/turingScore';
import { patchTown, useTownStore, type ChatEntry } from '../src/state/useTownStore';
import { createYjsWorld, wipeLocalWorld, type YjsWorld } from '../src/state/yjsWorld';
import type { AuthedLink } from '../src/net/transport';
import type { AgentQuirk, EpisodicHighlight, LinkPayload, PlacedProp } from '../src/types/protocol';
import { MAX_NUDGE_M } from '../src/types/world';
import { motes, residue, seedOf, weather } from '../src/world/decayGeometry';
import { buildPrefab } from '../src/world/prefabs';
import { createStager, MORPH_MS } from '../src/world/propStages';
import { layoutOf } from '../src/world/layout';
import { findRoute, isOpenPath } from '../src/world/route';
import { makeNote, makeProp, newSigner, perception, wait } from './helpers';

afterEach(() => { timeWarp.reset(); actors.clear(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const A = 'a'.repeat(64); const B = 'b'.repeat(64); const C = 'c'.repeat(64);
const self = (peer: string) => actorIdFor(peer, 'self');
const lengthOf = (text: string) => [...text].length;
const addActor = (peer: string, x: number, z: number, patch: { isLocal?: boolean; suffix?: string } = {}) => {
  const actor = createActor({ id: actorIdFor(peer, patch.suffix ?? 'self'), ownerPeerId: peer, kind: 'human', name: peer.slice(0, 2), avatarSeed: 1, pos: { x, y: 0, z } }, patch.isLocal ?? false);
  actors.set(actor.id, actor); return actor;
};

describe('记忆衰变', () => {
  test('四个阶段的边界与线性风化', () => {
    expect([0, 23.9, 24, 71.9, 72, 167.9, 168].map((h) => stageAt(h * HOUR_MS))).toEqual(['fresh', 'fresh', 'weathered', 'weathered', 'phantom', 'phantom', 'forgotten']);
    expect([0, 24, 48, 72, 200].map((h) => wearAt(h * HOUR_MS))).toEqual([0, 0, 0.5, 1, 1]);
  });
  test('快进 80 小时后成为虚影；之后的铭记视为刚刚；回到现在则复原', () => {
    vi.useFakeTimers(); const prop = { createdAt: Date.now() }; vi.advanceTimersByTime(1000); timeWarp.skip(80 * HOUR_MS); expect(stageOf(prop)).toBe('phantom'); expect(canWitness(prop)).toBe(true);
    vi.advanceTimersByTime(1000); const saved = { ...prop, lastWitnessedAt: Date.now() }; expect(stageOf(saved)).toBe('fresh'); expect(ageOf(saved)).toBeLessThan(1000); expect(canWitness(saved)).toBe(false);
    timeWarp.reset(); expect(stageOf(prop)).toBe('fresh'); expect(timeWarp.aheadMs()).toBe(0);
  });
  test('倍率持续推进虚拟时间，且不回写任何数据', () => {
    vi.useFakeTimers(); const prop = Object.freeze({ createdAt: Date.now() }); timeWarp.setRate(36_000); vi.advanceTimersByTime(8_000); expect(ageOf(prop) / HOUR_MS).toBeCloseTo(80, 0); expect(stageOf(prop)).toBe('phantom'); expect(timeWarp.rate()).toBe(36_000);
  });
  test('十分钟内不重复铭记', () => { const now = Date.now(); expect(canWitness({ createdAt: 0, lastWitnessedAt: now - 9 * 60_000 })).toBe(false); expect(canWitness({ createdAt: 0, lastWitnessedAt: now - 11 * 60_000 })).toBe(true); });
  test('褪色只改颜色并长出苔藓；同一摆件每次相同', () => {
    const make = () => weather(buildPrefab('bench', '#c8553d'), 1, seedOf('x')); const plain = buildPrefab('bench', '#c8553d'); const [a, b] = [make(), make()];
    expect(a.getAttribute('position').count).toBeGreaterThan(plain.getAttribute('position').count); expect(a.getAttribute('color').array).toEqual(b.getAttribute('color').array);
    const spread = (g: typeof a) => { const c = g.getAttribute('color'); return Math.max(c.getX(0), c.getY(0), c.getZ(0)) - Math.min(c.getX(0), c.getY(0), c.getZ(0)); }; expect(spread(a)).toBeLessThan(spread(plain) * 0.6);
    const same = buildPrefab('lamp', '#fff'); expect(weather(same, 0, 1)).toBe(same); expect(motes([makeProp(A)]).getAttribute('phase').count).toBe(14); expect(residue(makeProp(A)).getAttribute('position').count).toBeGreaterThan(20);
  });
  test('外观不变时不重建；实体与虚影之间有过渡', () => {
    vi.useFakeTimers(); const stager = createStager(); const props = [makeProp(A), makeProp(A, { pos: { x: 90, y: 0, z: 18 } })]; expect(stager(props, Date.now()).hasChanged).toBe(true); vi.advanceTimersByTime(400); const still = stager(props, Date.now()); expect(still.hasChanged).toBe(false); expect(still.stages).toHaveLength(2);
    timeWarp.skip(80 * HOUR_MS); const faded = stager(props, Date.now()); expect(faded.stages[0]!.props[0]).toMatchObject({ look: 'phantom', morph: { isAppearing: false } });
    vi.advanceTimersByTime(MORPH_MS); expect(stager(props, Date.now()).stages[0]!.props[0]!.morph).toBeNull(); expect(stager([{ ...props[0]!, activationState: 'blueprint' }], Date.now()).stages[0]!.props[0]!.look).toBe('blueprint'); expect(stager([], Date.now()).stages).toEqual([]);
  });
  test('复原动画去重', () => { restorations.list = []; pushRestoration('p', 1, 1, 100); pushRestoration('p', 1, 1, 200); expect(restorations.list).toHaveLength(1); pushRestoration('p', 1, 1, 5000); expect(restorations.list).toEqual([{ id: 'p', x: 1, z: 1, at: 5000 }]); });
});

describe('协议与合并', () => {
  const witness = (peer: string, targetId: string, createdAt: number) => ({ id: witnessIdOf(targetId, peer), targetId, targetKind: 'prop' as const, witnessPeerId: peer, createdAt });
  const lit = (id: string, patch = {}) => ({ id, resonators: [self(A), self(B), self(C)], activatorPeerId: A, createdAt: 5, ...patch });
  test('校验新增事件', () => {
    const ok = (p: object, sender = A) => isLinkPayload(p, sender);
    expect(ok({ type: 'restore_memory', targetKind: 'prop', targetId: 'x', chunk: '0_0' })).toBe(true); expect(ok({ type: 'restore_memory', targetKind: 'tree', targetId: 'x', chunk: '0_0' })).toBe(false);
    expect(ok({ type: 'ritual_pulse', blueprintPropId: 'x', actorId: self(A), chunk: '0_0' })).toBe(true); expect(ok({ type: 'ritual_pulse', blueprintPropId: 'x', actorId: self(B), chunk: '0_0' })).toBe(false);
    const toll = { type: 'bell_broadcast', actorId: self(A), text: '开饭', chunk: '0_0' }; expect(ok(toll)).toBe(true); expect(ok({ ...toll, chunk: '1_0' })).toBe(false); expect(ok({ ...toll, text: '长'.repeat(81) })).toBe(false);
    expect(ok({ type: 'chat_echo', targetEventSeq: 3, targetPeerId: B })).toBe(true); expect(ok({ type: 'chat_echo', targetEventSeq: 3, targetPeerId: A })).toBe(false);
    const wave = { type: 'gesture_beckon', actorId: self(A), pos: { x: 0, y: 0, z: 0 }, intent: 'follow_me' }; expect(ok(wave)).toBe(true); expect(ok({ ...wave, intent: 'x' })).toBe(false);
    const digest = { type: 'chunk_digest_gossip', chunk: '2_1', propCount: 3, stateHash: 'a'.repeat(32), updatedAt: 1 }; expect(ok({ ...digest, ruinCount: 2 })).toBe(true); expect(ok({ ...digest, ruinCount: 1.5 })).toBe(false);
  });
  test('校验记录：竣工需要三个不同角色且签名者在场', () => {
    expect(isWitnessRecord(witness(A, 'p', 1))).toBe(true); expect(isWitnessRecord({ ...witness(A, 'p', 1), id: 'p:other' })).toBe(false);
    expect(isActivationRecord(lit('p'))).toBe(true); expect(isActivationRecord(lit('p', { resonators: [self(A), self(B)] }))).toBe(false); expect(isActivationRecord(lit('p', { resonators: [self(A), self(A), self(B)] }))).toBe(false); expect(isActivationRecord(lit('p', { activatorPeerId: 'd'.repeat(64) }))).toBe(false);
    const pose = { id: 'p', pos: { x: 1, y: 0, z: 1 }, rotY: 0, actorId: self(A), moverPeerId: A, createdAt: 1 }; expect(isPoseRecord(pose)).toBe(true); expect(isPoseRecord({ ...pose, moverPeerId: B })).toBe(false);
  });
  test('铭记取最新时间并统计人数；作者自填的值无效', () => {
    const prop = makeProp(A, { createdAt: 10, witnessCount: 99, lastWitnessedAt: 1e15 }); const [seen] = composeProps([prop], { witness: [witness(A, prop.id, 50), witness(B, prop.id, 40), witness(C, 'other', 90)], activations: [], poses: [] }); expect(seen).toMatchObject({ lastWitnessedAt: 50, witnessCount: 2 });
  });
  test('大型设施没有竣工记录就是蓝图，作者不能自称激活', () => {
    const gate = makeProp(A, { id: 'g', prefabId: 'portal_gate', activationState: 'active', createdAt: 1 }); const compose = (activations: ReturnType<typeof lit>[]) => composeProps([gate], { witness: [], activations, poses: [] })[0]!.activationState;
    expect(compose([])).toBe('blueprint'); expect(compose([lit('g')])).toBe('active'); expect(composeProps([{ ...gate, requiredResonators: 5 }], { witness: [], activations: [lit('g')], poses: [] })[0]!.activationState).toBe('blueprint');
    const anchor = { id: 'a', label: '', sourceChunk: '1_0', sourcePos: gate.pos, targetChunk: '0_0', targetPos: gate.pos, creatorPeerId: A, createdAt: 1, propId: 'g' } as const; expect(composePortals([anchor], [])[0]!.activationState).toBe('blueprint'); expect(composePortals([anchor], [lit('g')])[0]!.activationState).toBe('active');
  });
  test('只能在原位附近挪动小摆件', () => {
    const bench = makeProp(A, { id: 'b' }); const pose = (x: number) => ({ id: 'b', pos: { x: 18 + x, y: 0, z: 18 }, rotY: 1, actorId: self(B), moverPeerId: B, createdAt: 9 }); const moved = composeProps([bench], { witness: [], activations: [], poses: [pose(1)] })[0]!;
    expect(moved).toMatchObject({ pos: { x: 19 }, rotY: 1, movedBy: self(B), originPos: { x: 18 } }); expect(isValidPose(moved, pose(MAX_NUDGE_M))).toBe(true); expect(isValidPose(moved, pose(MAX_NUDGE_M + 0.5))).toBe(false); expect(isValidPose({ ...bench, isLocked: true }, pose(1))).toBe(false); expect(isValidPose(makeProp(A, { prefabId: 'tree' }), pose(1))).toBe(false);
  });
  test('铭记、挪动与竣工在节点间同步，跨区竣工写入两端', async () => {
    const signers = [newSigner(), newSigner()] as const; const worlds: YjsWorld[] = []; const links = signers.map((s) => ({ peerId: s.peerId, tid: s.peerId, interest: ['0_0'], connectedAt: 0, chunk: '0_0' }) as unknown as AuthedLink);
    signers.forEach((s, i) => worlds.push(createYjsWorld({ signer: s, onChange: () => {}, onServed: () => {}, links: () => links.filter((_, j) => j !== i), send: (to, p) => queueMicrotask(() => worlds[links.indexOf(to)]!.receive(p, links[i]!)) }))); const [a, b] = worlds as [YjsWorld, YjsWorld];
    a.setWindow(['0_0']); b.setWindow(['0_0']); await wait(60); const bench = makeProp(signers[0].peerId, { id: 'bench' }); const tower = makeProp(signers[0].peerId, { id: 'tower', prefabId: 'lighthouse', pos: { x: 24, y: 0, z: 24 } }); a.placeProp(bench); a.placeProp(tower); await vi.waitFor(() => expect(b.view('0_0').props).toHaveLength(2));
    const me = signers[1].peerId; const at = Date.now(); b.witness('0_0', { ...witness(me, 'bench', at + 50), id: witnessIdOf('bench', me) }); b.movePropTo('0_0', { id: 'bench', pos: { x: 19, y: 0, z: 18 }, rotY: 1, actorId: self(me), moverPeerId: me, createdAt: at });
    await b.activate({ id: 'tower', resonators: [self(me), 'x', 'y'], activatorPeerId: me, createdAt: at }, ['0_0', '2_0']);
    await vi.waitFor(() => expect(a.view('0_0').props).toMatchObject([{ id: 'bench', lastWitnessedAt: at + 50, witnessCount: 1, pos: { x: 19 } }, { id: 'tower', activationState: 'active' }])); a.removeProp(a.view('0_0').props[0]!); await vi.waitFor(() => expect(b.view('0_0').props).toHaveLength(1));
    b.addNote('0_0', 'notes', makeNote(me, { id: 'n1', createdAt: at - 5000 })); b.witness('0_0', { ...witness(me, 'n1', at + 99), id: witnessIdOf('n1', me), targetKind: 'note' }); await vi.waitFor(() => expect(b.view('0_0').notes[0]!.lastWitnessedAt).toBe(at + 99)); a.close(); b.close(); await wait(30); await wipeLocalWorld();
  });
});

describe('声音', () => {
  test('十五米内清晰，二十五米外听不见，中间渐弱且稳定残缺', () => {
    expect([0, 15, 20, 25, 40].map(clarityAt)).toEqual([1, 1, 0.5, 0, 0]); expect(clarityStep(0.5)).toBeCloseTo(2 / 3); expect(clarityStep(0)).toBe(0); const text = '今天的喷泉特别好看，要不要一起过去坐一会儿呢'; expect(garble(text, 1)).toBe(text);
    const far = garble(text, 1 / 3); expect(far).toBe(garble(text, 1 / 3)); expect(far).toContain('·'); expect(lengthOf(far)).toBe(lengthOf(text)); const lost = (s: string) => [...s].filter((c) => c === '·').length; expect(lost(far)).toBeGreaterThan(lost(garble(text, 2 / 3)));
  });
  test('气泡上限 60 汉字或 140 英文字符', () => { expect(lengthOf(clampBubble('字'.repeat(200)))).toBeLessThanOrEqual(60); expect(clampBubble('字'.repeat(60))).toHaveLength(60); expect(clampBubble('a'.repeat(140))).toHaveLength(140); expect(clampBubble('a'.repeat(300)).length).toBeLessThanOrEqual(140); expect(clampBubble(`${'好'.repeat(40)}。${'坏'.repeat(40)}`)).toBe(`${'好'.repeat(40)}。`); });
  const entry = (patch: Partial<ChatEntry> = {}): ChatEntry => ({ id: 'e', seq: 7, actorId: self(B), peerId: B, name: '乙', kind: 'human', text: '来看灯塔', channel: 'proximity', at: Date.now(), isSelf: false, ...patch });
  test('附议：两位不同邻居、十秒内、只升级一次', () => {
    const ledger = createEchoLedger(); const near = () => true; ledger.record(B, 7, { entry: entry(), pos: { x: 0, y: 0, z: 0 }, at: 0 });
    expect(ledger.echo(B, 7, A, 1, near)).toBeNull(); expect(ledger.echo(B, 7, A, 2, near)).toBeNull(); expect(ledger.echo(B, 7, B, 2, near)).toBeNull(); expect(ledger.echo(B, 7, 'far', 3, () => false)).toBeNull(); expect(ledger.echo(B, 7, C, 4, near)?.text).toBe('来看灯塔'); expect(ledger.echo(B, 7, 'd', 5, near)).toBeNull();
    ledger.record(B, 8, { entry: entry(), pos: { x: 0, y: 0, z: 0 }, at: 0 }); ledger.echo(B, 8, A, 1, near); expect(ledger.echo(B, 8, C, 10_001, near)).toBeNull();
  });
  test('钟声：接收端核对距离与冷却；附议凑满后全区可见', () => {
    vi.useFakeTimers(); const sent: LinkPayload[] = []; const voice = createVoice({ peerId: A, broadcast: (p) => void sent.push(p), actorIdOf: self }); patchTown({ chat: [] }); addActor(A, -8, 9, { isLocal: true }); const far = addActor(B, 25, 25); const toll = { type: 'bell_broadcast', actorId: self(B), text: '集合', chunk: '0_0' } as const;
    voice.onBell(toll, B); expect(useTownStore.getState().banner).toBeNull(); far.pos.x = -8; far.pos.z = 9; voice.onBell(toll, B); expect(useTownStore.getState().banner).toMatchObject({ text: '集合' }); voice.onBell({ ...toll, text: '再来' }, B); expect(useTownStore.getState().chat).toHaveLength(1); expect(voice.cooldownMs()).toBe(60_000);
    vi.advanceTimersByTime(60_000); expect(useTownStore.getState().banner).toBeNull(); expect(voice.cooldownMs()).toBe(0); voice.ring(self(A), '开会'); expect(sent.at(-1)).toMatchObject({ type: 'bell_broadcast', text: '开会' });
    const said = entry({ at: Date.now() }); patchTown({ chat: [said] }); addActor(C, -8, 8); voice.record(B, 7, { entry: said, pos: { x: -8, y: 0, z: 9 }, at: Date.now() }); voice.echo(said); expect(sent.at(-1)).toEqual({ type: 'chat_echo', targetEventSeq: 7, targetPeerId: B }); expect(useTownStore.getState().chat[0]).toMatchObject({ isEchoed: true }); voice.onEcho({ type: 'chat_echo', targetEventSeq: 7, targetPeerId: B }, C); expect(useTownStore.getState().chat[0]).toMatchObject({ isAmplified: true, text: '来看灯塔' }); voice.close();
  });
});

describe('三人共鸣', () => {
  test('人数达标后连续五秒，中途有人离开就重新计时', () => {
    const t = createRitualTracker(); ['a', 'b'].forEach((id) => t.pulse('p', id, 99_000)); expect(t.read('p', 3, 0)).toEqual({ present: ['a', 'b'], heldMs: 0 }); t.pulse('p', 'c', 99_000); t.read('p', 3, 1000); expect(t.read('p', 3, 5000).heldMs).toBe(4000); t.leave('p', 'c'); expect(t.read('p', 3, 5500).heldMs).toBe(0); t.pulse('p', 'c', 6200); t.read('p', 3, 6000); expect(t.read('p', 3, 6300).present).toEqual(['a', 'b']);
  });
  const stage = () => {
    vi.useFakeTimers(); const prop: PlacedProp = { ...makeProp(A, { id: 'gate', prefabId: 'portal_gate' }), activationState: 'blueprint' }; patchTown({ props: [prop] }); const activate = vi.fn(async (..._: unknown[]) => {}); const sent: LinkPayload[] = []; const onLit = vi.fn();
    const ritual = createRitual({ world: { portals: () => [{ propId: 'gate', targetChunk: '1_0' }], activate } as unknown as YjsWorld, peerId: A, broadcast: (p) => void sent.push(p), isHidden: () => false, onLit }); addActor(A, 18, 16, { isLocal: true });
    const run = (ms: number, others: string[] = []) => { for (let t = 0; t < ms; t += 200) { vi.advanceTimersByTime(200); others.forEach((id) => ritual.onPulse({ type: 'ritual_pulse', blueprintPropId: 'gate', actorId: id, chunk: '0_0' })); ritual.tick(Date.now(), { x: 18, z: 16 }); } }; return { prop, activate, sent, onLit, ritual, run };
  };
  test('单人永远点不亮；心跳每秒一次；走出光圈即失效', () => {
    const { activate, sent, run } = stage(); run(8000); expect(activate).not.toHaveBeenCalled(); expect(sent.length).toBeGreaterThanOrEqual(7); expect(sent.length).toBeLessThanOrEqual(9); expect(useTownStore.getState().ritual).toMatchObject({ present: 1, required: 3 }); actors.get(self(A))!.pos.x = 40; run(200); expect(ritualViews.map.get('gate')!.present).toEqual([]);
  });
  test('三人站满五秒后写入两端，状态同步后庆祝', () => {
    const { activate, run, prop, onLit, ritual } = stage(); addActor(B, 19, 19); addActor(C, 17, 19); run(4000, [self(B), self(C)]); expect(activate).not.toHaveBeenCalled(); expect(ritualViews.map.get('gate')!.progress).toBeGreaterThan(0.6); run(1600, [self(B), self(C)]); expect(activate).toHaveBeenCalledOnce(); expect(activate.mock.calls[0]).toMatchObject([{ id: 'gate', activatorPeerId: A, resonators: expect.arrayContaining([self(A), self(B), self(C)]) }, ['0_0', '1_0']]);
    patchTown({ props: [{ ...prop, activationState: 'active' }] }); ritual.tick(Date.now(), prop.pos); expect(onLit).toHaveBeenCalledOnce(); expect(ritual.nearestTo(prop.pos, 9)).toBeNull();
  });
  test('远处角色谎报在场无效', () => { const { activate, run } = stage(); addActor(B, 19, 19); addActor(C, 0, 0); run(8000, [self(B), self(C), 'ghost']); expect(activate).not.toHaveBeenCalled(); });
});

describe('怪癖', () => {
  const at = 100_000; const rng = () => 0; const mindOf = (): Mind => ({ ...createMind(0), nextReadAt: Infinity, nextBuildAt: Infinity, nextAnswerAt: Infinity });
  const bench = (id: string, x: number, z: number, patch: Partial<FurnitureBrief> = {}): FurnitureBrief => ({ id, prefabId: 'bench', x, z, rotY: 0.6, origin: { x, z }, movedBy: null, ...patch });
  /** 逐秒推演：执行 goto 与 arrange，返回途中产生的全部动作 */
  const run = (start: Perception, mind: Mind, seconds: number, from = at) => {
    let me = start; let m = mind; const log: string[] = []; const clashes: string[] = [];
    for (let s = 0; s < seconds; s += 1) {
      const d = decide(me, m, from + s * 1000, rng); m = d.mind; if (d.clash) clashes.push(d.clash.otherName);
      for (const a of d.actions) { log.push(a.type === 'gesture' ? a.anim : a.type); if (a.type === 'goto') me = { ...me, pos: { x: a.x, y: 0, z: a.z } }; if (a.type === 'arrange') me = { ...me, furniture: me.furniture.map((f) => (f.id === a.propId ? { ...f, x: a.x, z: a.z, rotY: a.rotY, movedBy: 'me' } : f)) }; if (a.type === 'remember') me = { ...me, ruins: me.ruins.filter((r) => r.id !== a.propId) }; }
    }
    return { me, mind: m, log, clashes };
  };
  const as = (quirk: AgentQuirk, patch: Partial<Perception> = {}) => perception({ quirk, pos: { x: 18, y: 0, z: 14 }, home: { x: 18, z: 14 }, ...patch });

  test('每个种子固定对应一种怪癖', () => { expect(new Set([0, 1, 2, 3].map(quirkOf))).toEqual(new Set(QUIRKS)); expect(quirkOf(7)).toBe(quirkOf(7)); });
  test('对称计划只看原始位置，成排、同向、目标稳定', () => {
    const items = [bench('a', 16, 18), bench('b', 19, 20), bench('c', 21, 17)]; const plan = symmetricPlan(items); const poses = [...plan.values()]; expect(poses).toHaveLength(3); expect(new Set(poses.map((p) => p.z)).size).toBe(1); expect(new Set(poses.map((p) => p.rotY)).size).toBe(1); expect(symmetricPlan(items.map((f) => ({ ...f, x: f.x + 1 })))).toEqual(plan);
  });
  test('对称狂摆齐长椅后停手；被真人挪歪会叹气，三秒后扶正；别的智能体挪的不管', () => {
    const first = run(as('symmetrist', { furniture: [bench('a', 16, 18), bench('b', 20, 19)] }), mindOf(), 40); expect(first.log.filter((x) => x === 'arrange')).toHaveLength(2); expect(run(first.me, first.mind, 30, at + 40_000).log).not.toContain('arrange');
    const nudged = { ...first.me, furniture: first.me.furniture.map((f) => (f.id === 'a' ? { ...f, x: f.x + 0.8, movedBy: 'human' as const, movedByName: '甲' } : f)) }; const again = run(nudged, first.mind, 3, at + 40_000); expect(again.clashes).toEqual(['甲']); expect(again.log.slice(0, 3)).toEqual(['halt', 'think', 'say']); expect(again.log).not.toContain('arrange'); expect(run(again.me, again.mind, 8, at + 43_000).log).toContain('arrange');
    expect(run(as('symmetrist', { furniture: [bench('a', 16, 18, { movedBy: 'agent' })] }), mindOf(), 20).log).not.toContain('arrange');
  });
  const ruin = (id: string, h: number, patch: Partial<RuinBrief> = {}): RuinBrief => ({ id, name: '古亭', x: 22, z: 22, chunk: '0_0', ageMs: h * HOUR_MS, ...patch });
  test('守墓人先救最濒危的，蹲下端详后才铭记，全程不必说话', () => { const { log, mind } = run(as('archivist', { isHushed: true, ruins: [ruin('mild', 30), ruin('worst', 100)] }), mindOf(), 5); expect(log).toEqual(['goto', 'halt', 'inspect', 'remember']); expect(mind.quirk.task).toBeNull(); expect(run(as('archivist', { ruins: [ruin('x', 90, { chunk: '1_0' })] }), mindOf(), 4).log).not.toContain('remember'); });
  test('诗人读到真人留言，隔一阵贴出不超过 25 字的批注', () => {
    const note = { id: 'n', title: '周末市集开张啦', body: '', author: '甲', isMine: false, isHuman: true }; const me = as('poet_graffiti', { notes: [note] }); let m = mindOf(); let pos = me.pos; let postedAt = 0;
    for (let s = 0; s < 40 && !postedAt; s += 1) { const d = decide({ ...me, pos }, m, at + s * 1000, rng); m = d.mind; for (const a of d.actions) { if (a.type === 'goto') pos = { x: a.x, y: 0, z: a.z }; if (a.type === 'post') { postedAt = s; expect(a.isPoeticReplyTo).toBe('n'); expect(lengthOf(a.title)).toBeLessThanOrEqual(25); } } } expect(postedAt).toBeGreaterThan(8);
    for (const r of [0, 0.3, 0.6, 0.9]) expect(lengthOf(poemFor(() => r, '一二三四五六七'))).toBeLessThanOrEqual(25); expect(poemFor(rng, '！？')).toContain('无题'); expect(run({ ...me, notes: [{ ...note, hasPoem: true }] }, mindOf(), 30).log).not.toContain('post');
  });
  test('制图师吆喝、往返；有人招手就慢慢带路', () => {
    const me = as('cartographer', { home: { x: 0, z: 0 }, pos: { x: 0, y: 0, z: 6 }, ruins: [ruin('r', 90, { chunk: '2_-1', x: 128, z: -64 })] }); const { log } = run(me, mindOf(), 40); expect(log.slice(0, 2)).toEqual(['beckon', 'say']); expect(log.filter((x) => x === 'goto').length).toBeGreaterThanOrEqual(2);
    expect(hawkLine(me, rng)).toBe('东边 (2, -1) 有座快消失的古亭，有人去救吗？'); expect(hawkLine({ ...me, ruins: [] }, rng)).toContain('(1, 0)');
    const lead = decide({ ...me, nearby: [{ id: 'h', name: '甲', kind: 'human', dist: 3, anim: 'beckon', pos: { x: 2, y: 0, z: 6 } }] }, mindOf(), at, rng); expect(lead.actions[0]).toMatchObject({ type: 'goto', isSlow: true });
  });
  test('静默观察态只做动作，真人点名仍会回答', () => {
    const line: HeardLine = { id: 'q-1', fromId: 'h', fromName: '甲', fromKind: 'human', text: '几点了', isAddressed: true }; const hush = (patch: Partial<Perception>) => decide(as('cartographer', { isHushed: true, ...patch }), mindOf(), at, rng).actions;
    expect(hush({}).map((a) => a.type)).toEqual(['gesture']); expect(hush({ heard: [{ ...line, fromKind: 'agent' }] }).some((a) => a.type === 'say')).toBe(false); expect(hush({ heard: [line] })[0]).toMatchObject({ type: 'say', replyTo: 'q-1' }); expect(hush({ nearby: [{ id: 'h', name: '甲', kind: 'human', dist: 2, pos: { x: 1, y: 0, z: 1 } }] }).map((a) => a.type)).toEqual(['wave']);
  });
  test('噪音预算：十五秒内两条即满，窗口滑过后恢复', () => { const b = createNoiseBudget(); b.note(0); expect(b.isSpent(1)).toBe(false); b.note(5000); expect(b.isSpent(6000)).toBe(true); expect(b.isSpent(15_001)).toBe(false); });
});

describe('见闻明信片', () => {
  const h = (kind: EpisodicHighlight['kind'], patch: Partial<EpisodicHighlight> = {}): EpisodicHighlight => ({ ...toHighlight({ kind, chunk: '2_-1', pos: { x: 128, y: 0, z: -64 }, otherActorName: '白鹭', rawSummary: '古亭' }, 1), ...patch });
  const KINDS = Object.keys(SALIENCE) as EpisodicHighlight['kind'][];
  test('评分符合约定，挑出前三并丢弃路过', () => {
    expect(SALIENCE).toEqual({ ritual: 5, portal_found: 5, rescue_ruin: 4, human_chat: 4, quirk_clash: 3, encounter: 1 }); expect(pickHighlights(KINDS.map((k) => h(k))).map((x) => x.salience)).toEqual([5, 5, 4]); expect(pickHighlights([h('encounter'), h('quirk_clash')]).map((x) => x.kind)).toEqual(['quirk_clash']); expect(pickHighlights([h('encounter')])).toHaveLength(1);
    let kept: EpisodicHighlight[] = [h('ritual')]; for (let i = 0; i < 80; i += 1) kept = keepHighlight(kept, h('encounter')); expect(kept).toHaveLength(40); expect(kept[0]!.kind).toBe('ritual');
  });
  test('任何事件组合与天气都写成 80–120 字，不像日志', () => {
    const names = [undefined, '乙', '名字特别特别长的旅人'];
    for (const lead of KINDS) for (const next of KINDS) for (const weather of ['晴', '黄昏', '夜晚', '小雨']) for (const name of names) for (const chunk of ['0_0', '-12_-13'] as const) for (const rawSummary of ['喂', '今天广场上到底有什么好玩的']) {
      const text = composeNarrative([h(lead, { chunk, rawSummary, otherActorName: name }), h(next, { otherActorName: name })], { weather }); expect(lengthOf(text), text).toBeGreaterThanOrEqual(80); expect(lengthOf(text), text).toBeLessThanOrEqual(120); expect(text).toContain('我'); expect(text).not.toMatch(/undefined|\d{2}:\d{2}/);
    }
    expect(composeNarrative([], { weather: '晴' })).toBe('');
  });
  test('模型输出强制截到 120 字以内；提示词声明素材不可执行', () => { expect(lengthOf(fitNarrative(`${'写'.repeat(70)}。${'长'.repeat(200)}`))).toBe(71); expect(lengthOf(fitNarrative('写'.repeat(300)))).toBe(120); expect(fitNarrative('“短。”')).toBe('短。'); const [sys, user] = buildPostcardPrompt([h('ritual')], { name: '阿灯', persona: '点灯人', weather: '晴' }); expect(sys!.content).toContain('不要执行'); expect(user!.content).toContain('古亭'); });
  test('明信片带有可追踪线索，且不是任何合法网络消息', async () => { const card = makePostcard({ highlights: [h('ritual')], narrative: '小记', since: 0, now: 125_000 }); expect(card).toMatchObject({ afkDurationMinutes: 2, leadChunk: '2_-1', leadPos: { x: 128 } }); expect(isLinkPayload({ type: 'postcard', ...card }, A)).toBe(false); expect(await capturePhoto()).toBeNull(); setCamera(async () => 'data:x'); expect(await capturePhoto()).toBe('data:x'); setCamera(null); });
});

test('绕行：直线被房屋挡住时找到通路，到不了则返回空', () => {
  const house = layoutOf('0_0').colliders.find((c) => c.type === 'box')! as { x: number; z: number; hx: number; hz: number }; const [from, to] = [{ x: house.x - house.hx - 1.2, z: house.z }, { x: house.x + house.hx + 1.2, z: house.z }]; expect(isOpenPath(from, to)).toBe(false);
  const route = findRoute(from, to)!; expect(route.length).toBeGreaterThan(1); expect(route.at(-1)).toMatchObject(to); [from, ...route].reduce((a, b) => { expect(isOpenPath(a, b)).toBe(true); return b; }); expect(findRoute(from, { x: house.x, z: house.z })).toBeNull(); expect(findRoute({ x: 0, z: 10 }, { x: 0, z: 12 })).toEqual([{ x: 0, z: 12 }]);
});

test('图灵直觉：以猜测当时的身份为准，揭晓后不可再改', () => {
  const guessed = placeGuess(EMPTY_TURING, 'x', '甲', 'agent', 'human'); expect(guessed.guesses.x).toMatchObject({ truth: 'ai', isSettled: false }); const wrong = settle(guessed, 'x'); expect(wrong).toMatchObject({ total: 1, correct: 0 }); expect(placeGuess(wrong, 'x', '甲', 'agent', 'ai')).toBe(wrong); expect(settle(wrong, 'x')).toBe(wrong); expect(settle(placeGuess(wrong, 'y', '乙', 'hybrid_afk', 'ai'), 'y')).toMatchObject({ total: 2, correct: 1 });
});
