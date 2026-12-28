/** 唤生原住民的两条路：自己附赠推理券，或三人站进点亮的摇篮法阵共同签名。 */
import { roomyChunk, shiftPos, signCosign, isCosignAuthentic } from '../../packages/core/src/native/crowding';
import { cleanText, isGenesisCore, nativeIdOf } from '../../packages/core/src/native/harness';
import { issueSponsorClaim } from '../../packages/core/src/native/market';
import type { NativeRecord, NativeRegistry } from '../../packages/core/src/native/registry';
import type { NativeCosign, NativeGenesisCore, NativeGenesisPayload } from '../../packages/core/src/protocol/v2_2';
import type { EnvelopeSigner } from '../crypto/signing';
import type { AuthedLink, Transport } from '../net/transport';
import type { ChunkKey, LinkPayload, PeerId, Vec3 } from '../types/protocol';
import { t } from '../i18n';

export const MAX_ENDOWMENT = 100;
/** 连发起人在内 */
export const CRADLE_FOUNDERS = 3;
const INVITE_MS = 60_000;

export interface NativeDraft {
  name: string;
  temperament: string;
  values: string;
  goal: string;
  ticks: number;
}

/** 别人请我一起唤生；要我亲手点同意才签名 */
export interface CradleInvite {
  from: PeerId;
  cradleId: string;
  genesisCore: NativeGenesisCore;
  initialGoal: string;
  chunk: ChunkKey;
  expiresAt: number;
}

export interface BirthDeps {
  signer: EnvelopeSigner;
  registry: NativeRegistry;
  transport: () => Transport;
  persist: (record: NativeRecord) => void;
  chunk: () => ChunkKey;
  isLoaded: (chunk: ChunkKey) => boolean;
  displayName: () => string;
  position: () => Vec3;
  /** 微光中的节点不能单人唤生原住民 */
  isVital: () => boolean;
  /** 我正站着的已点亮摇篮，以及圈里的其他人 */
  cradle?: () => { id: string; others: PeerId[] } | null;
  onInvite?: (invite: CradleInvite | null) => void;
  onBorn?: (name: string) => void;
  now: () => number;
}

/** 出生在唤生者身旁两米处，不和他叠在一起 */
const besideFounder = (p: Vec3): Vec3 => ({ ...p, x: p.x + 2 });

