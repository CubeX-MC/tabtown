import type * as Y from 'yjs';
import type { ChunkKey, Vec3 } from '../adapters/index.js';
import { verifyDetached, type EnvelopeSigner } from '../crypto/signing.js';
import {
  MAX_NATIVES_PER_CHUNK, NATIVE_CHUNK_SIZE, NATIVE_WORLD_RADIUS,
  type NativeCosign, type NativeGenesisCore, type NativeId, type NativeSwarmHarness,
} from '../protocol/v2_2.js';
import { nativeIdOf } from './harness.js';
import { NATIVE_MAP, type NativeRegistry } from './registry.js';

/** Where a native may live, and what each founder of a resonance genesis signs. */

export const COSIGN_DOMAIN = 'tabtown-cradle-v1';

const coordsOf = (chunk: ChunkKey): [number, number] => chunk.split('_').map(Number) as [number, number];

export const isAdjacentChunk = (from: ChunkKey, to: string): to is ChunkKey => {
  if (!/^-?\d+_-?\d+$/.test(to)) return false;
  const [ax, az] = coordsOf(from);
  const [bx, bz] = coordsOf(to as ChunkKey);
  return Math.max(Math.abs(ax - bx), Math.abs(az - bz)) === 1 && Math.max(Math.abs(bx), Math.abs(bz)) <= NATIVE_WORLD_RADIUS;
};

/** The eight neighbours in a fixed order, edge neighbours first. */
export const neighbourChunks = (chunk: ChunkKey): ChunkKey[] => {
  const [x, z] = coordsOf(chunk);
  return [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [-1, -1], [1, -1]]
    .map(([dx, dz]) => `${x + dx!}_${z + dz!}` as ChunkKey)
    .filter((to) => isAdjacentChunk(chunk, to));
};

/** Same spot within the block, one block over. */
export const shiftPos = (pos: Vec3, from: ChunkKey, to: ChunkKey): Vec3 => {
  const [ax, az] = coordsOf(from);
  const [bx, bz] = coordsOf(to);
  return { x: pos.x + (bx - ax) * NATIVE_CHUNK_SIZE, y: pos.y, z: pos.z + (bz - az) * NATIVE_CHUNK_SIZE };
};

const activeIn = (registry: NativeRegistry, chunk: ChunkKey) => registry.list(chunk).filter((s) => s.status === 'active');

export const hasRoom = (registry: NativeRegistry, chunk: ChunkKey): boolean => activeIn(registry, chunk).length < MAX_NATIVES_PER_CHUNK;

/** The chunk itself if it has room, otherwise the first neighbour that does and that `isUsable` accepts. */
export const roomyChunk = (registry: NativeRegistry, chunk: ChunkKey, isUsable: (c: ChunkKey) => boolean = () => true): ChunkKey | null =>
  hasRoom(registry, chunk) ? chunk : neighbourChunks(chunk).find((c) => isUsable(c) && hasRoom(registry, c)) ?? null;

/** True when three older active natives already live in its block (registry.list is oldest first). */
export const isCrowdedOut = (registry: NativeRegistry, native: NativeSwarmHarness): boolean => {
  const others = activeIn(registry, native.chunk).filter((s) => s.nativeId !== native.nativeId);
  // A dormant native waking up yields to everyone already living there.
  const ahead = native.status === 'dormant'
    ? others
    : others.filter((s) => s.genesisCore.createdAt < native.genesisCore.createdAt ||
      (s.genesisCore.createdAt === native.genesisCore.createdAt && s.nativeId < native.nativeId));
  return ahead.length >= MAX_NATIVES_PER_CHUNK;
};

/** Removes records of natives that have since moved elsewhere. */
export const pruneMoved = (doc: Y.Doc, chunk: ChunkKey, registry: NativeRegistry): void => {
  const map = doc.getMap(NATIVE_MAP);
  for (const id of [...map.keys()]) {
    const now = registry.get(id as NativeId);
    if (now && now.chunk !== chunk) map.delete(id);
  }
};

const cosignBody = (core: NativeGenesisCore, initialGoal: string, chunk: ChunkKey) => ({ nativeId: nativeIdOf(core), initialGoal, chunk });

export const signCosign = (signer: EnvelopeSigner, core: NativeGenesisCore, initialGoal: string, chunk: ChunkKey): NativeCosign =>
  ({ peerId: signer.peerId, signature: signer.signDetached(COSIGN_DOMAIN, cosignBody(core, initialGoal, chunk)) });

export const isCosignAuthentic = (cosign: NativeCosign, core: NativeGenesisCore, initialGoal: string, chunk: ChunkKey): boolean =>
  typeof cosign?.signature === 'string' && verifyDetached(COSIGN_DOMAIN, cosignBody(core, initialGoal, chunk), cosign.signature, cosign.peerId);

/** Every founder other than the sender must have signed exactly this birth. */
export const hasAllCosigns = (sender: string, p: { genesisCore: NativeGenesisCore; initialGoal: string; chunk: ChunkKey; cosigns?: NativeCosign[] }): boolean => {
  const cosigns = Array.isArray(p.cosigns) ? p.cosigns : [];
  return p.genesisCore.founderPeerIds.every((founder) => founder === sender ||
    cosigns.some((c) => c?.peerId === founder && isCosignAuthentic(c, p.genesisCore, p.initialGoal, p.chunk)));
};
