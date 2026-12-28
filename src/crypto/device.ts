import { bytesToHex } from '@noble/hashes/utils.js';

const KEY = 'tabtown-device';
const BYTES = 3;

/** 每个标签页会话一个随机标识：刷新后不变，关闭即作废，因此不能用来长期追踪设备 */
export const sessionDeviceId = (): string => {
  const fresh = bytesToHex(crypto.getRandomValues(new Uint8Array(BYTES)));
  try {
    const known = sessionStorage.getItem(KEY);
    if (known && /^[0-9a-f]{6}$/.test(known)) return known;
    sessionStorage.setItem(KEY, fresh);
  } catch (err) {
    console.warn('[device] 会话存储不可用，刷新后将视为新设备', err);
  }
  return fresh;
};
