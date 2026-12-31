import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { base64ToBytes as fromBase64, bytesToBase64 as toBase64 } from '../../packages/core/src/protocol/base64';
import { parseIdentity, type Identity } from './identity';
import { t } from '../i18n';

/** 紧凑的身份密钥串：版本 1 字节、私钥 32、外观种子 4、名字、校验 4，再转 base64url。 */
const PREFIX = 'tabtown1.';
const VERSION = 1;
const HEADER_BYTES = 37;
const CHECK_BYTES = 4;
const MAX_CODE_CHARS = 300;
const HASH_KEY = '#device=';

const checksum = (bytes: Uint8Array): Uint8Array => sha256(bytes).slice(0, CHECK_BYTES);
const toUrlSafe = (b64: string) => b64.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const fromUrlSafe = (text: string) => text.replaceAll('-', '+').replaceAll('_', '/').padEnd(Math.ceil(text.length / 4) * 4, '=');

export const encodeDeviceCode = ({ secretKeyHex, avatarSeed, displayName }: Identity): string => {
  const seed = new Uint8Array(4);
  new DataView(seed.buffer).setUint32(0, avatarSeed);
  const body = concatBytes(new Uint8Array([VERSION]), hexToBytes(secretKeyHex), seed, utf8ToBytes(displayName));
  return PREFIX + toUrlSafe(toBase64(concatBytes(body, checksum(body))));
};

export const decodeDeviceCode = (raw: string): Identity => {
  const code = raw.trim();
  if (!code.startsWith(PREFIX) || code.length > MAX_CODE_CHARS) throw new Error(t('这不是 TabTown 的身份密钥串'));
  let bytes: Uint8Array;
  try {
    bytes = fromBase64(fromUrlSafe(code.slice(PREFIX.length)));
  } catch {
    throw new Error(t('身份密钥串不完整，请重新复制'));
  }
  const body = bytes.slice(0, -CHECK_BYTES);
  const isIntact = body.length >= HEADER_BYTES && body[0] === VERSION && bytesToHex(checksum(body)) === bytesToHex(bytes.slice(-CHECK_BYTES));
  if (!isIntact) throw new Error(t('身份密钥串不完整，请重新复制'));
  return parseIdentity({
    secretKeyHex: bytesToHex(body.slice(1, 33)),
    avatarSeed: new DataView(body.buffer, body.byteOffset + 33, 4).getUint32(0),
    displayName: new TextDecoder().decode(body.slice(HEADER_BYTES)),
    persona: '',
  });
};

/** 片段（# 之后）不会随请求发给服务器 */
export const deviceLink = (identity: Identity, page: string): string => `${page.split('#')[0]}${HASH_KEY}${encodeDeviceCode(identity)}`;

/** 取出地址里的密钥串并立刻从地址栏抹去，避免被截图、收藏或误转发 */
export const takeDeviceCode = (): string | null => {
  const { hash, pathname, search } = window.location;
  if (!hash.startsWith(HASH_KEY)) return null;
  window.history.replaceState(null, '', pathname + search);
  return decodeURIComponent(hash.slice(HASH_KEY.length));
};
