import * as Y from 'yjs';
import { readRoomStorage, writeRoomStorage } from '../state/roomStorage';
import type { AuthedLink, Transport } from '../net/transport';
import { fromBase64, toBase64 } from '../state/base64';
import { digestDoc, isAheadOf, readCold, writeCold } from '../state/coldStore';
import type { YjsWorld } from '../state/yjsWorld';
import type { ChunkDigest, ChunkKey, LinkPayload, PeerId } from '../types/protocol';

/**
 * 见闻背包：离开无人荒野时记下轻量索引，回到有人的地方就广播。
 * 自愿做种的节点按需拉取快照；之后有人走进那片荒野，可从任一持有者处取回。
 */
const STORE_KEY = 'backpack';
const MAX_CARRIED = 20;
const MAX_SEEDED = 40;
const MAX_HEARD = 200;
const EMPTY_UPDATE_BYTES = 2;
const PULL_TTL_MS = 30_000;
const MAX_ACTIVE_PULLS = 8;

/** isMine：里面有我的作品，腾位置时最后才丢弃 */
type Carried = ChunkDigest & { isMine: boolean };

type ColdPayload = Extract<LinkPayload, { type: 'crdt_state_vector' | 'crdt_update' }>;

export interface BackpackDeps {
  world: () => YjsWorld;
  transport: () => Transport;
  peerId: PeerId;
  isSeeding: () => boolean;
  /** 对方的快照确实补全了我的副本 */
  onSeeded: (provider: PeerId, chunk: ChunkKey) => void;
  /** 我把快照交给了对方 */
  onServed: (receiver: PeerId) => void;
  /** 旅人带来了濒危遗迹的消息 */
  onRuins: (link: AuthedLink, digest: ChunkDigest) => void;
  /** Room namespace for carried digests and cold chunk reads/writes. */
  roomId?: string;
}

