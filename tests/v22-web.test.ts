import { describe, expect, test, vi } from 'vitest';
import * as Y from 'yjs';
import { createNatives, type NativeDeps } from '../src/app/natives';
import { createNativeStage } from '../src/app/nativeStage';
import { createSigner, generateSecretKeyHex } from '../src/crypto/signing';
import { isLinkPayload } from '../src/net/validator';
import { actors } from '../src/state/actors';
import { thoughtArcs } from '../src/state/arcs';
import { cleanRental, DEFAULT_RENTAL, loadRental, saveRental } from '../src/state/rental';
import type { ChunkKey, LinkPayload, SignedEnvelope } from '../src/types/protocol';
import type { ComputeRentalConfig } from '../packages/core/src/protocol/v2_2';

let clock = 1_800_000_000_000;
const now = () => clock;
const reply = async () => '{"say":"下午好","episode":"看了看街口","importance":4,"addSteps":["记下见闻"]}';

interface Peer {
  chunk: ChunkKey;
  doc: Y.Doc;
  natives: ReturnType<typeof createNatives>;
  signer: ReturnType<typeof createSigner>;
  watch: ChunkKey[];
  rewarded: string[];
  sent: LinkPayload['type'][];
}

/** 内存里的几台浏览器：消息按真实校验器过一遍再送达 */
const createTown = () => {
  const peers: Peer[] = [];
  const spawn = (chunk: ChunkKey, rental: Partial<ComputeRentalConfig> = {}, over: Partial<NativeDeps> = {}): Peer => {
    const signer = createSigner(generateSecretKeyHex(), now);
    const me = { chunk, doc: new Y.Doc(), signer, watch: [] as ChunkKey[], rewarded: [] as string[], sent: [] as LinkPayload['type'][] } as Peer;
    const linkTo = (p: Peer) => ({ peerId: p.signer.peerId, chunk: p.chunk, device: '' });
    const deliver = (to: Peer, message: LinkPayload | SignedEnvelope<LinkPayload>) => {
      const env = 'senderPeerId' in message ? message : signer.sign<LinkPayload>(message);
      expect(isLinkPayload(env.payload, env.senderPeerId)).toBe(true);
      me.sent.push(env.payload.type);
      to.natives.receive(env as never, linkTo(me) as never);
    };
    const transport = {
      links: () => peers.filter((p) => p !== me).map(linkTo),
      send: (link: { peerId: string }, message: LinkPayload) => deliver(peers.find((p) => p.signer.peerId === link.peerId)!, message),
      setWatch: (chunks: ChunkKey[]) => { me.watch = chunks; },
    };
    const config: ComputeRentalConfig = { ...DEFAULT_RENTAL, enabled: true, maxTicksPerHour: 100, ...rental };
    me.natives = createNatives({
      signer, now, transport: () => transport as never, docOf: (c) => (c === me.chunk ? me.doc : undefined), chunk: () => me.chunk, window: () => [me.chunk],
      displayName: () => '测试者', position: () => ({ x: 1, y: 0, z: 1 }), config: () => config, model: () => ({ label: 'm', tier: 2 }), generate: reply,
      trustOf: () => 1, isLowQuality: () => false, hostRuins: () => [], isVital: () => true,
      reward: (executor) => me.rewarded.push(executor), onTick: () => {}, onChange: () => {}, ...over,
    });
    peers.push(me);
    return me;
  };
  return { spawn, leave: (p: Peer) => peers.splice(peers.indexOf(p), 1), sync: (a: Peer, b: Peer) => { Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc)); b.natives.sync(); } };
};

const draft = { name: '石榴', temperament: '爱记事', values: '守信；不说谎', goal: '认识邻居', ticks: 5 };
const tickUntil = async (p: Peer, done: () => boolean) => {
  for (let i = 0; i < 20 && !done(); i += 1) {
    clock += 16_000;
    await p.natives.step();
  }
  expect(done()).toBe(true);
};

