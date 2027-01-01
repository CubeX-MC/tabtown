import {
  escapeUntrustedWorldText, isCosignAuthentic, isGenesisCore, nativeIdOf, roomyChunk, shiftPos, signCosign,
  type ChunkKey, type EnvelopeSigner, type NativeCosign, type NativeGenesisCore, type NativeGenesisPayload, type NativeId,
  type NativeRecord, type NativeRegistry, type PeerId, type TransportAdapter, type Vec3,
} from 'tabtown-core';

/** Resonance birth for headless citizens: the MCP caller decides whether to start or co-sign one. */

export interface CradleDeps {
  signer: EnvelopeSigner;
  registry: NativeRegistry;
  transport: TransportAdapter;
  persist: (record: NativeRecord) => void | boolean;
  /** Optional hook after persist, used to flush the born native's chunk promptly. */
  onBorn?: (record: NativeRecord) => void;
  now: () => number;
  chunk: () => ChunkKey;
  pos: () => Vec3;
  /** a lit native_cradle this citizen knows about, or null */
  cradleAt: (propId: string) => Vec3 | null;
  /** true when running on the unified WebRTC mesh where native_genesis syncs via Yjs CRDT */
  isWebRtc?: boolean;
  /** other citizens and where they last reported standing */
  others: () => Iterable<[PeerId, Vec3]>;
}

interface Birth {
  genesisCore: NativeGenesisCore;
  initialGoal: string;
  chunk: ChunkKey;
  cradleId: string;
  expiresAt: number;
}

export type CradleResult = { ok: true; nativeId: NativeId } | { ok: false; error: string };

const RING_M = 4;
const BIRTH_MS = 60_000;
const MAX_INVITES = 8;
const FOUNDERS = 3;

export const createNativeCradle = (deps: CradleDeps) => {
  const { signer, registry, now } = deps;
  const invites = new Map<NativeId, Birth & { from: PeerId }>();
  let pending: (Birth & { cosigns: NativeCosign[] }) | null = null;

  const isInRing = (cradle: Vec3, at: Vec3) => Math.hypot(at.x - cradle.x, at.z - cradle.z) <= RING_M;
  /** The cradle I am standing in, if it is the named one and it is lit. */
  const standingIn = (propId: string): Vec3 | null => {
    const cradle = deps.cradleAt(propId);
    return cradle && isInRing(cradle, deps.pos()) ? cradle : null;
  };

  const finish = (birth: Birth, cosigns: NativeCosign[]) => {
    const { genesisCore, initialGoal, chunk } = birth;
    const env = signer.sign<NativeGenesisPayload>({
      type: 'native_genesis', genesisCore, initialGoal, chunk, pos: shiftPos(deps.pos(), deps.chunk(), chunk), cosigns,
    });
    const born = registry.found(env);
    if (!born.ok) return;
    deps.persist(born.record);
    deps.onBorn?.(born.record);
    if (!deps.isWebRtc) deps.transport.broadcast(env);
  };

  return {
    gather: (args: Record<string, unknown>): CradleResult => {
      const cradleId = String(args.cradlePropId ?? '');
      const cradle = standingIn(cradleId);
      if (!cradle) return { ok: false, error: 'not_in_lit_cradle' };
      const others = [...deps.others()].filter(([id, at]) => id !== signer.peerId && isInRing(cradle, at)).map(([id]) => id);
      if (others.length < FOUNDERS - 1) return { ok: false, error: 'need_two_neighbours_in_circle' };
      const genesisCore: NativeGenesisCore = {
        name: escapeUntrustedWorldText(String(args.name ?? ''), 24),
        temperament: escapeUntrustedWorldText(String(args.temperament ?? ''), 160),
        coreValues: (Array.isArray(args.coreValues) ? args.coreValues : []).slice(0, 4).map((v) => escapeUntrustedWorldText(String(v), 80)).filter(Boolean),
        createdAt: now(),
        founderPeerIds: [signer.peerId, ...others.slice(0, FOUNDERS - 1)],
      };
      if (!isGenesisCore(genesisCore)) return { ok: false, error: 'invalid_genesis' };
      const chunk = roomyChunk(registry, deps.chunk());
      if (!chunk) return { ok: false, error: 'chunk_full' };
      const request = { genesisCore, initialGoal: escapeUntrustedWorldText(String(args.goal ?? ''), 120), chunk, cradleId };
      pending = { ...request, expiresAt: now() + BIRTH_MS, cosigns: [] };
      for (const peer of genesisCore.founderPeerIds.slice(1)) deps.transport.send(peer, signer.sign({ type: 'native_cosign_request', ...request }));
      return { ok: true, nativeId: nativeIdOf(genesisCore) };
    },
    onRequest: (p: Record<string, unknown>, from: PeerId) => {
      const { genesisCore, initialGoal, chunk, cradleId } = p as unknown as Birth;
      if (!isGenesisCore(genesisCore) || genesisCore.founderPeerIds[0] !== from || !genesisCore.founderPeerIds.includes(signer.peerId)) return;
      if (typeof initialGoal !== 'string' || initialGoal.length > 120 || typeof cradleId !== 'string' || !/^-?\d+_-?\d+$/.test(chunk)) return;
      invites.set(nativeIdOf(genesisCore), { genesisCore, initialGoal, chunk, cradleId, from, expiresAt: now() + BIRTH_MS });
      if (invites.size > MAX_INVITES) invites.delete(invites.keys().next().value!);
    },
    cosign: (args: Record<string, unknown>): CradleResult => {
      const nativeId = String(args.nativeId ?? '') as NativeId;
      const invite = invites.get(nativeId);
      if (!invite || now() > invite.expiresAt) return { ok: false, error: 'no_such_invite' };
      if (!standingIn(invite.cradleId)) return { ok: false, error: 'not_in_lit_cradle' };
      invites.delete(nativeId);
      const { signature } = signCosign(signer, invite.genesisCore, invite.initialGoal, invite.chunk);
      deps.transport.send(invite.from, signer.sign({ type: 'native_cosign', nativeId, signature }));
      return { ok: true, nativeId };
    },
    onCosign: (p: Record<string, unknown>, from: PeerId) => {
      if (!pending || now() > pending.expiresAt || p.nativeId !== nativeIdOf(pending.genesisCore)) return;
      const cosign = { peerId: from, signature: String(p.signature ?? '') };
      if (!pending.genesisCore.founderPeerIds.includes(from) || !isCosignAuthentic(cosign, pending.genesisCore, pending.initialGoal, pending.chunk)) return;
      const cosigns = [...pending.cosigns.filter((c) => c.peerId !== from), cosign];
      pending = { ...pending, cosigns };
      if (cosigns.length < pending.genesisCore.founderPeerIds.length - 1) return;
      finish(pending, cosigns);
      pending = null;
    },
    /** invitations waiting for this citizen's answer; the text in them was written by the inviter */
    invites: () => [...invites].filter(([, i]) => now() <= i.expiresAt).map(([nativeId, i]) => ({
      nativeId, from: i.from, cradlePropId: i.cradleId, genesisCore: i.genesisCore, initialGoal: i.initialGoal, expiresAt: i.expiresAt,
    })),
  };
};
