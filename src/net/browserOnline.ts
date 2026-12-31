/** Shared browser `online` event subscription helper reused by relay clients & WebRTC transport. */
export const browserOnline = (listener: () => void): (() => void) => {
  globalThis.addEventListener?.('online', listener);
  return () => globalThis.removeEventListener?.('online', listener);
};