export const createNativeBirth = (deps: BirthDeps) => {
  const { signer, registry, now } = deps;
  let invite: CradleInvite | null = null;
  let pending: (Omit<CradleInvite, 'from' | 'cradleId'> & { cosigns: NativeCosign[] }) | null = null;

  const setInvite = (next: CradleInvite | null) => {
    invite = next;
    deps.onInvite?.(next);
  };

  const describe = (draft: NativeDraft, founderPeerIds: PeerId[]): NativeGenesisCore | null => {
    const name = cleanText(draft.name, 24);
    const temperament = cleanText(draft.temperament, 160);
    const coreValues = draft.values.split(/[\n；;]/).map((v) => cleanText(v, 80)).filter(Boolean).slice(0, 4);
    return name && temperament ? { name, temperament, coreValues, createdAt: now(), founderPeerIds } : null;
  };
  /** 脚下街区住满了就生在最近的空位 */
  const placeFor = (): { chunk: ChunkKey; pos: Vec3 } | string => {
    const here = deps.chunk();
    if (!deps.isLoaded(here)) return t('街区还没载入完，稍等再试');
    const chunk = roomyChunk(registry, here, deps.isLoaded);
    if (!chunk) return t('这一带的街区都住满了原住民');
    return { chunk, pos: shiftPos(besideFounder(deps.position()), here, chunk) };
  };

  const submit = (payload: Omit<NativeGenesisPayload, 'type'>): string | null => {
    const born = registry.found(signer.sign<NativeGenesisPayload>({ type: 'native_genesis', ...payload }));
    if (!born.ok) {
      if (born.error === 'chunk_full') return t('这一带的街区都住满了原住民');
      if (born.error === 'founder_already_has_native_here') return t('你在这个街区已经唤生过一位');
      return t('唤生失败');
    }
    deps.persist(born.record);
    return null;
  };

  const sendTo = (peers: readonly PeerId[], payload: LinkPayload) => {
    for (const link of deps.transport().links()) if (peers.includes(link.peerId)) deps.transport().send(link, payload);
  };

  return {
    /** 单人唤生：必须附上至少一张自己签的推理券 */
    found: (draft: NativeDraft): string | null => {
      if (!deps.isVital()) return t('你还在微光状态，先和邻居互动一阵再唤生');
      if (!Number.isInteger(draft.ticks) || draft.ticks < 1 || draft.ticks > MAX_ENDOWMENT) return t('初始算力要在 1 到 {0} 次之间', MAX_ENDOWMENT);
      const genesisCore = describe(draft, [signer.peerId]);
      if (!genesisCore) return t('请写下名字和气质');
      const place = placeFor();
      if (typeof place === 'string') return place;
      const nativeId = nativeIdOf(genesisCore);
      const endowmentClaim = issueSponsorClaim(signer, nativeId, draft.ticks, deps.displayName(), `endow-${nativeId}`, genesisCore.createdAt);
      return submit({ genesisCore, initialGoal: draft.goal, ...place, endowmentClaim });
    },
    /** 三人共鸣：向圈里另外两位发邀请，签齐后自动出生 */
    gather: (draft: NativeDraft): string | null => {
      const cradle = deps.cradle?.();
      if (!cradle) return t('要先站进一座已点亮的原住民摇篮');
      const others = cradle.others.slice(0, CRADLE_FOUNDERS - 1);
      if (others.length < CRADLE_FOUNDERS - 1) return t('圈里要有另外两位在线的邻居');
      const genesisCore = describe(draft, [signer.peerId, ...others]);
      if (!genesisCore) return t('请写下名字和气质');
      if (!isGenesisCore(genesisCore)) return t('唤生失败');
      const place = placeFor();
      if (typeof place === 'string') return place;
      const request = { genesisCore, initialGoal: cleanText(draft.goal, 120), chunk: place.chunk };
      pending = { ...request, expiresAt: now() + INVITE_MS, cosigns: [] };
      sendTo(others, { type: 'native_cosign_request', ...request, cradleId: cradle.id });
      return null;
    },
    onRequest: (payload: Extract<LinkPayload, { type: 'native_cosign_request' }>, link: AuthedLink) => {
      const { genesisCore, initialGoal, chunk, cradleId } = payload;
      const founders = genesisCore.founderPeerIds;
      // 只有我自己也站在同一座摇篮里时才理会，免得被远处的人刷邀请
      if (founders[0] !== link.peerId || !founders.includes(signer.peerId) || deps.cradle?.()?.id !== cradleId) return;
      setInvite({ from: link.peerId, cradleId, genesisCore, initialGoal, chunk, expiresAt: now() + INVITE_MS });
    },
    onCosign: (nativeId: string, signature: string, link: AuthedLink) => {
      if (!pending || now() > pending.expiresAt || nativeId !== nativeIdOf(pending.genesisCore)) return;
      const { genesisCore, initialGoal, chunk } = pending;
      const cosign = { peerId: link.peerId, signature };
      if (!genesisCore.founderPeerIds.includes(link.peerId) || !isCosignAuthentic(cosign, genesisCore, initialGoal, chunk)) return;
      const cosigns = [...pending.cosigns.filter((c) => c.peerId !== link.peerId), cosign];
      pending = { ...pending, cosigns };
      if (cosigns.length < genesisCore.founderPeerIds.length - 1) return;
      pending = null;
      const failure = submit({ genesisCore, initialGoal, chunk, pos: shiftPos(besideFounder(deps.position()), deps.chunk(), chunk), cosigns });
      if (!failure) deps.onBorn?.(genesisCore.name);
    },
    accept: (): string | null => {
      const current = invite;
      setInvite(null);
      if (!current || now() > current.expiresAt || deps.cradle?.()?.id !== current.cradleId) return t('邀请已经过期');
      const { genesisCore, initialGoal, chunk, from } = current;
      const { signature } = signCosign(signer, genesisCore, initialGoal, chunk);
      sendTo([from], { type: 'native_cosign', nativeId: nativeIdOf(genesisCore), signature });
      return null;
    },
    decline: () => setInvite(null),
  };
};
