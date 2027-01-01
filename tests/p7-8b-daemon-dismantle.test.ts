import { afterEach, describe, expect, test, vi } from 'vitest';
import * as Y from 'yjs';
import {
  bytesToBase64,
  composeArtifacts,
  createSigner,
  generateSecretKeyHex,
  isFinalDismantle,
  toMigrationSnapshotRecord,
  toStateRecord,
  type EnvelopeSigner,
  type SemanticArtifact,
  type SignedEnvelope,
} from '../packages/core/src/index';
import { createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';
import type { ExtendedTransportAdapter } from '../packages/daemon/src/adapters/webrtc';

const OWNER = createSigner(generateSecretKeyHex());
const MOVER = createSigner(generateSecretKeyHex());
const INTRUDER = createSigner(generateSecretKeyHex());
const ID = 'shared-loom';
const DEST = '1_0';

const stops: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  while (stops.length) await stops.pop()!();
});

const loom = (createdAt: number): SemanticArtifact => ({
  artifactId: ID,
  name: 'Shared Loom',
  parentKind: 'chunk_ground',
  parentId: DEST,
  homeChunk: DEST,
  pos: { x: 70, y: 0, z: 0 },
  creatorPeerId: OWNER.peerId,
  holderPeerId: OWNER.peerId,
  stateText: 'intact',
  accessRule: 'holder_only',
  portable: true,
  createdAt,
  lastMutatedAt: createdAt,
  lastWitnessedAt: createdAt,
  recentWitnesses: [],
  historyTail: [],
});

const bootScenario = async (actor: EnvelopeSigner, dismantleAt: number, snapshotAt: number) => {
  let onMessage: ((env: SignedEnvelope<unknown>, from: string) => void) | null = null;
  const transport = {
    kind: 'node-datachannel',
    appId: 'tabtown',
    roomId: `p78b-${crypto.randomUUID().slice(0, 8)}`,
    start: async () => {},
    stop: async () => {},
    setChunks: () => {},
    send: () => {},
    broadcast: () => {},
    onMessage: (handler: (env: SignedEnvelope<unknown>, from: string) => void) => {
      onMessage = handler;
      return () => { onMessage = null; };
    },
    peers: () => [OWNER.peerId, MOVER.peerId, INTRUDER.peerId],
    peerMeta: () => ({ chunk: DEST, interest: [DEST], device: 'dev' }),
    sendTransform: () => {},
  } as unknown as ExtendedTransportAdapter;
  const daemon = await createDaemonCitizen({
    displayName: 'LoomKeeper',
    chunks: [DEST],
    storage: createMemoryStorage(),
    transport,
    nativeStepMs: 0,
    antiEntropyMs: 0,
  });
  await daemon.start();
  stops.push(() => daemon.stop());

  // The owner's final dismantle happens at T1; the mover's later snapshot at T2 > T1
  // carries a newer lastMutatedAt than the tombstone it must not erase.
  const base = loom(dismantleAt - 1_000);
  const finalDismantle = toStateRecord(
    { ...base, stateText: 'dismantled', dismantled: true, lastMutatedAt: dismantleAt },
    actor.peerId,
  );
  const snapshot = toMigrationSnapshotRecord(
    { ...base, stateText: 'moved and shelved', lastMutatedAt: snapshotAt },
    DEST,
    MOVER.peerId,
    snapshotAt,
  );
  const doc = new Y.Doc();
  doc.getMap('artifactStates').set(finalDismantle.id, actor.sign(finalDismantle));
  doc.getMap('artifactStates').set(snapshot.id, MOVER.sign(snapshot));
  onMessage!(
    MOVER.sign({ type: 'crdt_update', chunk: DEST, update: bytesToBase64(Y.encodeStateAsUpdate(doc)) }),
    MOVER.peerId,
  );
  doc.destroy();

  const visibleArtifacts = () =>
    daemon.readResource('town://artifacts') as Array<{ artifactId: string; stateText?: string; accessRule?: string }>;
  const chronicleEntry = () => {
    const chronicle = daemon.readResource('town://chronicle') as {
      entries: Array<{ refId?: string; ts: number }>;
    };
    return chronicle.entries.find((entry) => entry.refId === ID);
  };
  return {
    finalDismantle,
    snapshot,
    composed: composeArtifacts([], [finalDismantle, snapshot], [], undefined, { now: Date.now() }),
    visibleArtifacts,
    chronicleEntry,
  };
};

describe('P7.8b daemon replay honors final dismantles over newer migration snapshots', () => {
  test('the owner\'s earlier final dismantle hides the artifact and keeps the newer replay clock', async () => {
    const T2 = Date.now() - 100;
    const T1 = T2 - 1_000;
    const scenario = await bootScenario(OWNER, T1, T2);
    expect(isFinalDismantle(scenario.finalDismantle)).toBe(true);
    expect(scenario.composed).toHaveLength(1);
    expect(scenario.composed[0]?.dismantled).toBe(true);

    await vi.waitFor(() => expect(scenario.chronicleEntry()).toBeDefined());
    expect(scenario.chronicleEntry()?.ts).toBe(T2);
    expect(scenario.visibleArtifacts().some((artifact) => artifact.artifactId === ID)).toBe(false);
  });

  test('an unauthorized earlier final dismantle cannot hide a holder_only migrated artifact', async () => {
    const T2 = Date.now() - 100;
    const T1 = T2 - 1_000;
    const scenario = await bootScenario(INTRUDER, T1, T2);
    expect(isFinalDismantle(scenario.finalDismantle)).toBe(true);
    expect(scenario.composed).toHaveLength(1);
    expect(scenario.composed[0]?.dismantled).not.toBe(true);

    await vi.waitFor(() => expect(scenario.chronicleEntry()).toBeDefined());
    const seen = scenario.visibleArtifacts().find((artifact) => artifact.artifactId === ID);
    expect(seen).toMatchObject({ artifactId: ID, accessRule: 'holder_only' });
    expect(seen?.stateText).toContain('moved and shelved');
  });
});
