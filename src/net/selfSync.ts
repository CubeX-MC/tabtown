import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { base64ToBytes as fromBase64, bytesToBase64 as toBase64 } from '../../packages/core/src/protocol/base64';

/**
 * 同一身份的设备之间的私有频道。
 * 频道名与密钥都由私钥单向派生：别人既找不到频道，也读不懂内容。
 * 两台设备仍共用小镇的那一条 WebRTC 连接，不为同步另开房间。
 */
const IV_BYTES = 12;
const DAY_MS = 24 * 3_600_000;
const derive = (secretKeyHex: string, purpose: string): Uint8Array<ArrayBuffer> =>
  new Uint8Array(hkdf(sha256, hexToBytes(secretKeyHex), undefined, utf8ToBytes(`tabtown-self-sync|${purpose}`), 32));

/** 每天更换频道名，公共中介无法据此长期辨认同一个人 */
export const selfSyncTopic = (secretKeyHex: string, now: number): string =>
  bytesToHex(derive(secretKeyHex, `room|${Math.floor(now / DAY_MS)}`));

export interface SealedMessage {
  iv: string;
  data: string;
}

export const createSelfCipher = (secretKeyHex: string) => {
  const key = crypto.subtle.importKey('raw', derive(secretKeyHex, 'aes'), 'AES-GCM', false, ['encrypt', 'decrypt']);
  return {
    seal: async (message: unknown): Promise<SealedMessage> => {
      const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
      const plain = new Uint8Array(utf8ToBytes(JSON.stringify(message)));
      const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key, plain);
      return { iv: toBase64(iv), data: toBase64(new Uint8Array(data)) };
    },
    /** 密钥不符或内容被改动时抛出 */
    open: async ({ iv, data }: SealedMessage): Promise<unknown> => {
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(fromBase64(iv)) }, await key, new Uint8Array(fromBase64(data)));
      return JSON.parse(new TextDecoder().decode(plain)) as unknown;
    },
  };
};
