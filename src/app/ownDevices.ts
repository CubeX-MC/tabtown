import { kvGet, kvSet } from '../crypto/idb';
import { isStartupWriteClosed } from '../crypto/writeGate';
import { createSelfCipher, selfSyncTopic } from '../net/selfSync';
import type { AuthedLink, Transport } from '../net/transport';
import { fromBase64, toBase64 } from '../state/base64';
import { mergePreferences, sanitizePreferences, seedPreferences, withPreference, type PreferenceChange, type Preferences } from '../state/preferences';
import { patchTown, showToast } from '../state/useTownStore';
import type { ChunkKey, EpisodicPostcard, LinkPayload, PeerId } from '../types/protocol';
import { isChunkKey } from '../types/world';
import type { Backpack } from './backpack';
import { isPostcard, loadAlbum, mergeIntoAlbum, missingCards } from './postcards';
import { t } from '../i18n';

/** 同一身份的几台设备互相补齐：明信片、拉黑与信任名单、还没带回城的荒野快照。 */
const PREFS_KEY = 'own-preferences';
const ENABLED_KEY = 'is-self-sync';
const OFFER_MS = 60_000;
const OFFER_DEBOUNCE_MS = 600;
const MAX_OFFER_CHUNKS = 40;
/** 加密与 base64 会再膨胀约三分之一，须低于接收端的单条上限 */
const MAX_UPDATE_BYTES = 1_200_000;

export interface StoredDevices {
  isEnabled: boolean;
  preferences: Preferences;
}
export const loadOwnDevices = async (): Promise<StoredDevices> => {
  const [isEnabled, raw] = await Promise.all([kvGet<boolean>(ENABLED_KEY), kvGet<unknown>(PREFS_KEY)]);
  return { isEnabled: isEnabled === true, preferences: sanitizePreferences(raw, Date.now()) };
};
/** 在新设备上导入身份后，进入小镇前就开启同步 */
export const enableSelfSync = (): Promise<unknown> =>
  isStartupWriteClosed('devices') ? Promise.resolve() : kvSet(ENABLED_KEY, true);

type Message =
  | { kind: 'offer'; cards: { id: string; createdAt: number }[]; preferences: Preferences; vectors: Record<string, string> }
  | { kind: 'card'; card: EpisodicPostcard }
  | { kind: 'chunk'; chunk: ChunkKey; update: string };

export interface OwnDevicesDeps {
  peerId: PeerId;
  secretKeyHex: string;
  transport: () => Transport;
  backpack: Pick<Backpack, 'vectors' | 'updatesFor' | 'adopt'>;
  /** 升级前就存在的名单 */
  existing: readonly PreferenceChange[];
  /** 另一台设备上的决定在本机生效 */
  apply: (change: PreferenceChange) => void;
}

export const createOwnDevices = (stored: StoredDevices, deps: OwnDevicesDeps) => {
  const { peerId, transport, backpack } = deps;
  const cipher = createSelfCipher(deps.secretKeyHex);
  let { isEnabled } = stored;
  let preferences = seedPreferences(stored.preferences, deps.existing);
  let offerTimer: ReturnType<typeof setTimeout> | undefined;
  let work: Promise<void> = Promise.resolve();
  const greeted = new Set<string>();

  const siblings = () => transport().links().filter((l) => l.peerId === peerId);
  const savePreferences = () => {
    if (isStartupWriteClosed('devices')) return;
    kvSet(PREFS_KEY, preferences).catch((err: unknown) => console.warn('[devices] 名单保存失败', err));
  };
  /** 逐条处理：并发读写相册会互相覆盖 */
  const enqueue = (job: () => Promise<void>) => {
    work = work.then(job).catch((err: unknown) => console.warn('[devices] 同步失败', err));
  };
  const send = async (links: readonly AuthedLink[], message: Message) => {
    const sealed = await cipher.seal(message);
    links.forEach((l) => transport().send(l, { type: 'self_sync', ...sealed }));
  };
  const offer = (links: readonly AuthedLink[]) => {
    if (!isEnabled || !links.length) return;
    enqueue(async () => {
      const cards = (await loadAlbum()).map(({ id, createdAt }) => ({ id, createdAt }));
      await send(links, { kind: 'offer', cards, preferences, vectors: await backpack.vectors() });
    });
  };
  const offerSoon = () => {
    clearTimeout(offerTimer);
    offerTimer = setTimeout(() => offer(siblings()), OFFER_DEBOUNCE_MS);
  };

  const onOffer = async (message: Extract<Message, { kind: 'offer' }>, link: AuthedLink) => {
    const { merged, changes } = mergePreferences(preferences, sanitizePreferences(message.preferences, Date.now()));
    preferences = merged;
    savePreferences();
    changes.forEach(deps.apply);
    for (const card of missingCards(await loadAlbum(), Array.isArray(message.cards) ? message.cards : [])) await send([link], { kind: 'card', card });
    const vectors = Object.fromEntries(
      Object.entries(message.vectors ?? {}).filter(([key, v]) => isChunkKey(key) && typeof v === 'string').slice(0, MAX_OFFER_CHUNKS),
    );
    for (const { chunk, update } of await backpack.updatesFor(vectors)) {
      if (update.length <= MAX_UPDATE_BYTES) await send([link], { kind: 'chunk', chunk, update: toBase64(update) });
    }
  };
  const onMessage = async (raw: unknown, link: AuthedLink) => {
    const message = raw as Message | null;
    if (message?.kind === 'offer') return onOffer(message, link);
    if (message?.kind === 'card' && isPostcard(message.card)) {
      if (await mergeIntoAlbum(message.card)) showToast(t('收到了另一台设备上的明信片'));
    } else if (message?.kind === 'chunk' && isChunkKey(message.chunk) && typeof message.update === 'string') {
      await backpack.adopt(message.chunk, fromBase64(message.update));
    }
  };

  const applyEnabled = () => {
    patchTown({ isSelfSync: isEnabled });
    transport().setPrivateTopic(isEnabled ? () => selfSyncTopic(deps.secretKeyHex, Date.now()) : null);
  };
  const timer = setInterval(() => offer(siblings()), OFFER_MS);

  return {
    start: applyEnabled,
    count: () => siblings().length,
    onLinkUp: (link: AuthedLink) => {
      if (link.peerId !== peerId) return;
      offer([link]);
      if (greeted.has(link.device)) return;
      greeted.add(link.device);
      showToast(t('你的另一台设备也在小镇里'));
    },
    /** 只有自己的设备发来、且能用自己的密钥解开的才处理 */
    receive: (payload: Extract<LinkPayload, { type: 'self_sync' }>, link: AuthedLink) => {
      if (!isEnabled || link.peerId !== peerId) return;
      enqueue(async () => onMessage(await cipher.open(payload), link));
    },
    record: (change: PreferenceChange) => {
      preferences = withPreference(preferences, change, Date.now());
      savePreferences();
      offerSoon();
    },
    offerSoon,
    setEnabled: (next: boolean) => {
      isEnabled = next;
      if (!isStartupWriteClosed('devices')) {
        kvSet(ENABLED_KEY, next).catch((err: unknown) => console.warn('[devices] 设置保存失败', err));
      }
      applyEnabled();
      offerSoon();
    },
    close: () => {
      clearInterval(timer);
      clearTimeout(offerTimer);
    },
  };
};
