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
