import { afterEach, describe, expect, test, vi } from 'vitest';
import type { AuthedLink } from '../src/net/transport';
import { isPlacedProp } from '../src/net/validator';
import { actors, applyTransform, createActor, interpolateRemotes, toPacket } from '../src/state/actors';
import { ARC_LIFETIME_MS, pushArc, thoughtArcs } from '../src/state/arcs';
import { fromBase64, toBase64 } from '../src/state/base64';
import { createRecordVerifier, enforceBuildLimits, readRecords } from '../src/state/records';
import { COLLECTION_LIMITS } from '../packages/core/src/index';
import { patchIfChanged, pushChat, showToast, useTownStore } from '../src/state/useTownStore';
import { createYjsWorld, wipeLocalWorld, type YjsWorld } from '../src/state/yjsWorld';
import type { ChunkKey, LinkPayload, SemanticArtifact } from '../src/types/protocol';
import { makeNote, makeProp, newSigner, wait } from './helpers';

const signer = newSigner(); const evil = newSigner();
afterEach(() => { vi.useRealTimers(); actors.clear(); });

test('base64 大块往返', () => { const b = new Uint8Array(100_000).map((_, i) => i % 256); expect(fromBase64(toBase64(b))).toEqual(b); });

describe('记录校验', () => {
  test('验签后可见，冒名/错键/未来时间的记录被忽略', async () => {
    const done = vi.fn(); const v = createRecordVerifier(done); const p = makeProp(signer.peerId); const forged = makeProp(signer.peerId); const future = makeProp(signer.peerId, { createdAt: Date.now() + 1e9 });
    const tampered = { ...signer.sign(p), payload: { ...p, id: 'q' } };
    const entries: [string, unknown][] = [[p.id, signer.sign(p)], [forged.id, evil.sign(forged)], ['错键', signer.sign(p)], [future.id, signer.sign(future)], ['q', tampered], ['乱', 1]];
    const read = () => readRecords(entries, isPlacedProp, (r) => r.creatorPeerId, v);
    expect(read()).toEqual([]); await vi.waitFor(() => expect(done).toHaveBeenCalled()); expect(read().map((r) => r.id)).toEqual([p.id]);
  });
  test('同一作者每分钟超过 10 个被忽略，且与输入顺序无关', () => {
    const list = Array.from({ length: 14 }, (_, i) => makeProp('a', { id: `p${i}`, createdAt: 1000 + i })); const later = makeProp('a', { createdAt: 90_000 });
    const kept = enforceBuildLimits([...list, later]); expect(kept).toHaveLength(11); expect(enforceBuildLimits([later, ...list].reverse())).toEqual(kept);
  });
});

