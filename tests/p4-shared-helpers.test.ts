import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import {
  ConversationManager,
  actorIdFor,
  artifactMutatePayload,
  claimableOutputOf,
  countItemInInventory,
  createOutputClaim,
  createSigner,
  emptyBookshelf,
  emptyInventory,
  generateSecretKeyHex,
  inventoryFromPackSlots,
  isLinkPayload,
  issueCoreClaim,
  outputClaimReceiptKeysToPrune,
  planOutputClaimReceipt,
  redeemOutputClaim,
  sessionConvSignalPayload,
  toClaimReceiptRecord,
  toConvSignalPayload,
  toStateRecord,
  validateAndCreateArtifact,
  withResolvedPhysics,
  type ConversationSignalDescriptor,
  type LinkPayload,
  type PeerId,
  type SemanticArtifact,
  type SignedEnvelope,
} from '../packages/core/src/index';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';
import { createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import { createLoopbackBus } from '../packages/daemon/src/adapters/transport';
import { createYjsWorld } from '../src/state/yjsWorld';

const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8');

const fullArtifact = (actorId: PeerId): SemanticArtifact => ({
  artifactId: 'p4-oven',
  name: 'P4 Oven',
  catalogId: 'cooking_stove',
  parentKind: 'chunk_ground',
  parentId: '0_0',
  pos: { x: 2, y: 0, z: 3 },
  creatorPeerId: actorId,
  holderPeerId: actorId,
  stateText: 'Fresh bread',
  accessRule: 'public',
  portable: false,
  createdAt: 100,
  lastMutatedAt: 200,
  lastWitnessedAt: 200,
  recentWitnesses: [],
  historyTail: [],
  activityKind: 'cook',
  traits: ['cooking_surface', 'heat_source'],
  interactionRadius: 3.2,
  production: {
    output: { itemId: 'bread', qty: 1 },
    lastBakedAt: 200,
    outputBatchId: 'out:p4-oven:batch-1',
  },
  station: { kind: 'bookshelf', bookshelf: emptyBookshelf() },
  physics: { massKg: 80, durability: 1000, maxDurability: 1000, hardness: 2, footprintRadiusM: 1 },
});

describe('P4A.4 artifactMutatePayload shared builder', () => {
  test('builds all canonical artifact_mutate fields and passes wire validation', () => {
    const author = createSigner(generateSecretKeyHex());
    const beneficiary = createSigner(generateSecretKeyHex());
    const artifact = fullArtifact(author.peerId);
    const attachedClaim = issueCoreClaim(author, {
      claimId: 'p4-access-pass',
      issuerName: 'P4 Author',
      beneficiaryPeerId: beneficiary.peerId,
      serviceKind: 'access',
      priorityWeight: 1,
      description: 'artifact access pass',
      transferable: false,
      burnOnRedeem: false,
      issuedAt: 100,
    });

    const payload = artifactMutatePayload(artifact, '0_0', {
      actionVerb: 'bake',
      lastActorName: 'P4 Baker',
      attachedClaim,
    });
    expect(payload).toEqual({
      type: 'artifact_mutate',
      artifactId: artifact.artifactId,
      chunk: '0_0',
      actionVerb: 'bake',
      newStateText: 'Fresh bread',
      lastActorName: 'P4 Baker',
      activityKind: 'cook',
      traits: ['cooking_surface', 'heat_source'],
      interactionRadius: 3.2,
      production: artifact.production,
      station: artifact.station,
      attachedClaim,
    });
    expect(isLinkPayload(payload, author.peerId)).toBe(true);
  });

  test('omits absent optional fields and honors explicit action/state/activity overrides', () => {
    const author = createSigner(generateSecretKeyHex());
    const artifact = fullArtifact(author.peerId);
    const minimal = {
      ...artifact,
      lastActionVerb: 'warm',
      activityKind: undefined,
      traits: undefined,
      interactionRadius: undefined,
      production: undefined,
      station: undefined,
    };
    const payload = artifactMutatePayload(minimal, '1_-2');
    expect(payload).toEqual({
      type: 'artifact_mutate',
      artifactId: 'p4-oven',
      chunk: '1_-2',
      actionVerb: 'warm',
      newStateText: 'Fresh bread',
    });
    expect('traits' in payload).toBe(false);
    expect('activityKind' in payload).toBe(false);
    expect('interactionRadius' in payload).toBe(false);

    const overridden = artifactMutatePayload(artifact, '0_0', {
      actionVerb: 'warm_up',
      newStateText: 'Warmed beside the oven',
      activityKind: 'social',
    });
    expect(overridden).toMatchObject({
      actionVerb: 'warm_up',
      newStateText: 'Warmed beside the oven',
      activityKind: 'social',
    });
  });

  test('browser and Daemon adapters both delegate to the shared builder', () => {
    const browser = read('src/app/townClient.ts');
    const daemon = read('packages/daemon/src/daemon.ts');
    expect(browser).toContain('artifactMutatePayload(');
    expect(browser).not.toContain("type: 'artifact_mutate'");
    expect(daemon).toContain('artifactMutatePayload(');
    expect(daemon).not.toContain("type: 'artifact_mutate'");
  });

  test('Daemon take_output emits the same canonical payload shape produced by the shared builder', async () => {
    const secretKeyHex = generateSecretKeyHex();
    const signer = createSigner(secretKeyHex);
    const storage = createMemoryStorage();
    await storage.set('state:citizen', {
      inventory: inventoryFromPackSlots([{ slotIndex: 0, itemId: 'flour', qty: 1 }]),
      pos: { x: 0, y: 0, z: 0 },
      chunkKey: '0_0',
    });
    const rawTransport = createLoopbackBus().connect(signer.peerId);
    const emitted: Array<Record<string, unknown>> = [];
    const transport = {
      ...rawTransport,
      broadcast: (env: SignedEnvelope<unknown>) => {
        emitted.push(env.payload as Record<string, unknown>);
        rawTransport.broadcast(env);
      },
      send: (to: Parameters<typeof rawTransport.send>[0], env: SignedEnvelope<unknown>) => {
        emitted.push(env.payload as Record<string, unknown>);
        rawTransport.send(to, env);
      },
    };
    const daemon = await createDaemonCitizen({
      secretKeyHex,
      displayName: 'P4Baker',
      chunks: ['0_0'],
      storage,
      transport,
      nativeStepMs: 0,
      antiEntropyMs: 0,
    });
    await daemon.start();
    try {
      const created = await daemon.callTool('create_artifact', {
        name: 'P4 Oven',
        parentKind: 'chunk_ground',
        parentId: '0_0',
        stateText: 'idle',
        accessRule: 'public',
        catalogId: 'cooking_stove',
        interactionRadius: 3.4,
      });
      expect(created.ok).toBe(true);
      const artifactId = (created.data as { artifactId: string }).artifactId;
      expect((await daemon.callTool('artifact_action', { artifactId, action: 'bake_bread' })).ok).toBe(true);
      const beforeCount = emitted.length;
      const taken = await daemon.callTool('artifact_action', { artifactId, action: 'take_output' });
      expect(taken.ok).toBe(true);

      let event: Record<string, unknown> | undefined;
      await vi.waitFor(() => {
        event = emitted.slice(beforeCount).find((p) =>
          p.type === 'artifact_mutate' && p.actionVerb === 'take' && p.artifactId === artifactId);
        expect(event).toBeTruthy();
      });
      const after = (daemon.readResource('town://artifacts') as SemanticArtifact[])
        .find((artifact) => artifact.artifactId === artifactId)!;
      expect(event).toEqual(artifactMutatePayload(after, '0_0', {
        actionVerb: 'take',
        lastActorName: 'P4Baker',
      }));
      expect(event).toMatchObject({ interactionRadius: 3.4, chunk: '0_0' });
    } finally {
      await daemon.stop();
    }
  }, 20_000);
});

describe('P4A.4 conv_signal mapping helpers', () => {
  test('maps ConversationManager descriptors and session transitions to validated wire payloads', () => {
    const sender = createSigner(generateSecretKeyHex());
    const fromActorId = actorIdFor(sender.peerId, 'self');
    const manager = new ConversationManager();
    const invited = manager.invite('partner-actor', 'agent', 1_000)!;
    const invite = sessionConvSignalPayload(fromActorId, invited, 'invite');
    expect(invite).toEqual({
      type: 'conv_signal',
      signal: 'invite',
      sessionId: invited.sessionId,
      fromActorId,
      toActorId: 'partner-actor',
    });
    expect(isLinkPayload(invite, sender.peerId)).toBe(true);

    const busyReply = manager.handleSignal({
      signal: 'invite',
      sessionId: 's-second',
      partnerId: 'other-actor',
    }, 1_100, fromActorId);
    expect(busyReply.reply).toMatchObject({ signal: 'busy', sessionId: 's-second', partnerId: 'other-actor', reason: 'busy' });
    expect(toConvSignalPayload(fromActorId, busyReply.reply!)).toEqual({
      type: 'conv_signal',
      signal: 'busy',
      sessionId: 's-second',
      fromActorId,
      toActorId: 'other-actor',
      reason: 'busy',
    });

    manager.accept(invited.sessionId, 1_200);
    const byeDescriptor: ConversationSignalDescriptor | null = manager.tick(
      1_300,
      { x: 0, z: 0 },
      { x: 9, z: 0 },
    );
    expect(byeDescriptor).toMatchObject({ signal: 'bye', reason: 'out_of_range' });
    expect(toConvSignalPayload(fromActorId, byeDescriptor!)).toEqual({
      type: 'conv_signal',
      signal: 'bye',
      sessionId: invited.sessionId,
      fromActorId,
      toActorId: 'partner-actor',
      reason: 'out_of_range',
    });

    const timeout = sessionConvSignalPayload(fromActorId, invited, 'bye', 'idle_timeout');
    expect(timeout).toMatchObject({ signal: 'bye', reason: 'idle_timeout', toActorId: 'partner-actor' });
    expect(toConvSignalPayload(fromActorId, {
      signal: 'bye',
      sessionId: invited.sessionId,
      partnerId: 'partner-actor',
      reason: 'idle_timeout',
    })).toEqual(timeout);
    manager.dispose();
  });

  test('browser and Daemon adapters both delegate conv_signal emission to the shared helpers', () => {
    const browser = read('src/agent/agentController.ts');
    const daemon = read('packages/daemon/src/daemon.ts');
    for (const [label, source] of [['browser', browser], ['daemon', daemon]] as const) {
      expect(source, label).toContain('toConvSignalPayload(');
      expect(source, label).toContain('sessionConvSignalPayload(');
      expect(source, label).not.toMatch(/type:\s*['"]conv_signal['"]\s*,/);
    }
  });

  test('Daemon replies to a live conv_signal invite with canonical accept and busy payloads', async () => {
    const daemonSecret = generateSecretKeyHex();
    const daemonSigner = createSigner(daemonSecret);
    const remoteSigner = createSigner(generateSecretKeyHex());
    const bus = createLoopbackBus();
    const daemonTransport = bus.connect(daemonSigner.peerId);
    const remoteTransport = bus.connect(remoteSigner.peerId);
    const replies: Array<Record<string, unknown>> = [];
    remoteTransport.onMessage((env) => {
      const payload = env.payload as Record<string, unknown>;
      if (payload.type === 'conv_signal') replies.push(payload);
    });
    await remoteTransport.start();
    const daemon = await createDaemonCitizen({
      secretKeyHex: daemonSecret,
      displayName: 'P4Talker',
      chunks: ['0_0'],
      storage: createMemoryStorage(),
      transport: daemonTransport,
      nativeStepMs: 0,
      antiEntropyMs: 0,
    });
    await daemon.start();
    try {
      const fromActorId = actorIdFor(remoteSigner.peerId, 'self');
      const toActorId = actorIdFor(daemonSigner.peerId, 'self');
      const invite = (sessionId: string): LinkPayload => ({
        type: 'conv_signal',
        signal: 'invite',
        sessionId,
        fromActorId,
        toActorId,
      });
      remoteTransport.broadcast(remoteSigner.sign(invite('p4-chat-1')));
      await vi.waitFor(() => {
        expect(replies).toContainEqual(toConvSignalPayload(toActorId, {
          signal: 'accept',
          sessionId: 'p4-chat-1',
          partnerId: fromActorId,
        }));
      });

      remoteTransport.broadcast(remoteSigner.sign(invite('p4-chat-2')));
      await vi.waitFor(() => {
        expect(replies).toContainEqual(toConvSignalPayload(toActorId, {
          signal: 'busy',
          sessionId: 'p4-chat-2',
          partnerId: fromActorId,
          reason: 'busy',
        }));
      });
    } finally {
      await daemon.stop();
      await remoteTransport.stop();
    }
  }, 20_000);
});

describe('P4A.4 OutputClaim shared receipt/redemption flow', () => {
  test('plans a receipt, locates only same-actor/same-batch duplicates, and prunes every claim receipt for the artifact', () => {
    const actorA = 'a'.repeat(64) as PeerId;
    const actorB = 'b'.repeat(64) as PeerId;
    const artifact = fullArtifact(actorA);
    const batchId = artifact.production!.outputBatchId!;
    const oldOwn = toClaimReceiptRecord(artifact, createOutputClaim(actorA, batchId, 800, 'old-own'));
    const otherActor = toClaimReceiptRecord(artifact, createOutputClaim(actorB, batchId, 700, 'other-actor'));
    const otherBatch = toClaimReceiptRecord(artifact, createOutputClaim(actorA, 'out:p4-oven:batch-0', 600, 'old-batch'));
    const otherArtifact = toClaimReceiptRecord(
      { ...artifact, artifactId: 'p4-other-oven' },
      createOutputClaim(actorA, batchId, 500, 'other-artifact'),
    );
    const state = toStateRecord(artifact, actorA);
    const entries: Array<[string, unknown]> = [
      [oldOwn.id, { payload: oldOwn }],
      [otherActor.id, { payload: otherActor }],
      [otherBatch.id, { payload: otherBatch }],
      [otherArtifact.id, { payload: otherArtifact }],
      [state.id, { payload: state }],
    ];

    const plan = planOutputClaimReceipt({
      artifact,
      actorId: actorA,
      batchId,
      now: 1_000,
      claimId: 'new-own',
      existing: entries,
    });
    expect(plan.claim).toEqual({ batchId, actorId: actorA, ts: 1_000, claimId: 'new-own' });
    expect(plan.record).toEqual(toClaimReceiptRecord(artifact, plan.claim));
    expect(plan.staleKeys).toEqual([oldOwn.id]);
    expect(outputClaimReceiptKeysToPrune(entries, artifact.artifactId)).toEqual([
      oldOwn.id,
      otherActor.id,
      otherBatch.id,
    ]);
  });

  test('redeemOutputClaim assembles inventory, artifact, state record, and canonical event, rejecting stale batches', () => {
    const actorA = 'a'.repeat(64) as PeerId;
    const artifact = fullArtifact(actorA);
    const now = 1_000;
    const batchId = claimableOutputOf(withResolvedPhysics(artifact), now)!.batchId;
    const redemption = redeemOutputClaim({
      artifact,
      inventory: emptyInventory(),
      actorId: actorA,
      actorName: 'P4 Baker',
      batchId,
      chunk: '0_0',
      now,
    });
    expect(redemption).not.toBeNull();
    if (!redemption) return;
    expect(countItemInInventory(redemption.inventory, 'bread')).toBe(1);
    expect(redemption.artifact.production?.output).toBeNull();
    expect(redemption.stateRecord).toEqual(toStateRecord(redemption.artifact, actorA));
    expect(redemption.receipt).toContain('Took Bread x1');
    expect(redemption.event).toEqual(artifactMutatePayload(redemption.artifact, '0_0', {
      actionVerb: 'take',
      lastActorName: 'P4 Baker',
    }));
    expect(redeemOutputClaim({
      artifact,
      inventory: emptyInventory(),
      actorId: actorA,
      actorName: 'P4 Baker',
      batchId: 'out:p4-oven:stale-batch',
      chunk: '0_0',
      now,
    })).toBeNull();
  });

  test('browser YjsWorld adapter dedupes repeated live receipts and prunes them after redemption', async () => {
    const signer = createSigner(generateSecretKeyHex());
    const world = createYjsWorld({
      signer,
      links: () => [],
      send: () => {},
      onChange: () => {},
      roomId: `p4-claims-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    });
    try {
      world.setWindow(['0_0']);
      const created = validateAndCreateArtifact({
        artifactId: 'p4-world-oven',
        name: 'World Oven',
        parentKind: 'chunk_ground',
        parentId: '0_0',
        pos: { x: 0, y: 0, z: 0 },
        creatorPeerId: signer.peerId,
        stateText: 'Fresh bread',
        accessRule: 'public',
        portable: false,
        now: 100,
      }, []);
      expect(created.ok).toBe(true);
      if (!created.ok) return;
      const artifact: SemanticArtifact = {
        ...created.artifact,
        traits: ['cooking_surface', 'heat_source'],
        production: {
          output: { itemId: 'bread', qty: 1 },
          lastBakedAt: 200,
          outputBatchId: 'out:p4-world-oven:batch-1',
        },
      };
      expect(world.putArtifact('0_0', artifact, signer)).toBe(true);
      world.flushView();
      const batchId = claimableOutputOf(withResolvedPhysics(artifact), 300)?.batchId;
      expect(batchId).toBeTruthy();
      if (!batchId) return;

      expect(world.putArtifactClaim('0_0', artifact, batchId, signer, 301)).toBe(true);
      expect(world.putArtifactClaim('0_0', artifact, batchId, signer, 302)).toBe(true);
      world.flushView();
      const winners = () => world.view('0_0').artifacts
        .find((candidate) => candidate.artifactId === artifact.artifactId)?.claimWinners;
      expect(winners()).toEqual([{
        batchId,
        claimedBy: signer.peerId,
        claimId: expect.any(String),
        actorId: signer.peerId,
        ts: 302,
      }]);

      world.pruneArtifactClaims('0_0', artifact.artifactId);
      world.flushView();
      expect(winners() ?? []).toEqual([]);
    } finally {
      await world.close();
    }
  });

  test('browser and Daemon share the receipt/redeem helpers while keeping their durable journal adapters', () => {
    const browser = read('src/app/townClient.ts');
    const browserWorld = read('src/state/yjsWorld.ts');
    const daemon = read('packages/daemon/src/daemon.ts');
    expect(browser).toContain('redeemOutputClaim(');
    expect(browserWorld).toContain('planOutputClaimReceipt(');
    expect(browserWorld).toContain('outputClaimReceiptKeysToPrune(');
    expect(daemon).toContain('redeemOutputClaim(');
    expect(daemon).toContain('planOutputClaimReceipt(');
    expect(daemon).toContain('outputClaimReceiptKeysToPrune(');

    expect(browser).toContain('localStorage.getItem(OUTPUT_REDEEMED_KEY)');
    expect(browser).toContain('localStorage.setItem(OUTPUT_REDEEMED_KEY');
    expect(browser).toContain('saveRedeemedOutputs(redeemedOutputBatches)');
    expect(browser).toContain('initialRedeemed: [...redeemedOutputBatches]');
    expect(daemon).toContain("opts.storage.get<string[]>('state:outputRedeemed')");
    expect(daemon).toContain("opts.storage.set('state:outputRedeemed'");
    expect(daemon).toContain('initialRedeemed: [...redeemedOutputBatches]');
  });
});