export const createBackpack = (deps: BackpackDeps) => {
  const { world, transport, isSeeding } = deps;
  const roomId = deps.roomId;
  const carried = new Map<ChunkKey, Carried>(); // 我持有完整副本的荒野
  const heard = new Map<ChunkKey, Map<PeerId, ChunkDigest>>(); // 别人声称持有的
  const pulls = new Map<string, number>();

  const persist = () => {
    writeRoomStorage(STORE_KEY, roomId, [...carried.values()]).catch((err: unknown) => console.warn('[backpack] 保存失败', err));
  };
  const evict = () => {
    const [first] = carried.keys();
    const victim = [...carried.values()].find((d) => !d.isMine)?.chunk ?? first;
    if (victim) carried.delete(victim);
  };
  const carry = (digest: ChunkDigest, isMine: boolean) => {
    carried.delete(digest.chunk);
    carried.set(digest.chunk, { ...digest, isMine });
    const limit = isSeeding() ? MAX_SEEDED : MAX_CARRIED;
    while (carried.size > limit) evict();
    persist();
  };
  const announce = ({ chunk, propCount, stateHash, updatedAt, ruinCount = 0 }: ChunkDigest, filter?: (l: AuthedLink) => boolean) =>
    transport().broadcast({ type: 'chunk_digest_gossip', chunk, propCount, stateHash, updatedAt, ruinCount }, filter);
  const share = (links: AuthedLink[]) => {
    const ids = new Set(links.map((l) => l.tid));
    if (!links.length) return;
    [...carried.values()].slice(-MAX_CARRIED).forEach((d) => announce(d, (l) => ids.has(l.tid)));
  };

  const pullCold = async (chunk: ChunkKey, link: AuthedLink) => {
    const vector = await readCold(chunk, (doc) => toBase64(Y.encodeStateVector(doc)), roomId);
    transport().send(link, { type: 'crdt_state_vector', chunk, vector });
  };
  const pull = (chunk: ChunkKey, link: AuthedLink, digest: ChunkDigest) => {
    const mine = world().digestOf(chunk);
    if (mine) {
      if (mine.stateHash !== digest.stateHash) world().ask(chunk, link);
      return;
    }
    if (!isSeeding() || carried.get(chunk)?.stateHash === digest.stateHash || digest.propCount === 0) return;
    const now = Date.now();
    for (const [key, at] of pulls) if (now - at > PULL_TTL_MS) pulls.delete(key);
    if (pulls.size >= MAX_ACTIVE_PULLS || pulls.has(`${chunk}|${link.peerId}`)) return;
    pulls.set(`${chunk}|${link.peerId}`, now);
    pullCold(chunk, link).catch((err: unknown) => console.warn('[backpack] 拉取快照失败', err));
  };

  const answerCold = async (payload: Extract<ColdPayload, { type: 'crdt_state_vector' }>, link: AuthedLink) => {
    if (!carried.has(payload.chunk)) return;
    const update = await readCold(payload.chunk, (doc) => Y.encodeStateAsUpdate(doc, fromBase64(payload.vector)), roomId);
    if (update.length <= EMPTY_UPDATE_BYTES) return;
    deps.onServed(link.peerId);
    transport().send(link, { type: 'crdt_update', chunk: payload.chunk, update: toBase64(update) });
  };
  const absorbCold = async (payload: Extract<ColdPayload, { type: 'crdt_update' }>, link: AuthedLink) => {
    const key = `${payload.chunk}|${link.peerId}`;
    const askedAt = pulls.get(key);
    pulls.delete(key);
    if (!askedAt || Date.now() - askedAt > PULL_TTL_MS) return; // 只接受自己索取过的数据
    const before = carried.get(payload.chunk)?.stateHash;
    await writeCold(payload.chunk, (doc) => Y.applyUpdate(doc, fromBase64(payload.update)), roomId);
    const digest = await readCold(payload.chunk, (doc) => digestDoc(payload.chunk, doc), roomId);
    if (digest.propCount === 0 || digest.stateHash === before) return;
    carry(digest, carried.get(payload.chunk)?.isMine ?? false);
    announce(digest); // 告诉邻居：旅人离开后也能从我这里取回
    deps.onSeeded(link.peerId, payload.chunk);
  };

  return {
    load: async () => {
      const stored = await readRoomStorage<Carried[]>(STORE_KEY, roomId);
      if (Array.isArray(stored)) stored.forEach((d) => carried.set(d.chunk, d));
    },
    /** 离开前调用：窗口内有我作品的荒野都记入背包 */
    pack: (isAlone: boolean) => {
      for (const chunk of world().openChunks()) {
        const isMine = world().hasWorkOf(chunk, deps.peerId);
        const digest = chunk === '0_0' ? null : world().digestOf(chunk);
        const known = carried.get(chunk);
        const isWorthy = isMine || !!digest?.ruinCount; // 自己的作品，或快被遗忘的遗迹
        if (!digest || digest.propCount === 0 || (!known && !(isAlone && isWorthy))) continue;
        if (digest.stateHash !== known?.stateHash || digest.ruinCount !== known.ruinCount) carry(digest, isMine);
      }
    },
    share,
    hear: ({ chunk, propCount, stateHash, updatedAt, ruinCount }: ChunkDigest, link: AuthedLink) => {
      const digest = { chunk, propCount, stateHash, updatedAt, ruinCount };
      const holders = heard.get(chunk) ?? new Map<PeerId, ChunkDigest>();
      if (!heard.has(chunk) && heard.size >= MAX_HEARD) return;
      holders.set(link.peerId, digest);
      heard.set(chunk, holders);
      if (ruinCount) deps.onRuins(link, digest);
      pull(chunk, link, digest);
    },
    /** 走进新的区块时，向仍连着的持有者索取 */
    enter: (chunks: readonly ChunkKey[]) => {
      for (const chunk of chunks) {
        for (const [holder, digest] of heard.get(chunk) ?? []) {
          const link = transport().linkOf(holder);
          if (link) pull(chunk, link, digest);
        }
      }
    },
    forgetPeer: (id: PeerId) => heard.forEach((holders) => holders.delete(id)),
    onCold: (payload: ColdPayload, link: AuthedLink) => {
      const work = payload.type === 'crdt_update' ? absorbCold(payload, link) : answerCold(payload, link);
      work.catch((err: unknown) => console.warn('[backpack] 丢弃无法处理的快照', err));
    },
    /** 供自己的另一台设备比对：每片荒野的状态向量 */
    vectors: async (): Promise<Record<string, string>> => {
      const vectors: Record<string, string> = {};
      for (const chunk of carried.keys()) vectors[chunk] = await readCold(chunk, (doc) => toBase64(Y.encodeStateVector(doc)), roomId);
      return vectors;
    },
    /** 对方缺少的荒野内容 */
    updatesFor: async (vectors: Readonly<Record<string, string>>): Promise<{ chunk: ChunkKey; update: Uint8Array }[]> => {
      const updates: { chunk: ChunkKey; update: Uint8Array }[] = [];
      for (const chunk of [...carried.keys()]) {
        const vector = vectors[chunk] ? fromBase64(vectors[chunk]) : new Uint8Array([0]);
        // 差异里总会带上删除记录，只看长度会让两台设备没完没了地互发
        const update = await readCold(chunk, (doc) =>
          isAheadOf(Y.decodeStateVector(Y.encodeStateVector(doc)), Y.decodeStateVector(vector)) ? Y.encodeStateAsUpdate(doc, vector) : null,
          roomId,
        );
        if (update) updates.push({ chunk, update });
      }
      return updates;
    },
    /** 收下自己另一台设备带来的快照，之后同样由本机带回城里 */
    adopt: async (chunk: ChunkKey, update: Uint8Array): Promise<void> => {
      if (chunk === '0_0') return; // 广场由在场的人直接同步
      await world().absorb(chunk, update);
      const digest = world().digestOf(chunk) ?? (await readCold(chunk, (doc) => digestDoc(chunk, doc), roomId));
      if (digest.propCount === 0 || digest.stateHash === carried.get(chunk)?.stateHash) return;
      carry(digest, true);
      announce(digest);
    },
    /** 背包里濒危遗迹的总数 */
    ruinCount: () => [...carried.values()].reduce((sum, d) => sum + (d.ruinCount ?? 0), 0),
    carriedChunks: () => [...carried.keys()],
  };
};

export type Backpack = ReturnType<typeof createBackpack>;
