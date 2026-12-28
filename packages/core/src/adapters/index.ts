/**
 * Pure protocol adapter interfaces for @tabtown/core.
 * Zero DOM, IndexedDB, or Three.js dependencies so both browsers and Node.js daemons share the same kernel.
 */

export type PeerId = string;
export type ChunkKey = `${number}_${number}`;

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface SignedEnvelope<T> {
  payload: T;
  senderPeerId: PeerId;
  seq: number;
  timestamp: number;
  signature: string;
}

export interface TransportAdapter {
  readonly kind: 'browser-webrtc' | 'node-datachannel' | 'ws-relay' | 'nostr-nip01' | 'loopback';
  start: () => Promise<void>;
  stop: () => Promise<void>;
  setChunks: (current: ChunkKey, interest: readonly ChunkKey[]) => void;
  send: (toPeerId: PeerId, envelope: SignedEnvelope<unknown>) => void;
  broadcast: (envelope: SignedEnvelope<unknown>) => void;
  onMessage: (handler: (envelope: SignedEnvelope<unknown>, fromPeerId: PeerId) => void) => () => void;
  peers: () => PeerId[];
}

export interface StorageAdapter {
  get: <T>(key: string) => Promise<T | undefined>;
  set: <T>(key: string, value: T) => Promise<void>;
  delete: (key: string) => Promise<void>;
  keys: (prefix?: string) => Promise<string[]>;
  exportSnapshot?: (chunk: ChunkKey, data: Uint8Array) => Promise<{ sha256: string; path?: string }>;
}