describe('浏览器里的世界原住民', () => {
  test('窗口 A 关掉后，窗口 B 从区块文档里接着干', async () => {
    const town = createTown();
    const a = town.spawn('0_0');
    expect(a.natives.found(draft)).toBeNull();
    const id = a.natives.visible()[0]!.nativeId;
    await tickUntil(a, () => a.natives.visible()[0]!.stateVersion === 3);
    const before = a.natives.visible()[0]!;
    expect(before.episodicBuffer).toHaveLength(3);
    expect(before.workingWorkspace.dailyPlan.length).toBeGreaterThan(0);

    const b = town.spawn('0_0');
    town.sync(a, b);
    town.leave(a);
    clock += 120_000;
    await tickUntil(b, () => b.natives.visible()[0]!.stateVersion === 4);
    const after = b.natives.visible()[0]!;
    expect(after.nativeId).toBe(id);
    expect(after.lastExecutorPeerId).toBe(b.signer.peerId);
    expect(after.episodicBuffer.slice(0, 3)).toEqual(before.episodicBuffer);
    expect(b.natives.stats()).toMatchObject({ ticks: 1, hosted: [id] });
  });

  test('全图出租：远处节点拉取数据、接单、向赞助人核销', async () => {
    const town = createTown();
    const sponsor = town.spawn('5_-3', { enabled: false });
    expect(sponsor.natives.found(draft)).toBeNull();
    const renter = town.spawn('0_0', { scope: 'global_market' });
    renter.natives.discover();
    expect(renter.natives.all().map((n) => n.chunk)).toEqual(['5_-3']);
    expect(renter.natives.visible()).toHaveLength(0); // 远区块不进画面
    expect(renter.watch).toEqual(['5_-3']);
    await tickUntil(renter, () => renter.natives.stats().ticks === 1);
    expect(sponsor.natives.visible()[0]).toMatchObject({ stateVersion: 1, lastExecutorPeerId: renter.signer.peerId });
    expect(sponsor.rewarded).toEqual([renter.signer.peerId]);
  });

  test('唤生与赞助的限制', () => {
    const town = createTown();
    const faint = town.spawn('0_0', {}, { isVital: () => false });
    expect(faint.natives.found(draft)).toContain('微光');
    const a = town.spawn('0_0');
    expect(a.natives.found({ ...draft, ticks: 0 })).not.toBeNull();
    expect(a.natives.found({ ...draft, name: ' ' })).not.toBeNull();
    expect(a.natives.found(draft)).toBeNull();
    expect(a.natives.found({ ...draft, name: '二号' })).toContain('唤生过');
    const id = a.natives.visible()[0]!.nativeId;
    expect(a.natives.sponsor(id, 5)).toBeNull();
    expect(a.natives.sponsor(id, 1000)).not.toBeNull();
    expect(a.natives.visible()[0]!.sponsorClaimIds).toHaveLength(2);
    expect(a.natives.has(id)).toBe(true);
    expect(a.natives.has('native:0000000000000000')).toBe(false);
  });

  test('画面：原住民登场、说话带光束、休眠时静坐', async () => {
    const town = createTown();
    const stage = createNativeStage(() => null);
    const onTick = vi.fn(stage.tick);
    const a = town.spawn('0_0', {}, { onTick });
    a.natives.found(draft);
    expect(stage.sync(a.natives.visible(), () => false, clock)).toBe(true);
    const id = a.natives.visible()[0]!.nativeId;
    await tickUntil(a, () => onTick.mock.calls.length === 1);
    expect(actors.get(id)).toMatchObject({ name: '石榴', bubble: '下午好' });
    expect(thoughtArcs.list.at(-1)).toMatchObject({ from: `sky:${id}`, to: id, kind: 'native' });
    clock += 11 * 60_000;
    stage.sync(a.natives.visible(), () => false, clock);
    expect(actors.get(id)!.anim).toBe('sit');
    stage.sync([], () => false, clock);
    expect(actors.has(id)).toBe(false);
  });

  test('出租设置只认合法值，存储不可用时用默认值', () => {
    expect(cleanRental({ enabled: 'yes', scope: 'mars', maxTicksPerHour: 9999, preferredNativeIds: ['x', 'native:ab'] }))
      .toMatchObject({ enabled: false, scope: 'local_chunk', maxTicksPerHour: 120, preferredNativeIds: ['native:ab'] });
    expect(() => saveRental(DEFAULT_RENTAL)).not.toThrow();
    expect(loadRental().enabled).toBe(false);
  });
});
