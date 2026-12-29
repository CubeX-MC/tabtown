import { describe, expect, test } from 'vitest';
import {
  ballotPhaseAt,
  computeChunkMerkleRoot,
  computeCommitHash,
  createDeviceCert,
  createKeyRotation,
  createSigner,
  dedupeChronicle,
  exportChronicleJson,
  exportChronicleMarkdown,
  generateSecretKeyHex,
  hasLeadingZeroBits,
  isPowStampShape,
  powChallengeForArtifact,
  powChallengeForBallot,
  powChallengeForGenesis,
  powChallengeForVote,
  resolvePowBits,
  shouldRequireArtifactPow,
  signCheckpoint,
  solvePow,
  tallyBallot,
  verifyBallotReveal,
  verifyCheckpoint,
  verifyCrossSignedEnvelope,
  verifyDeviceCert,
  verifyKeyRotation,
  verifyPow,
  type BallotPoll,
  type CrossSignedEnvelope,
} from '../packages/core/src/index';
import { exportEncryptedIdentity, importEncryptedIdentity } from '../src/crypto/backup';
import { createIdentity } from '../src/crypto/identity';
import { acquireTabLease, isGuestUrlParam } from '../src/crypto/tabLease';
import { buildChronicleEntries, filterChronicle } from '../src/state/chronicle';

