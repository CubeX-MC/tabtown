import { MAX_NAME_LENGTH } from '../types/world';
import type { PeerId } from '../types/protocol';
import { kvGet, kvSet } from './idb';
import { generateSecretKeyHex, publicKeyFromSecret } from './signing';
import { lang, t } from '../i18n';

const IDENTITY_KEY = 'identity';
const SNAPSHOT_FORMAT = 'symbiotic-town-identity';
const IDENTITY_LOCK = 'symbiotic-town-identity';
const MAX_PERSONA_LENGTH = 200;
const LOCK_ATTEMPTS = 10;
const LOCK_RETRY_MS = 200; // 刷新时旧文档释放锁可能慢，给足约 2 秒，避免单标签误报临时身份

export interface Identity {
  peerId: PeerId;
  secretKeyHex: string;
  displayName: string;
  avatarSeed: number;
  /** AFK 托管时给分身使用的人设 */
  persona: string;
  /** true 表示同一浏览器的第二个标签页使用的临时访客身份 */
  ephemeral?: boolean;
}

const NAME_HEADS = [t('晴'), t('小满'), t('阿禾'), t('青柚'), t('木木'), t('南风'), t('栗子'), t('云朵'), t('团子'), t('小舟'), t('石榴'), t('白露')];
const NAME_TAILS = [t('邮差'), t('面包师'), t('园丁'), t('钟表匠'), t('画师'), t('旅人'), t('木匠'), t('渔夫'), t('乐手'), t('裁缝')];

const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!;

export const sanitizeName = (raw: string): string =>
  raw.replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, MAX_NAME_LENGTH) || t('无名旅人');

export const createIdentity = (): Identity => {
  const secretKeyHex = generateSecretKeyHex();
  return {
    peerId: publicKeyFromSecret(secretKeyHex),
    secretKeyHex,
    displayName: `${pick(NAME_HEADS)}${lang === 'zh' ? '' : ' '}${pick(NAME_TAILS)}`,
    avatarSeed: Math.floor(Math.random() * 1_000_000),
    persona: t('友善、好奇，喜欢听别人聊最近在做的事'),
  };
};

const GUEST_KEY = 'tabtown-guest-identity';
/** Mint or reload an isolated per-tab guest identity in `sessionStorage` (`?guest=1`). */
export const loadOrCreateGuestIdentity = (): Identity => {
  try {
    const raw = sessionStorage.getItem(GUEST_KEY);
    if (raw) return { ...parseIdentity(JSON.parse(raw)), ephemeral: true };
  } catch { /* ignore */ }
  const guest: Identity = { ...createIdentity(), ephemeral: true };
  try {
    sessionStorage.setItem(GUEST_KEY, JSON.stringify(guest));
  } catch { /* ignore */ }
  return guest;
};

/** 解析并校验外部输入（导入文件 / 历史存储），公钥总是由私钥重新推导。 */
export const parseIdentity = (raw: unknown): Identity => {
  const data = raw as Partial<Identity> | null;
  if (!data || typeof data !== 'object' || !/^[0-9a-f]{64}$/.test(String(data.secretKeyHex))) {
    throw new Error(t('身份文件无效：缺少正确的私钥'));
  }
  const secretKeyHex = String(data.secretKeyHex);
  return {
    peerId: publicKeyFromSecret(secretKeyHex),
    secretKeyHex,
    displayName: sanitizeName(String(data.displayName ?? '')),
    avatarSeed: Number.isSafeInteger(data.avatarSeed) ? Math.abs(data.avatarSeed!) : 0,
    persona: String(data.persona ?? '').slice(0, MAX_PERSONA_LENGTH),
  };
};

export const serializeIdentity = ({ secretKeyHex, displayName, avatarSeed, persona }: Identity): string =>
  JSON.stringify({ format: SNAPSHOT_FORMAT, version: 1, secretKeyHex, displayName, avatarSeed, persona }, null, 2);

export const deserializeIdentity = (json: string): Identity => {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    throw new Error(t('身份文件不是有效的 JSON'));
  }
  if ((data as { format?: string } | null)?.format !== SNAPSHOT_FORMAT) throw new Error(t('这不是 TabTown 的身份文件'));
  return parseIdentity(data);
};

export const saveIdentity = async (identity: Identity): Promise<void> => {
  if (identity.ephemeral) return;
  await kvSet(IDENTITY_KEY, identity);
};

/** 首个标签页独占身份；拿不到锁说明同身份已在线，改用临时访客身份避免互相顶替。 */
const tryIdentityLock = (): Promise<boolean> =>
  new Promise<boolean>((resolve) => {
    navigator.locks
      .request(IDENTITY_LOCK, { ifAvailable: true }, (lock) => {
        resolve(lock !== null);
        return lock ? new Promise<never>(() => {}) : undefined; // 持有到页面关闭
      })
      .catch(() => resolve(true));
  });

/** 刷新页面时旧文档的锁可能稍晚释放，因此短暂重试。 */
const acquireIdentityLock = async (): Promise<boolean> => {
  if (typeof navigator === 'undefined' || !navigator.locks) return true;
  for (let attempt = 0; attempt < LOCK_ATTEMPTS; attempt += 1) {
    if (await tryIdentityLock()) return true;
    await new Promise((r) => setTimeout(r, LOCK_RETRY_MS));
  }
  return false;
};

let identityPromise: Promise<Identity> | null = null;
/** 仅供测试重置同标签页缓存 */
export const resetIdentityCacheForTests = () => { identityPromise = null; };
/** 同一标签页重复调用（StrictMode/HMR/重挂载）共用同一次加载，避免自己锁自己误报临时身份 */
export const loadOrCreateIdentity = (): Promise<Identity> => {
  identityPromise ??= loadIdentityOnce().catch((err: unknown) => {
    identityPromise = null; // 失败不缓存，下次还能重试
    throw err;
  });
  return identityPromise;
};

const loadIdentityOnce = async (): Promise<Identity> => {
  if (!(await acquireIdentityLock())) return { ...createIdentity(), ephemeral: true };
  return loadOrCreateMasterIdentity();
};

/**
 * Always load (or create) the persistent master identity from IndexedDB without
 * falling back to a random ephemeral key. Used with `acquireTabLease()` so a second
 * tab immediately detects the same `masterId` and prompts Take Over / Observer / Guest.
 */
export const loadOrCreateMasterIdentity = async (): Promise<Identity> => {
  const stored = await kvGet<unknown>(IDENTITY_KEY);
  if (stored) {
    try {
      return parseIdentity(stored);
    } catch (err) {
      console.warn('本地身份已损坏，将重新生成', err);
    }
  }
  const identity = createIdentity();
  await saveIdentity(identity);
  return identity;
};
