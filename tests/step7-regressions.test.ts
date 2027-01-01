import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import * as Y from 'yjs';
import {
  createSigner,
  generateSecretKeyHex,
  toStateRecord,
  type BulletinNote,
  type SemanticArtifact,
  type SignedEnvelope,
} from '../packages/core/src/index';
import {
  buildPlayerSnapshot,
  createPlayerPersistence,
  loadPlayerState,
  type PersistedPlayerStateV1,
} from '../src/state/playerPersistence';
import { createYjsWorld } from '../src/state/yjsWorld';
import { emptyInventory, addSlotToInventory } from '../packages/core/src/protocol/items';
import { toBase64 } from '../src/state/base64';

const read = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const A = createSigner(generateSecretKeyHex());
const B = createSigner(generateSecretKeyHex());

const makeLocalStorageMock = () => {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); },
    clear: () => { map.clear(); },
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() { return map.size; },
  };
};

describe('P1-1 tab lease persistence', () => {
  beforeEach(() => { vi.stubGlobal('localStorage', makeLocalStorageMock()); });
  afterEach(() => { vi.unstubAllGlobals(); });

  const snapshot = (actorId: string, roomId: string, itemQty: number): PersistedPlayerStateV1 => {
    const base = emptyInventory(8);
    const added = addSlotToInventory(base, { kind: 'item', itemId: 'stone', qty: itemQty });
    return buildPlayerSnapshot({
      roomId, actorId, inventory: added.inventory,
      vitals: { hp: 100, hunger: 100, state: 'healthy', lastUpdatedAt: Date.now() },
      pos: { x: 1, y: 0, z: 2 },
    });
  };

  test('observer pause stops scheduled/flush/dispose writes; resume saves the new holder state only', async () => {
    const roomId = `p1-1-${Date.now()}-${Math.random()}`;
    const actorId = 'a'.repeat(64);
    const p = createPlayerPersistence({ roomId, actorId, debounceMs: 5 });
    const stale = snapshot(actorId, roomId, 7);
    p.schedule(stale);
    p.pause();
    await wait(30);
    expect(await loadPlayerState(roomId, actorId)).toBeNull();
    await p.flushNow(stale);
    await wait(20);
    expect(await loadPlayerState(roomId, actorId)).toBeNull();
    // Old observer tab still cannot overwrite on dispose.
    const fresh = snapshot(actorId, roomId, 2);
    p.resume();
    await p.flushNow(fresh);
    p.pause();
    await p.dispose(stale);
    expect((await loadPlayerState(roomId, actorId))?.inventory.slots.find((s) => s?.kind === 'item')?.qty).toBe(2);
  });

  test('townClient wires pause, read-only guards and re-read-before-takeover', () => {
    const town = read('src/app/townClient.ts');
    const app = read('src/App.tsx');
    expect(town).toContain('playerPersistence.pause()');
    expect(town).toContain('playerPersistence.resume()');
    expect(town).toContain('loadPlayerState(stored.roomId, peerId)');
    expect(town).toContain('当前窗口是只读观察者，无法操作');
    expect(town).toContain('if (!leaseWritable)');
    expect(town).toContain('prepareLeaseReacquire');
    expect(app).toContain('prepareLeaseReacquire');
    expect(app.indexOf('prepareLeaseReacquire')).toBeLessThan(app.indexOf('leaseRef.current?.takeOver()'));
  });
});

describe('P1-18 firewall applies live envelopes without a trust flashback', () => {
  test('remote mutation is trusted on the liveDoc object immediately after firewall apply', async () => {
    const world = createYjsWorld({
      signer: B, links: () => [], send: () => {}, onChange: () => {},
      roomId: `p1-18-a-${Date.now()}-${Math.random()}`,
    });
    try {
      world.setWindow(['0_0']);
      await wait(60);
      const art: SemanticArtifact = {
        artifactId: 'flash_bench', name: 'Bench', parentKind: 'chunk_ground', parentId: '0_0', pos: { x: 4, y: 0, z: 4 },
        creatorPeerId: A.peerId, holderPeerId: A.peerId, stateText: 'before', accessRule: 'public', portable: false,
        createdAt: 100, lastMutatedAt: 100, lastWitnessedAt: 100, recentWitnesses: [], historyTail: [],
      };
      expect(world.putArtifact('0_0', art, A)).toBe(true);
      world.flushView();
      expect(world.view('0_0').artifacts.find((a) => a.artifactId === art.artifactId)?.stateText).toBe('before');
      const remote = new Y.Doc();
      const record = toStateRecord({ ...art, stateText: 'after', lastMutatedAt: Date.now() }, A.peerId);
      remote.getMap('artifactStates').set(record.id, A.sign(record));
      world.receive(
        { type: 'crdt_update', chunk: '0_0', update: toBase64(Y.encodeStateAsUpdate(remote)) },
        { peerId: A.peerId, device: '', chunk: '0_0', interest: ['0_0'], connectedAt: Date.now() } as never,
      );
      world.flushView();
      expect(world.view('0_0').artifacts.find((a) => a.artifactId === art.artifactId)?.stateText).toBe('after');
      remote.destroy();
    } finally {
      await world.close();
    }
  });

  test('async verification refresh marks only the owning chunk dirty', async () => {
    const world = createYjsWorld({
      signer: A, links: () => [], send: () => {}, onChange: () => {},
      roomId: `p1-18-b-${Date.now()}-${Math.random()}`,
    });
    try {
      world.setWindow(['0_0', '1_0']);
      await wait(60);
      world.flushView();
      const untouched = world.view('1_0');
      const note: BulletinNote = {
        id: 'pending_note', title: 'Pending', body: 'body', authorPeerId: B.peerId,
        authorName: 'B', authorKind: 'human', createdAt: Date.now(), tags: [],
      };
      const env: SignedEnvelope<BulletinNote> = B.sign(note);
      world.docOf('0_0')!.getMap('notes').set(note.id, env);
      world.flushView();
      // Not trusted yet: queued for async verification, so the view must not expose it yet.
      expect(world.view('0_0').notes).toHaveLength(0);
      await wait(140);
      world.flushView();
      expect(world.view('0_0').notes.map((n) => n.id)).toContain(note.id);
      expect(world.view('1_0')).toBe(untouched);
    } finally {
      await world.close();
    }
  });
});

describe('P1-19 and P2-3 wiring guards', () => {
  test('removedArtifactIds is published and consumed by buildings, colliders, navigation footprints and landmarks', () => {
    const town = read('src/app/townClient.ts');
    const store = read('src/state/useTownStore.ts');
    const buildings = read('src/world/BuildingsLayer.tsx');
    expect(store).toContain('removedArtifactIds: string[]');
    expect(town).toContain("patchIfChanged('removedArtifactIds'");
    expect(town).toContain('removedArtifactIds');
    expect(town).toContain('for (const removedId of removedIds)');
    expect(town).toContain('!removedIds.has(lm.id)');
    expect(buildings).toContain('removedArtifactIds');
    expect(buildings).toContain('removedSet.has(artifactId)');
    expect(buildings).toContain('removedSet.has(artifact.artifactId)');
  });

  test('sovereign residents are included in output claim redemption list via isOwnPeer', () => {
    const town = read('src/app/townClient.ts');
    expect(town).toContain('const isOwnPeer = (id: PeerId) => id === peerId || id === sovereignSigner?.peerId;');
    expect(town).toContain('[...actors.values()].filter((a) => isOwnPeer(a.ownerPeerId))');
  });
});