describe('TabTown Protocol Hardening', () => {
  test('cross-signed DeviceCert, expiry rejection, KeyRotation, and encrypted identity backup round-trip', async () => {
    const master = createSigner(generateSecretKeyHex());
    const device = createSigner(generateSecretKeyHex());
    const rogue = createSigner(generateSecretKeyHex());
    const now = 1_700_000_000_000;

    const cert = createDeviceCert(master, device.peerId, 'laptop-chrome', 60_000, now);
    expect(verifyDeviceCert(cert, now + 1000)).toEqual({ ok: true, masterId: master.peerId, devicePub: device.peerId });
    expect(verifyDeviceCert(cert, now + 120_000)).toEqual({ ok: false, reason: 'expired' });
    expect(verifyDeviceCert(cert, now - 10 * 60_000)).toEqual({ ok: false, reason: 'not_yet_valid' });
    expect(verifyDeviceCert({ ...cert, deviceLabel: 'tampered' }, now + 1000)).toEqual({ ok: false, reason: 'bad_signature' });

    // Cross-signed envelope attributes ownership to masterPub
    const delegatedEnv: CrossSignedEnvelope = { ...device.sign({ type: 'hello' }), deviceCert: cert };
    expect(verifyCrossSignedEnvelope(delegatedEnv, now + 1000)).toEqual({
      ok: true,
      masterId: master.peerId,
      isDelegated: true,
    });
    // Legacy direct envelope remains 100% compatible
    const legacyEnv = master.sign({ type: 'hello' });
    expect(verifyCrossSignedEnvelope(legacyEnv, now + 1000)).toEqual({
      ok: true,
      masterId: master.peerId,
      isDelegated: false,
    });
    // Wrong device key cannot reuse someone else's DeviceCert
    const spoofEnv: CrossSignedEnvelope = { ...rogue.sign({ type: 'hello' }), deviceCert: cert };
    expect(verifyCrossSignedEnvelope(spoofEnv, now + 1000)).toMatchObject({ ok: false, reason: 'cert_device_mismatch' });

    // Mutually cross-signed master KeyRotation
    const nextMaster = createSigner(generateSecretKeyHex());
    const rot = createKeyRotation(master, nextMaster, now);
    expect(verifyKeyRotation(rot)).toEqual({ ok: true });
    expect(verifyKeyRotation({ ...rot, newMasterSig: rot.oldMasterSig })).toEqual({ ok: false, reason: 'bad_new_sig' });

    // Encrypted backup round-trip (PBKDF2 + AES-GCM)
    const id = createIdentity();
    const backup = await exportEncryptedIdentity(id, 'cozy-town-2026');
    const restored = await importEncryptedIdentity(backup, 'cozy-town-2026');
    expect(restored.peerId).toBe(id.peerId);
    expect(restored.displayName).toBe(id.displayName);
    await expect(importEncryptedIdentity(backup, 'wrong-pass')).rejects.toThrow();

    expect(isGuestUrlParam('?guest=1')).toBe(true);
    expect(isGuestUrlParam('?room=abc')).toBe(false);

    // Multi-tab lease with local BroadcastChannel mock
    const listeners = new Map<string, Set<(ev: { data: unknown }) => void>>();
    class MockBC {
      name: string;
      constructor(name: string) { this.name = name; }
      addEventListener(_t: string, fn: (ev: { data: unknown }) => void) {
        if (!listeners.has(this.name)) listeners.set(this.name, new Set());
        listeners.get(this.name)!.add(fn);
      }
      removeEventListener(_t: string, fn: (ev: { data: unknown }) => void) {
        listeners.get(this.name)?.delete(fn);
      }
      postMessage(data: unknown) {
        for (const fn of listeners.get(this.name) ?? []) fn({ data });
      }
      close() { listeners.get(this.name)?.clear(); }
    }
    const prevBc = (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel;
    (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel = MockBC;
    try {
      const first = await acquireTabLease({ masterId: id.peerId, probeMs: 20 });
      expect(first.conflict).toBe(false);
      expect(first.handle.isHolder).toBe(true);

      let takenOver = false;
      const second = await acquireTabLease({ masterId: id.peerId, probeMs: 20, onTakenOver: () => { takenOver = true; } });
      second.handle.takeOver();
      expect(second.handle.isHolder).toBe(true);
      expect(takenOver).toBe(false);
      second.handle.release();
      second.handle.close();
      first.handle.close();
    } finally {
      (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel = prevBc;
    }
  });

  test('Commit-Reveal ballot verifies hashes, rejects tampered reveals, and tallies deterministically', async () => {
    const alice = createSigner(generateSecretKeyHex());
    const bob = createSigner(generateSecretKeyHex());
    const mallory = createSigner(generateSecretKeyHex());
    const t0 = 1_700_000_000_000;
    const poll: BallotPoll = {
      pollId: 'poll-lantern-1',
      question: 'Evening festival theme?',
      options: ['Lanterns', 'Acoustic Night'],
      creatorMasterId: alice.peerId,
      createdAt: t0,
      commitDeadline: t0 + 60_000,
      revealDeadline: t0 + 120_000,
    };

    expect(ballotPhaseAt(poll, t0 + 1000)).toBe('open_commit');
    expect(ballotPhaseAt(poll, t0 + 70_000)).toBe('open_reveal');
    expect(ballotPhaseAt(poll, t0 + 130_000)).toBe('tallied');

    const aliceCommit = {
      pollId: poll.pollId,
      masterId: alice.peerId,
      commitHash: await computeCommitHash(poll.pollId, alice.peerId, 0, 'salt-alice-12345'),
      ts: t0 + 5_000,
    };
    const bobCommit = {
      pollId: poll.pollId,
      masterId: bob.peerId,
      commitHash: await computeCommitHash(poll.pollId, bob.peerId, 0, 'salt-bob-12345'),
      ts: t0 + 6_000,
    };
    const malloryCommit = {
      pollId: poll.pollId,
      masterId: mallory.peerId,
      commitHash: await computeCommitHash(poll.pollId, mallory.peerId, 0, 'salt-mallory-123'),
      ts: t0 + 7_000,
    };

    // During open_commit, choices stay hidden
    const sealedOnly = await tallyBallot(poll, [aliceCommit, bobCommit, malloryCommit], [], t0 + 10_000);
    expect(sealedOnly.sealedCount).toBe(3);
    expect(sealedOnly.revealedCount).toBe(0);
    expect(sealedOnly.counts).toEqual([0, 0]);

    const aliceReveal = { pollId: poll.pollId, masterId: alice.peerId, choice: 0, salt: 'salt-alice-12345', ts: t0 + 70_000 };
    const bobReveal = { pollId: poll.pollId, masterId: bob.peerId, choice: 0, salt: 'salt-bob-12345', ts: t0 + 71_000 };
    const malloryTampered = { pollId: poll.pollId, masterId: mallory.peerId, choice: 1, salt: 'salt-mallory-123', ts: t0 + 72_000 };

    expect(await verifyBallotReveal(aliceCommit, aliceReveal)).toBe(true);
    expect(await verifyBallotReveal(malloryCommit, malloryTampered)).toBe(false);

    const finalTally = await tallyBallot(
      poll,
      [aliceCommit, bobCommit, malloryCommit],
      [aliceReveal, bobReveal, malloryTampered],
      t0 + 130_000,
    );
    expect(finalTally).toMatchObject({
      phase: 'tallied',
      sealedCount: 3,
      revealedCount: 2,
      rejectedCount: 1,
      counts: [2, 0],
      winners: [0],
    });
  });

  test('Hashcash PoW solves, verifies, rejects insufficient bits, and enforces artifact burst quota', async () => {
    expect(hasLeadingZeroBits(new Uint8Array([0x00, 0x0f]), 12)).toBe(true);
    expect(hasLeadingZeroBits(new Uint8Array([0x00, 0x10]), 12)).toBe(false);

    const challenge = powChallengeForGenesis('a'.repeat(64));
    expect(powChallengeForBallot('p1', 'a'.repeat(64))).toContain('p1');
    expect(powChallengeForVote('p1', 'a'.repeat(64))).toContain('vote');
    expect(powChallengeForArtifact('art1', 'a'.repeat(64))).toContain('art1');

    const stamp = await solvePow(challenge, 4, { yieldEvery: 16 });
    expect(isPowStampShape(stamp)).toBe(true);
    expect(await verifyPow(challenge, stamp.nonce, 4)).toBe(true);
    expect(await verifyPow(challenge, stamp.nonce, 24)).toBe(false);
    expect(await verifyPow('other', stamp.nonce, 4)).toBe(false);
    expect(resolvePowBits(6)).toBe(6);

    const now = 1_000_000;
    expect(shouldRequireArtifactPow([now - 1000, now - 2000], now)).toBe(false);
    expect(shouldRequireArtifactPow([now - 1000, now - 2000, now - 3000], now)).toBe(true);
    expect(shouldRequireArtifactPow([now - 400_000, now - 400_000, now - 400_000], now)).toBe(false);
  });

  test('Merkle chunk checkpoint is deterministic, detects single-field tampering, and verifies co-signatures', async () => {
    const alice = createSigner(generateSecretKeyHex());
    const bob = createSigner(generateSecretKeyHex());
    const snapshot = {
      chunkKey: '0_0' as const,
      artifacts: [
        { artifactId: 'a2', stateText: 'Brewing', holderPeerId: bob.peerId, lastMutatedAt: 2 },
        { artifactId: 'a1', stateText: 'Idle', holderPeerId: alice.peerId, lastMutatedAt: 1 },
      ],
      props: [],
      containers: [],
    };
    const rootA = await computeChunkMerkleRoot(snapshot);
    const rootB = await computeChunkMerkleRoot({
      ...snapshot,
      artifacts: [...snapshot.artifacts].reverse(),
    });
    expect(rootA).toEqual(rootB);

    const tamperedRoot = await computeChunkMerkleRoot({
      ...snapshot,
      artifacts: [
        { artifactId: 'a2', stateText: 'Steaming', holderPeerId: bob.peerId, lastMutatedAt: 2 },
        { artifactId: 'a1', stateText: 'Idle', holderPeerId: alice.peerId, lastMutatedAt: 1 },
      ],
    });
    expect(tamperedRoot.merkleRoot).not.toBe(rootA.merkleRoot);

    let cp = signCheckpoint(alice, {
      chunkKey: '0_0',
      epoch: 1,
      timestamp: 1000,
      merkleRoot: rootA.merkleRoot,
      itemCount: rootA.itemCount,
      signatures: {},
    });
    cp = signCheckpoint(bob, cp);
    expect(verifyCheckpoint(cp, rootA.merkleRoot)).toEqual({
      ok: true,
      validSigners: [alice.peerId, bob.peerId],
      invalidSigners: [],
      diverged: false,
    });
    expect(verifyCheckpoint(cp, tamperedRoot.merkleRoot)).toMatchObject({ ok: false, diverged: true });
  });

  test('Read-only Chronicle deduplicates entries, filters categories, and exports Markdown & JSON', () => {
    const entries = buildChronicleEntries({
      artifacts: [
        { artifactId: 'a1', name: 'Ballot Box', catalogId: 'ballot_box', parentKind: 'chunk_ground', parentId: '0_0', creatorPeerId: 'a'.repeat(64), holderPeerId: 'a'.repeat(64), stateText: 'Open vote', accessRule: 'public', portable: false, createdAt: 1000, lastMutatedAt: 2000, lastWitnessedAt: 2000, recentWitnesses: [], historyTail: [] },
        { artifactId: 'a2', name: 'Lantern', parentKind: 'chunk_ground', parentId: '0_0', creatorPeerId: 'a'.repeat(64), holderPeerId: 'a'.repeat(64), stateText: '', accessRule: 'public', portable: true, createdAt: 3000, lastMutatedAt: 0, lastWitnessedAt: 3000, recentWitnesses: [], historyTail: [] },
      ],
      props: [{ id: 'p1', prefabId: 'bench', pos: { x: 1, y: 0, z: 1 }, rotY: 0, colorHex: '#fff', creatorPeerId: 'a'.repeat(64), createdAt: 5000, label: 'Oak Bench' }],
      worldLog: [{ id: 'l1', text: 'Welcome!', authorPeerId: 'a'.repeat(64), createdAt: 6000 }],
      incidents: [{ id: 'i1', kind: 'strike', perpetratorPeerId: 'a'.repeat(64), targetId: 'b', chunk: '0_0', pos: { x: 0, y: 0, z: 0 }, eventSeq: 1, eventSignature: '0'.repeat(128), detail: 'dmg=25', ts: 6500 }],
      ballots: [{ poll: { pollId: 'pl1', question: 'Tea?', options: ['Green', 'Oolong'], creatorMasterId: 'a'.repeat(64), createdAt: 4000, commitDeadline: 5000, revealDeadline: 6000 }, tally: { pollId: 'pl1', phase: 'tallied', sealedCount: 1, revealedCount: 1, rejectedCount: 0, counts: [1, 0], winners: [0] } }],
      checkpoints: [{ chunkKey: '0_0', epoch: 1, timestamp: 7000, merkleRoot: 'f'.repeat(64), itemCount: 2, signatures: { ['a'.repeat(64)]: '0'.repeat(128) } }],
    });
    const deduped = dedupeChronicle([...entries, entries[0]!]);
    expect(deduped).toHaveLength(entries.length);
    expect(filterChronicle(deduped, 'checkpoints')).toHaveLength(1);
    expect(filterChronicle(deduped, 'all')).toHaveLength(deduped.length);

    const json = JSON.parse(exportChronicleJson(deduped, { chunk: '0_0', room: 'demo' }));
    expect(json).toMatchObject({ format: 'tabtown-chronicle-v1', readOnly: true, count: deduped.length });
    const md = exportChronicleMarkdown(deduped, { chunk: '0_0', room: 'demo' });
    expect(md).toContain('# TabTown Chronicle');
    expect(md).toContain('Checkpoints');
  });
});
