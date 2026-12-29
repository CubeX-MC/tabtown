/**
 * Strict binary payload normalization shared between browsers and Node.js.
 * Node `Buffer` is a `Uint8Array` subclass that often views a pooled ArrayBuffer with a non-zero byteOffset;
 * converting to a plain `Uint8Array` view ensures Yjs updates and framed packets behave identically everywhere.
 */

export const toUint8Array = (data: ArrayBuffer | ArrayBufferView): Uint8Array<ArrayBuffer> => {
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (data instanceof Uint8Array && data.constructor === Uint8Array) {
    return data as Uint8Array<ArrayBuffer>;
  }
  return new Uint8Array(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength);
};

export const normalizeBinaryPayload = (data: unknown): string | Uint8Array<ArrayBuffer> | null => {
  if (typeof data === 'string') return data;
  if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) return toUint8Array(data);
  return null;
};

/**
 * Copy a view to a standalone ArrayBuffer-backed Uint8Array when byteOffset !== 0 or length < buffer.byteLength.
 * Needed for native bindings (such as libdatachannel) that may inspect the backing buffer directly.
 */
export const toTightUint8Array = (data: ArrayBuffer | ArrayBufferView): Uint8Array<ArrayBuffer> => {
  const view = toUint8Array(data);
  if (view.byteOffset === 0 && view.byteLength === view.buffer.byteLength) return view;
  return view.slice();
};

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_LOOKUP = new Int16Array(128).fill(-1);
for (let i = 0; i < B64_CHARS.length; i += 1) B64_LOOKUP[B64_CHARS.charCodeAt(i)] = i;

/** Pure-TS base64 encoder with zero DOM or Node Buffer dependency. */
export const bytesToBase64 = (bytes: Uint8Array): string => {
  let out = '';
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const a = bytes[i]!;
    const b = i + 1 < len ? bytes[i + 1]! : 0;
    const c = i + 2 < len ? bytes[i + 2]! : 0;
    const n = (a << 16) | (b << 8) | c;
    out += B64_CHARS[(n >> 18) & 63]!;
    out += B64_CHARS[(n >> 12) & 63]!;
    out += i + 1 < len ? B64_CHARS[(n >> 6) & 63]! : '=';
    out += i + 2 < len ? B64_CHARS[n & 63]! : '=';
  }
  return out;
};

/** Pure-TS base64 decoder with zero DOM or Node Buffer dependency. */
export const base64ToBytes = (text: string): Uint8Array<ArrayBuffer> => {
  const clean = text.replace(/\s+/g, '');
  if (!clean.length) return new Uint8Array(0);
  if (clean.length % 4 !== 0) throw new Error('Invalid base64 length');
  const pad = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const out = new Uint8Array((clean.length / 4) * 3 - pad);
  let ptr = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = clean.charCodeAt(i);
    const c1 = clean.charCodeAt(i + 1);
    const c2 = clean.charCodeAt(i + 2);
    const c3 = clean.charCodeAt(i + 3);
    const v0 = c0 < 128 ? B64_LOOKUP[c0]! : -1;
    const v1 = c1 < 128 ? B64_LOOKUP[c1]! : -1;
    const v2 = c2 === 61 ? 0 : c2 < 128 ? B64_LOOKUP[c2]! : -1;
    const v3 = c3 === 61 ? 0 : c3 < 128 ? B64_LOOKUP[c3]! : -1;
    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) throw new Error('Invalid base64 character');
    const n = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    out[ptr++] = (n >> 16) & 0xff;
    if (ptr < out.length) out[ptr++] = (n >> 8) & 0xff;
    if (ptr < out.length) out[ptr++] = n & 0xff;
  }
  return out;
};
