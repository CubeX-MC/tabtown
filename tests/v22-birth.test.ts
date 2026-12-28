import { describe, expect, test } from 'vitest';
import * as Y from 'yjs';
import { createNatives, type NativeDeps } from '../src/app/natives';
import type { CradleInvite } from '../src/app/nativeBirth';
import { createSigner, generateSecretKeyHex } from '../src/crypto/signing';
import { isLinkPayload } from '../src/net/validator';
import { DEFAULT_RENTAL } from '../src/state/rental';
import type { ChunkKey, LinkPayload, SignedEnvelope } from '../src/types/protocol';
import { CHUNK_SIZE, WORLD_RADIUS_CHUNKS } from '../src/types/world';
import { applyNativeDiff } from '../packages/core/src/native/diff';
import { isAdjacentChunk, neighbourChunks, signCosign } from '../packages/core/src/native/crowding';
import { verifyGenesis } from '../packages/core/src/native/registry';
import {
  NATIVE_CHUNK_SIZE, NATIVE_WORLD_RADIUS, type NativeGenesisCore, type NativeGenesisPayload,
} from '../packages/core/src/protocol/v2_2';

let clock = 1_800_000_000_000;
const now = () => clock;
const signerOf = () => createSigner(generateSecretKeyHex(), now);
const coreOf = (founderPeerIds: string[]): NativeGenesisCore =>
  ({ name: '石榴', temperament: '爱记事', coreValues: [], createdAt: clock, founderPeerIds });

interface Peer {
  id: string;
  doc: Map<ChunkKey, Y.Doc>;
  natives: ReturnType<typeof createNatives>;
  cradle: ReturnType<NonNullable<NativeDeps['cradle']>>;
  invite: CradleInvite | null;
  born: string[];
}

const createTown = () => {
  const peers: Peer[] = [];
  const spawn = (loaded: ChunkKey[] = ['0_0', '1_0'], over: Partial<NativeDeps> = {}): Peer => {
    const signer = signerOf();
    const me = { id: signer.peerId, doc: new Map(loaded.map((c) => [c, new Y.Doc()])), cradle: null, invite: null, born: [] } as unknown as Peer;
    const transport = {
      links: () => peers.filter((p) => p !== me).map((p) => ({ peerId: p.id, chunk: '0_0', device: '' })),
      send: (link: { peerId: string }, message: LinkPayload | SignedEnvelope<LinkPayload>) => {
        const env = 'senderPeerId' in message ? message : signer.sign<LinkPayload>(message);
        expect(isLinkPayload(env.payload, env.senderPeerId)).toBe(true);
        peers.find((p) => p.id === link.peerId)!.natives.receive(env as never, { peerId: me.id, chunk: '0_0', device: '' } as never);
      },
      setWatch: () => {},
    };
    me.natives = createNatives({
      signer, now, transport: () => transport as never, docOf: (c) => me.doc.get(c), chunk: () => '0_0', window: () => loaded,
      displayName: () => '测试者', position: () => ({ x: 1, y: 0, z: 1 }), config: () => DEFAULT_RENTAL, model: () => null,
      generate: async () => '', trustOf: () => 0, isLowQuality: () => false, hostRuins: () => [], isVital: () => true,
      reward: () => {}, onTick: () => {}, onChange: () => {},
      cradle: () => me.cradle, onInvite: (i) => { me.invite = i; }, onBorn: (name) => me.born.push(name), ...over,
    });
    peers.push(me);
    return me;
  };
  return { spawn };
};

const draft = { name: '石榴', temperament: '爱记事', values: '守信', goal: '认识邻居', ticks: 1 };
const inRing = (me: Peer, ...others: Peer[]) => { me.cradle = { id: 'cradle-1', others: others.map((p) => p.id) }; };

describe('三人共鸣唤生', () => {
  test('没有签名的“创始人”不算数，伪造或改过内容的签名也不行', () => {
    const [a, b, c] = [signerOf(), signerOf(), signerOf()];
    const core = coreOf([a.peerId, b.peerId, c.peerId]);
    const born = (cosigns?: NativeGenesisPayload['cosigns'], initialGoal = '目标') => verifyGenesis(
      a.sign<NativeGenesisPayload>({ type: 'native_genesis', genesisCore: core, initialGoal, chunk: '0_0', pos: { x: 0, y: 0, z: 0 }, cosigns }), clock);
    const both = [signCosign(b, core, '目标', '0_0'), signCosign(c, core, '目标', '0_0')];
    expect(born()).toBeNull();
    expect(born([both[0]!])).toBeNull();
    expect(born([both[0]!, { peerId: c.peerId, signature: both[0]!.signature }])).toBeNull();
    expect(born(both, '被改过的目标')).toBeNull();
    expect(born(both)).toMatchObject({ stateVersion: 0 });
  });

  test('发起人邀请圈里两位，两人都点同意后出生', () => {
    const town = createTown();
    const [a, b, c] = [town.spawn(), town.spawn(), town.spawn()];
    inRing(a, b, c); inRing(b, a, c); inRing(c, a, b);
    expect(a.natives.gather(draft)).toBeNull();
    expect(b.invite?.genesisCore.name).toBe('石榴');
    expect(b.natives.acceptInvite()).toBeNull();
    expect(a.natives.visible()).toHaveLength(0);
    expect(c.natives.acceptInvite()).toBeNull();
    expect(a.born).toEqual(['石榴']);
    expect(a.natives.visible()[0]!.genesisCore.founderPeerIds).toHaveLength(3);
    expect(a.natives.visible()[0]!.sponsorClaimIds).toHaveLength(0);
  });

  test('不在摇篮里、人不够、邀请过期都不会唤生', () => {
    const town = createTown();
    const [a, b, c] = [town.spawn(), town.spawn(), town.spawn()];
    expect(a.natives.gather(draft)).toContain('摇篮');
    inRing(a, b);
    expect(a.natives.gather(draft)).toContain('两位');
    inRing(a, b, c);
    expect(a.natives.gather(draft)).toBeNull();
    expect(b.invite).toBeNull(); // b 不在同一座摇篮里，不理会
    inRing(b, a, c);
    a.natives.gather(draft);
    clock += 61_000;
    expect(b.natives.acceptInvite()).toContain('过期');
    b.natives.declineInvite();
    expect(a.born).toEqual([]);
  });
});

