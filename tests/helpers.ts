import { vi } from 'vitest';
import type { Doc } from 'yjs';
import {
  createChunkFirewall,
  type IncomingChunkUpdateResult,
  type VerifyIncomingChunkUpdateOptions,
} from '../packages/core/src/index';
import { createSigner, generateSecretKeyHex } from '../src/crypto/signing';
import type { Perception } from '../src/agent/types';
import type { BulletinNote, PlacedProp } from '../src/types/protocol';

export const newSigner = (now?: () => number) => createSigner(generateSecretKeyHex(), now);
export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const seq = (...values: number[]) => { let i = 0; return () => values[i++ % values.length]!; };
/** Test-only adapter for the former stateless verification helper; runtime paths keep a persistent ChunkFirewall per chunk. */
export const verifyChunkUpdateOnce = (
  liveDoc: Doc,
  rawUpdateBytes: Uint8Array,
  options: VerifyIncomingChunkUpdateOptions = {},
): IncomingChunkUpdateResult => {
  const firewall = createChunkFirewall(liveDoc, options);
  try {
    return firewall.verify(rawUpdateBytes, options);
  } finally {
    firewall.destroy();
  }
};

export const makeProp = (creatorPeerId: string, patch: Partial<PlacedProp> = {}): PlacedProp => ({
  id: crypto.randomUUID(), prefabId: 'bench', pos: { x: 18, y: 0, z: 18 }, rotY: 0, colorHex: '#a8683f',
  creatorPeerId, createdAt: Date.now(), ...patch,
});
export const makeNote = (authorPeerId: string, patch: Partial<BulletinNote> = {}): BulletinNote => ({
  id: crypto.randomUUID(), title: '标题', body: '正文', authorPeerId, authorName: '甲', authorKind: 'human',
  createdAt: Date.now(), tags: [], ...patch,
});
export const perception = (patch: Partial<Perception> = {}): Perception => ({
  agentId: 'me', name: '阿灯', kind: 'agent', persona: '点灯人', pos: { x: 0, y: 0, z: 6 }, home: { x: 0, z: 0 },
  isMoving: false, isTownSquare: true, nearby: [], heard: [], notes: [], questions: [], knowledge: [],
  chunk: '0_0', furniture: [], ruins: [], isHushed: false, activity: '',
  timeLabel: '08:00', weatherLabel: '晴', ...patch,
});

export class FakeSocket {
  static CONNECTING = 0; static OPEN = 1; static CLOSED = 3;
  static all: FakeSocket[] = [];
  readyState = 0; sent: string[] = [];
  onopen: (() => void) | null = null; onclose: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  constructor(readonly url: string) { if (url === 'bad') throw new Error('bad url'); FakeSocket.all.push(this); }
  send(data: string) { this.sent.push(data); }
  close() { this.readyState = 3; this.onclose?.(); }
  open() { this.readyState = 1; this.onopen?.(); }
  receive(message: unknown) { this.onmessage?.({ data: typeof message === 'string' ? message : JSON.stringify(message) }); }
  json(): any[] { return this.sent.map((s) => JSON.parse(s)); }
}
export const useFakeSockets = () => { FakeSocket.all = []; vi.stubGlobal('WebSocket', FakeSocket); };
