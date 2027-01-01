import { describe, expect, test } from 'vitest';
import * as Y from 'yjs';
import {
  createSigner,
  generateSecretKeyHex,
  issueSponsorClaim,
  nativeIdOf,
  createNativeRegistry,
  writeNativeDoc,
  type NativeId,
  type NativeGenesisPayload,
  type NativeRegistry,
  type PeerId,
  type SignedEnvelope,
  type StorageAdapter,
  type TransportAdapter,
} from '../packages/core/src/index';
import { createNatives } from '../src/app/natives';
import { toBase64 } from '../src/state/base64';
import { createNativeHost } from '../packages/daemon/src/native';
import { createBudgetGate } from '../packages/daemon/src/sandbox/budgetGate';

let clock = 1_800_000_000_000;
const now = () => clock;

const remote = createSigner(generateSecretKeyHex(), now);
const local = createSigner(generateSecretKeyHex(), now);

const makeNativeDoc = (chunk: '0_0' | '5_-3') => {
  const registry = createNativeRegistry(now);
  const genesisCore = {
    name: '测试原住民', temperament: '安静', coreValues: [], createdAt: now(), founderPeerIds: [remote.peerId],
  };
  const nativeId = nativeIdOf(genesisCore);
  const endowmentClaim = issueSponsorClaim(remote, nativeId, 5, '发起人', `endow-${nativeId.slice(-8)}`, now());
  const genesis = remote.sign<NativeGenesisPayload>({
    type: 'native_genesis', genesisCore, initialGoal: '', chunk, pos: { x: 1, y: 0, z: 1 }, endowmentClaim,
  });
  const found = registry.found(genesis);
  if (!found.ok) throw new Error(found.error);
  const doc = new Y.Doc();
  expect(writeNativeDoc(doc, registry, nativeId)).toBe(true);
  doc.getMap('maliciousUnknownCollection').set('x', { evil: true });
  return { doc, nativeId };
};

const memoryStorage = (): StorageAdapter => {
  const map = new Map<string, unknown>();
  return {
    get: async <T>(k: string) => map.get(k) as T | undefined,
    set: async <T>(k: string, v: T) => { map.set(k, v); },
    delete: async (k: string) => { map.delete(k); },
    keys: async (prefix = '') => [...map.keys()].filter((k) => k.startsWith(prefix)),
  };
};

describe('P0-6 native_doc_state', () => {
  test('local native doc write validates the record before mutating Yjs', () => {
    const doc = new Y.Doc();
    const badRegistry = {
      now,
      recordOf: () => ({ state: { nativeId: 'native:bad', stateHash: 'x' } }),
      sponsorsOf: () => [],
    } as unknown as NativeRegistry;
    expect(writeNativeDoc(doc, badRegistry, 'native:bad' as NativeId)).toBe(false);
    expect(doc.getMap('nativeAgents').size).toBe(0);
    doc.destroy();
  });

  test('browser ignores unsolicited replies, validates in a temp doc, and drops unknown collections', () => {
    const { doc: incoming, nativeId } = makeNativeDoc('5_-3');
    const targetDoc = new Y.Doc();
    const link = { peerId: remote.peerId, chunk: '5_-3', device: '' };
    const sent: unknown[] = [];
    const watch: string[][] = [];
    const config = {
      enabled: true, scope: 'global_market' as const, pricingMode: 'public_charity' as const,
      maxTicksPerHour: 10, preferredNativeIds: [], minSponsorTrust: 0.5,
    };
    const natives = createNatives({
      signer: local, now,
      transport: () => ({
        links: () => [link],
        send: (_to: unknown, message: unknown) => { sent.push(message); },
        setWatch: (chunks: string[]) => { watch.push([...chunks]); },
      }) as never,
      docOf: () => targetDoc,
      chunk: () => '0_0',
      window: () => ['0_0'],
      displayName: () => 'Local',
      position: () => ({ x: 0, y: 0, z: 0 }),
      config: () => config,
      model: () => null,
      generate: async () => '',
      trustOf: () => 1,
      isLowQuality: () => false,
      hostRuins: () => [],
      isVital: () => true,
      reward: () => {},
      onTick: () => {},
      onChange: () => {},
    });
    const statePayload = {
      type: 'native_doc_state' as const, chunk: '5_-3' as const, update: toBase64(Y.encodeStateAsUpdate(incoming)),
    };

    // No request was sent for this chunk yet → reply is ignored.
    natives.receive(remote.sign(statePayload), link as never);
    expect(targetDoc.getMap('nativeAgents').size).toBe(0);
    expect(natives.all()).toHaveLength(0);

    // Request the remote chunk. Accepting this one reply still must not copy the unknown map.
    natives.discover();
    expect(sent.some((m) => (m as { type?: string }).type === 'native_doc_request')).toBe(true);
    natives.receive(remote.sign(statePayload), link as never);
    expect(targetDoc.getMap('nativeAgents').size).toBe(1);
    expect(targetDoc.getMap('maliciousUnknownCollection').size).toBe(0);
    expect(natives.all().some((n) => n.nativeId === nativeId)).toBe(true);

    // The reply is one-shot: replaying without another request is ignored.
    targetDoc.getMap('nativeAgents').clear();
    natives.receive(remote.sign(statePayload), link as never);
    expect(targetDoc.getMap('nativeAgents').size).toBe(0);
    incoming.destroy();
    targetDoc.destroy();
  });

  test('daemon applies only requested replies decoded/validated via a temp doc and never copies unknown roots', async () => {
    const { doc: incoming, nativeId } = makeNativeDoc('5_-3');
    const targetDoc = new Y.Doc();
    const sent: Array<{ to: PeerId; env: SignedEnvelope<unknown> }> = [];
    const transport = {
      send: (to: PeerId, env: SignedEnvelope<unknown>) => { sent.push({ to, env }); },
      broadcast: () => {},
      peers: () => [] as PeerId[],
      start: async () => {},
      stop: async () => {},
      onMessage: () => () => {},
    } as unknown as TransportAdapter;
    const host = await createNativeHost({
      signer: local, transport, storage: memoryStorage(), budget: createBudgetGate(),
      displayName: 'Host', now, chunk: () => '0_0', pos: () => ({ x: 0, y: 0, z: 0 }),
      docOf: () => targetDoc,
      isWebRtc: false,
      rental: { scope: 'global_market' },
      trustOf: () => 0,
      cradleAt: () => null,
      others: () => [],
    });
    const state = remote.sign({
      type: 'native_doc_state', chunk: '5_-3', update: toBase64(Y.encodeStateAsUpdate(incoming)),
    });
    expect(host.handle(state, remote.peerId)).toBe(true);
    // Unsolicited → ignored before temp doc/registry mutation.
    expect(targetDoc.getMap('nativeAgents').size).toBe(0);
    expect(host.registry.get(nativeId as NativeId)).toBeNull();

    // A stale global-market beacon triggers our own native_doc_request to that peer.
    host.handle(remote.sign({
      type: 'native_lease_beacon', chunk: '5_-3', natives: [{ nativeId, stateVersion: 999 }],
    }), remote.peerId);
    expect(sent.some((m) => (m.env.payload as { type?: string }).type === 'native_doc_request')).toBe(true);
    host.handle(state, remote.peerId);
    expect(host.registry.get(nativeId as NativeId)).not.toBeNull();
    expect(targetDoc.getMap('nativeAgents').size).toBe(1);
    expect(targetDoc.getMap('maliciousUnknownCollection').size).toBe(0);
    incoming.destroy();
    targetDoc.destroy();
  });
});