describe('街区住满后的迁移', () => {
  test('core 与网页用同一套街区尺寸', () => {
    expect([NATIVE_CHUNK_SIZE, NATIVE_WORLD_RADIUS]).toEqual([CHUNK_SIZE, WORLD_RADIUS_CHUNKS]);
    expect(neighbourChunks('0_0')).toHaveLength(8);
    expect(neighbourChunks('12_12')).toHaveLength(3);
    expect(isAdjacentChunk('0_0', '2_0')).toBe(false);
  });

  test('第四位直接生在隔壁；整片住满才拒绝', () => {
    const town = createTown();
    const peers = [town.spawn(), town.spawn(), town.spawn(), town.spawn()];
    const docs = new Map(peers[0]!.doc);
    const chunks = peers.map((p) => {
      p.doc.clear();
      for (const [k, d] of docs) p.doc.set(k, d);
      p.natives.sync();
      clock += 1000;
      expect(p.natives.found(draft)).toBeNull();
      return p.natives.all().find((n) => n.genesisCore.founderPeerIds[0] === p.id)!;
    });
    expect(chunks.map((n) => n.chunk)).toEqual(['0_0', '0_0', '0_0', '1_0']);
    expect(chunks[3]!.pos.x).toBe(chunks[0]!.pos.x + NATIVE_CHUNK_SIZE);
    const lonely = town.spawn(['0_0']);
    lonely.doc.set('0_0', docs.get('0_0')!);
    lonely.natives.sync();
    expect(lonely.natives.found(draft)).toContain('住满');
  });

  test('只能挪到相邻街区，且只能在行动回合里', () => {
    const town = createTown();
    const a = town.spawn();
    a.natives.found(draft);
    const state = a.natives.visible()[0]!;
    expect(applyNativeDiff(state, { tickKind: 'act', migrateTo: '3_0' }, clock)).toMatchObject({ ok: false, error: 'invalid_migration' });
    expect(applyNativeDiff(state, { tickKind: 'consolidate', migrateTo: '1_0' }, clock)).toMatchObject({ ok: false });
    const moved = applyNativeDiff(state, { tickKind: 'act', migrateTo: '1_0' }, clock);
    expect(moved).toMatchObject({ ok: true, next: { chunk: '1_0', pos: { x: state.pos.x + NATIVE_CHUNK_SIZE } } });
    expect(moved.ok && moved.next.stateHash).not.toBe(state.stateHash);
  });

  test('两边同时唤生造成超员：接单节点把最年轻的那位带到隔壁，旧文档里除名', async () => {
    const town = createTown();
    const founders = [0, 1, 2, 3].map(() => town.spawn());
    for (const p of founders) {
      clock += 1000;
      expect(p.natives.found(draft)).toBeNull(); // 各自看不见别人
    }
    const host = town.spawn(['0_0', '1_0'], {
      config: () => ({ ...DEFAULT_RENTAL, enabled: true, maxTicksPerHour: 100 }),
      model: () => ({ label: 'm', tier: 2 }),
      generate: async () => '{"episode":"看了看街口","importance":3}',
    });
    for (const p of founders) Y.applyUpdate(host.doc.get('0_0')!, Y.encodeStateAsUpdate(p.doc.get('0_0')!));
    host.natives.sync();
    const youngest = host.natives.all().at(-1)!;
    expect(host.natives.all().filter((n) => n.chunk === '0_0')).toHaveLength(4);
    for (let i = 0; i < 20 && host.natives.all().some((n) => n.nativeId === youngest.nativeId && n.chunk === '0_0'); i += 1) {
      clock += 16_000;
      await host.natives.step();
    }
    host.natives.sync();
    expect(host.natives.all().find((n) => n.nativeId === youngest.nativeId)!.chunk).toBe('1_0');
    expect(host.natives.all().filter((n) => n.chunk === '0_0')).toHaveLength(3);
    expect(host.doc.get('0_0')!.getMap('nativeAgents').has(youngest.nativeId)).toBe(false);
    expect(host.doc.get('1_0')!.getMap('nativeAgents').has(youngest.nativeId)).toBe(true);
  });
});