describe('Yjs 世界', () => {
  /** 用内存链路把若干世界两两相连 */
  const cluster = (n: number) => {
    const signers = Array.from({ length: n }, () => newSigner()); const worlds: YjsWorld[] = [];
    const link = (i: number) => ({ peerId: signers[i]!.peerId, chunk: '0_0', interest: ['0_0', '50_50'] }) as unknown as AuthedLink; const links = signers.map((_, i) => link(i));
    signers.forEach((s, i) => worlds.push(createYjsWorld({ signer: s, onChange: () => {}, links: () => links.filter((_, j) => j !== i), send: (to, p: LinkPayload) => queueMicrotask(() => worlds[links.indexOf(to)]!.receive(p, links[i]!)) })));
    return { signers, worlds, links };
  };
  test('增删同步、迟到者补齐、本机持久化可重置', async () => {
    const { signers, worlds: [a, b], links } = cluster(2); const c: ChunkKey = '0_0'; a!.setWindow([c]); b!.setWindow([c]); await wait(80);
    const now = Date.now();
    const prop: SemanticArtifact = {
      artifactId: 'prop_bench-st', name: 'Bench', parentKind: 'chunk_ground', parentId: c, pos: { x: 10, y: 0, z: 10 },
      creatorPeerId: signers[0]!.peerId, holderPeerId: signers[0]!.peerId, stateText: 'Bench', accessRule: 'public', portable: false,
      createdAt: now, lastMutatedAt: now, lastWitnessedAt: now, recentWitnesses: [], historyTail: [], propKind: 'bench', rot: 0,
    };
    const note = makeNote(signers[0]!.peerId);
    expect(a!.putArtifact(c, prop)).toBe(true); a!.addNote(c, 'notes', note); a!.addLog(c, { id: 'l', text: '日志', authorPeerId: signers[0]!.peerId, createdAt: 1 });
    await vi.waitFor(() => { expect(b!.allProps().map((p) => p.id)).toContain('bench-st'); expect(b!.view(c).notes).toHaveLength(1); expect(b!.view(c).log).toHaveLength(1); });
    const gone: SemanticArtifact = {
      ...prop, dismantled: true, lastMutatedAt: now + 1,
      physics: { massKg: 38, durability: 0, maxDurability: 80, hardness: 1, footprintRadiusM: 0.9 },
    };
    expect(a!.putArtifact(c, gone)).toBe(true); a!.removeNote(c, 'notes', note.id); await vi.waitFor(() => { expect(b!.allProps().map((p) => p.id)).not.toContain('bench-st'); expect(b!.view(c).notes).toEqual([]); });
    a!.syncWith(links[1]!); expect(a!.openChunks()).toEqual([c]);
    expect(a!.putArtifact('8_0' as ChunkKey, { ...prop, artifactId: 'prop_far', parentId: '8_0', pos: { x: 500, y: 0, z: 0 } } as SemanticArtifact)).toBe(false);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {}); a!.receive({ type: 'crdt_update', chunk: c, update: '!!' }, links[1]!); expect(warn).toHaveBeenCalled(); a!.receive({ type: 'actor_leave', actorId: 'x' }, links[1]!);
    a!.setWindow([]); expect(a!.openChunks()).toEqual([]); expect(a!.view(c).props).toEqual([]); a!.close(); b!.close(); await wait(50);
    await wipeLocalWorld(); expect((await indexedDB.databases()).filter((d) => d.name?.startsWith('town-'))).toEqual([]);
  });
  test('公告超过上限时裁掉最旧的', async () => {
    const { signers, worlds: [a] } = cluster(1); a!.setWindow(['0_0']); await wait(50);
    for (let i = 0; i < 103; i += 1) a!.addNote('0_0', 'notes', makeNote(signers[0]!.peerId, { id: `n${i}`, createdAt: 1000 + i }));
    const perAuthor = COLLECTION_LIMITS.notes.maxPerAuthor;
    await vi.waitFor(() => expect(a!.view('0_0').notes).toHaveLength(perAuthor));
    expect(a!.view('0_0').notes.at(-1)!.id).toBe(`n${103 - perAuthor}`);
    a!.close();
  });
});

describe('运行时状态', () => {
  test('远端角色插值推进，本地角色不受影响', () => {
    const init = { id: 'r', ownerPeerId: 'p', kind: 'human', name: '乙', avatarSeed: 1, pos: { x: 0, y: 0, z: 0 } } as const; const r = createActor(init, false); const l = createActor({ ...init, id: 'l' }, true); actors.set('r', r); actors.set('l', l);
    applyTransform(r, { ...toPacket(r, 1000), pos: { x: 0, y: 0, z: 0 } }, 1000); applyTransform(r, { ...toPacket(r, 1100), pos: { x: 1, y: 0, z: 0 }, displayName: '新名' }, 1100);
    interpolateRemotes(1180); expect(r.pos.x).toBeCloseTo(0.5, 1); expect(r.name).toBe('新名'); expect(l.pos.x).toBe(0); expect(toPacket({ ...l, rotY: 1.23456 }, 5).rotY).toBe(1.235);
  });
  test('弧线过期清理', () => { vi.useFakeTimers(); pushArc('a', 'b', 't'); vi.advanceTimersByTime(ARC_LIFETIME_MS + 1); pushArc('a', 'c', 't'); expect(thoughtArcs.list.map((x) => x.to)).toEqual(['c']); });
  test('聊天有上限，提示自动消失，无变化不触发渲染', () => {
    vi.useFakeTimers(); for (let i = 0; i < 90; i += 1) pushChat({ id: `${i}`, seq: i, actorId: 'a', peerId: 'p', name: 'n', kind: 'human', text: 't', channel: 'chunk', at: 0, isSelf: false }); expect(useTownStore.getState().chat).toHaveLength(80);
    showToast('嗨'); expect(useTownStore.getState().toast).toBe('嗨'); vi.runAllTimers(); expect(useTownStore.getState().toast).toBeNull();
    const seen = vi.fn(); const off = useTownStore.subscribe(seen); patchIfChanged('peers', []); expect(seen).not.toHaveBeenCalled(); patchIfChanged('worldTime', 9); expect(seen).toHaveBeenCalledOnce(); off();
  });
});
