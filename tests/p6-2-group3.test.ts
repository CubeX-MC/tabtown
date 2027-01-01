import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  applyArtifactAction, claimableOutputOf, createOutputClaim, createOutputClaimCoordinator, createSigner, emptyInventory,
  generateSecretKeyHex, toClaimReceiptRecord, validateAndCreateArtifact,
  type PeerId, type SemanticArtifact,
} from '../packages/core/src/index';
import {
  SOLO_ESCAPE_DOWNED_MS, SOLO_ESCAPE_HP, SOLO_RESCUER_RADIUS_M, canSoloCrawlHome, hasNearbyRescuer, soloEscapeDropQty, soloEscapeRemainingMs,
} from '../src/app/soloEscape';
import {
  buildPlayerSnapshot, hydratePlayerState, parsePlayerSnapshot,
} from '../src/state/playerPersistence';
import { checkHaulPlacementBlocked, haulObstaclesForBuilding, haulPlacementReason } from '../src/app/haulRuntime';
import { formatHaulHudText } from '../src/ui/HaulHud';
import { useTownStore } from '../src/state/useTownStore';
import { createSharedMutationCoordinator, SHARED_MUTATION_WINDOW_MS } from '../packages/core/src/protocol/sharedResource';

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');
const PEER = 'a'.repeat(64);

describe('P0-7 solo downed escape', () => {
  it('allows crawl-home only after 60s downed with no available rescuer nearby', () => {
    const t0 = 1_000_000;
    expect(SOLO_ESCAPE_DOWNED_MS).toBe(60_000);
    expect(canSoloCrawlHome({ vitalState: 'downed', downedAt: t0, rescuersNearby: false, now: t0 + 59_999 })).toBe(false);
    expect(canSoloCrawlHome({ vitalState: 'downed', downedAt: t0, rescuersNearby: false, now: t0 + 60_000 })).toBe(true);
    // Multiplayer rescue rules unchanged: an available nearby resident blocks the solo exit.
    expect(canSoloCrawlHome({ vitalState: 'downed', downedAt: t0, rescuersNearby: true, now: t0 + 600_000 })).toBe(false);
    expect(canSoloCrawlHome({ vitalState: 'healthy', downedAt: null, rescuersNearby: false, now: t0 + 600_000 })).toBe(false);
    expect(soloEscapeRemainingMs('downed', t0, t0 + 20_000)).toBe(40_000);
    expect(soloEscapeRemainingMs('downed', null, t0)).toBe(60_000);
  });

  it('only counts living actors within the rescuer radius and ignores self / downed actors', () => {
    const self = { id: 'self', pos: { x: 0, z: 0 } };
    expect(SOLO_RESCUER_RADIUS_M).toBe(30);
    expect(hasNearbyRescuer('self', { x: 0, z: 0 }, [self])).toBe(false);
    expect(hasNearbyRescuer('self', { x: 0, z: 0 }, [{ id: 'down', vitalState: 'downed', hp: 0, pos: { x: 1, z: 0 } }])).toBe(false);
    // Ambient sprites near the plaza are not rescuers and must not block the solo exit.
    expect(hasNearbyRescuer('self', { x: 0, z: 0 }, [{ id: 'sprite-1', kind: 'sprite', pos: { x: 1, z: 0 } }])).toBe(false);
    expect(hasNearbyRescuer('self', { x: 0, z: 0 }, [{ id: 'far', vitalState: 'healthy', hp: 100, pos: { x: 31, z: 0 } }])).toBe(false);
    expect(hasNearbyRescuer('self', { x: 0, z: 0 }, [{ id: 'near', vitalState: 'healthy', hp: 100, pos: { x: 29, z: 0 } }])).toBe(true);
  });

  it('persists the downed timestamp across refreshes and keeps it across repeated saves', () => {
    const downedAt = 5_000_000;
    const inv = emptyInventory(8);
    const snapshot = buildPlayerSnapshot({
      roomId: 'main', actorId: PEER, inventory: inv, selectedSlot: 0,
      vitals: { hp: 0, hunger: 40, state: 'downed', lastUpdatedAt: downedAt, downedReason: 'starvation' },
      pos: { x: 3, y: 0, z: 4 }, chunkKey: '0_0', savedAt: downedAt + 1000,
    });
    const parsed = parsePlayerSnapshot(snapshot, 'main', PEER)!;
    expect(parsed.vitals.state).toBe('downed');
    const hydrated = hydratePlayerState(parsed, downedAt + 50_000);
    expect(hydrated.vitals.state).toBe('downed');
    expect(hydrated.vitals.downedAt).toBe(downedAt);
    // 50s after downing, 10s remain (offline time does not accelerate the rescue window).
    expect(soloEscapeRemainingMs('downed', hydrated.vitals.downedAt, downedAt + 50_000)).toBe(10_000);
    // Saving again while still downed must keep the original timestamp (not overwrite it with now).
    const town = read('src/app/townClient.ts');
    expect(town).toContain("lastUpdatedAt: s.vitalState === 'downed' && s.downedAt != null ? s.downedAt : s.lastVitalSyncAt");
    expect(town).toContain("downedAt: hydrated.vitals.state === 'downed' ? (hydrated.vitals.downedAt ?? hydrated.vitals.lastVitalSyncAt) : null");
  });

  it('crawl-home costs 25 HP, drops part of the backpack and returns to the plaza spawn', () => {
    expect(SOLO_ESCAPE_HP).toBe(25);
    expect(soloEscapeDropQty(8)).toBe(4);
    expect(soloEscapeDropQty(5)).toBe(3);
    expect(soloEscapeDropQty(1)).toBe(0);
    expect(soloEscapeDropQty(0)).toBe(0);
    const town = read('src/app/townClient.ts');
    expect(town).toContain('crawlBackToPlaza: (): string | null => {');
    expect(town).toContain('const spawn = LANDMARKS.spawn;');
    expect(town).toContain('self.hp = SOLO_ESCAPE_HP;');
    expect(town).toContain('soloEscapeDropQty(slot.qty)');
    expect(town).toContain('dropToGround(d.slot, d.at, \'drop\')');
    const hud = read('src/ui/VitalsHud.tsx');
    expect(hud).toContain("t('撑着爬回广场')");
    expect(hud).toContain('canSoloCrawlHome');
    expect(hud).toContain('town.crawlBackToPlaza()');
    expect(hud).toContain('soloEscapeRemainingMs');
    // Touch mode gets an explicit help button.
    const mobile = read('src/ui/MobileControls.tsx');
    expect(mobile).toContain("vitalState === 'downed'");
    expect(mobile).toContain("t('呼救')");
    expect(mobile).toContain('town.distressCall()');
  });
});

describe('P1-9 claim-by-receipt feedback and per-artifact coordination', () => {
  const A = createSigner(generateSecretKeyHex());
  const B = createSigner(generateSecretKeyHex());
  const mkOven = (id: string): SemanticArtifact => {
    const created = validateAndCreateArtifact({
      artifactId: id, name: `Oven ${id}`, catalogId: 'cooking_stove', parentKind: 'chunk_ground', parentId: '0_0',
      pos: { x: 1, y: 0, z: 1 }, creatorPeerId: A.peerId, stateText: 'fresh bread', accessRule: 'public', portable: false, now: 1,
    }, []);
    if (!created.ok) throw new Error(created.error);
    return { ...created.artifact, production: { output: { itemId: 'bread', qty: 1 }, lastBakedAt: 900, outputBatchId: `out:${id}:b1` } };
  };
  const withClaim = (artifact: SemanticArtifact, winner: PeerId, ts: number): SemanticArtifact => {
    const batchId = claimableOutputOf(artifact, 1_000)!.batchId;
    const claim = A.sign(toClaimReceiptRecord(artifact, createOutputClaim(winner, batchId, ts, `claim-${winner.slice(0, 4)}`)));
    // Mirrors composeArtifacts folding a claim receipt into claimWinners exactly like production sync.
    return ({ ...artifact, claimWinners: [{ batchId, claimedBy: winner, claimId: claim.payload.claimOutput!.claimId, actorId: winner, ts }] }) as SemanticArtifact;
  };

  it('tracks pending redemptions per artifactId and ignores unrelated object changes', () => {
    const a = mkOven('oven_a');
    const b = mkOven('oven_b');
    const redeemed: string[] = [];
    const timers = new Map<number, () => void>();
    let nextTimer = 1;
    const lost: Array<{ artifactId: string; batchId: string; winner: string | null }> = [];
    const coordinator = createOutputClaimCoordinator({
      selfActorId: A.peerId,
      hasPeers: () => true,
      now: () => 1_000,
      setTimer: (fn) => { const id = nextTimer++; timers.set(id, fn); return id; },
      clearTimer: (handle) => { timers.delete(handle as number); },
      onRedeem: (artifact, batchId, winner, output) => {
        const res = applyArtifactAction(artifact, emptyInventory(), 'take_output', 1_000, { actorPeerId: A.peerId, batchId });
        expect(res.ok).toBe(true);
        expect(winner.claimedBy).toBe(A.peerId);
        expect(output.itemId).toBe('bread');
        redeemed.push(batchId);
        return true;
      },
      onClaimLost: (artifact, batchId, winner) => lost.push({ artifactId: artifact.artifactId, batchId, winner: winner?.claimedBy ?? null }),
    });
    const claimedA = withClaim(a, A.peerId, 500);
    const claimedB = withClaim(b, A.peerId, 500);
    expect(coordinator.observe(claimedA)).toBe(false);
    expect(coordinator.pendingBatchId('oven_a')).toBe('out:oven_a:b1');
    expect(coordinator.observe(claimedB)).toBe(false);
    // Observing oven_b no longer cancels oven_a's pending window.
    expect(coordinator.pendingBatchId('oven_a')).toBe('out:oven_a:b1');
    expect(coordinator.pendingBatchId('oven_b')).toBe('out:oven_b:b1');
    expect(timers.size).toBe(2);
    // Unrelated artifact with no claim/output doesn't touch either pending entry.
    const unrelated = mkOven('oven_c');
    coordinator.observe({ ...unrelated, production: { ...unrelated.production, output: null, outputBatchId: undefined } });
    expect(coordinator.pendingBatchId('oven_a')).toBe('out:oven_a:b1');
    expect(coordinator.pendingBatchId('oven_b')).toBe('out:oven_b:b1');
    expect(lost).toEqual([]);
    // Re-observing the same pending batch does not schedule a duplicate timer.
    coordinator.observe(claimedA);
    expect(timers.size).toBe(2);
    // First timer redeems only oven_a.
    const [firstHandle, firstFn] = [...timers.entries()][0]!;
    timers.delete(firstHandle);
    firstFn();
    expect(redeemed).toEqual(['out:oven_a:b1']);
    expect(coordinator.pendingBatchId('oven_a')).toBeNull();
    expect(coordinator.pendingBatchId('oven_b')).toBe('out:oven_b:b1');
    // flush redeems the remaining pending artifact.
    expect(coordinator.flush()).toBe(true);
    expect(redeemed).toEqual(['out:oven_a:b1', 'out:oven_b:b1']);
    expect(coordinator.pendingBatchId()).toBeNull();
  });

  it('reports a lost claim once when an earlier receipt flips the winner, and when the batch disappears', () => {
    const a = mkOven('oven_a');
    const batchId = claimableOutputOf(a, 1_000)!.batchId;
    const lost: Array<{ batchId: string; winner: string | null }> = [];
    const redeemed: string[] = [];
    const coordinator = createOutputClaimCoordinator({
      selfActorId: A.peerId,
      hasPeers: () => true,
      now: () => 1_000,
      setTimer: () => 1,
      clearTimer: () => {},
      onRedeem: (_artifact, id) => { redeemed.push(id); return true; },
      onClaimLost: (_artifact, id, winner) => lost.push({ batchId: id, winner: winner?.claimedBy ?? null }),
    });
    const mine = withClaim(a, A.peerId, 200);
    expect(coordinator.observe(mine)).toBe(false);
    expect(coordinator.pendingBatchId('oven_a')).toBe(batchId);
    // B's earlier receipt arrives and flips the deterministic winner before the window closes.
    const theirs = withClaim(a, B.peerId, 100);
    coordinator.observe(theirs);
    expect(lost).toEqual([{ batchId, winner: B.peerId }]);
    expect(coordinator.pendingBatchId('oven_a')).toBeNull();
    // Repeated observations never spam the loser notification again.
    coordinator.observe(theirs);
    expect(lost).toHaveLength(1);
    expect(redeemed).toEqual([]);

    // Second scenario: the pending output disappears without a winning claim receipt.
    const lost2: Array<{ batchId: string; winner: string | null }> = [];
    const c2 = createOutputClaimCoordinator({
      selfActorId: A.peerId, hasPeers: () => true, now: () => 1_000,
      setTimer: () => 1, clearTimer: () => {}, onRedeem: () => true,
      onClaimLost: (_artifact, id, winner) => lost2.push({ batchId: id, winner: winner?.claimedBy ?? null }),
    });
    expect(c2.observe(mine)).toBe(false);
    c2.observe({ ...a, production: { ...a.production, output: null, outputBatchId: undefined } });
    expect(lost2).toEqual([{ batchId, winner: null }]);
    expect(c2.pendingBatchId('oven_a')).toBeNull();
  });

  it('sharedResource stays instantaneous with zero peers and delays only when peers exist', () => {
    expect(SHARED_MUTATION_WINDOW_MS).toBe(300);
    const stamp = { collection: 'containers' as const, chunk: '0_0' as const, id: 'box', actorPeerId: PEER, revision: 7 };
    const win = vi.fn();
    let timerCalls = 0;
    const solo = createSharedMutationCoordinator({
      hasPeers: () => false,
      setTimer: () => { timerCalls += 1; return 1; },
      clearTimer: () => {},
      currentRaw: () => ({ senderPeerId: PEER, payload: { revision: 7 }, __rev: 7 } as never),
    });
    // Simulate a matching winner regardless of the envelope-shape helper: a matching sender with
    // a valid-looking payload only wins when the revision helper agrees, so spy on the lose path too.
    solo.schedule(stamp, win, () => {});
    expect(timerCalls).toBe(0);
    // A peer-connected coordinator does schedule a convergence timer.
    const peer = createSharedMutationCoordinator({
      hasPeers: () => true,
      setTimer: () => { timerCalls += 1; return 1; },
      clearTimer: () => {},
      currentRaw: () => undefined,
    });
    peer.schedule(stamp, win, () => {});
    expect(timerCalls).toBe(1);
    expect(peer.pendingCount()).toBe(1);
  });

  it('checks backpack space before claiming, exposes pending UI state, and surfaces clear result toasts', () => {
    const town = read('src/app/townClient.ts');
    const claimStart = town.indexOf('const claimOutputForActor = ');
    const claimEnd = town.indexOf('const claimSelfOutput = ');
    const claimBody = town.slice(claimStart, claimEnd);
    expect(claimBody).toContain('addSlotToInventory(inventory');
    expect(claimBody.indexOf('addSlotToInventory')).toBeLessThan(claimBody.indexOf('world.putArtifactClaim'));
    expect(claimBody).toContain('pending: stillPending');
    expect(town).toContain("t('已收进背包：{0} ×{1}', label, output?.qty ?? 1)");
    expect(town).toContain("t('被 {0} 抢先了一步', winnerName)");
    expect(town).toContain('stationTakeOutput: (artifactId: string)');
    const modal = read('src/ui/StationModal.tsx');
    expect(modal).toContain('town.stationTakeOutput(artifact.artifactId)');
    expect(modal).toContain('pendingOutputClaims');
    expect(modal).toContain("t('领取中…')");
    expect(read('src/state/useTownStore.ts')).toContain('pendingOutputClaims');
  });
});

describe('P1-21 sealed ballots cannot be changed or revealed early', () => {
  it('locks options after voting, explains why, and only shows reveal during open_reveal', () => {
    const src = read('src/ui/BallotBoxSection.tsx');
    expect(src).toContain('disabled={busy || phase !== \'open_commit\' || hasMyCommit}');
    expect(src).toContain("t('已密封，不可更改')");
    expect(src).toContain("phase === 'open_reveal' && hasMyCommit && !hasMyReveal");
    expect(src.indexOf("phase === 'open_reveal' && hasMyCommit")).toBeGreaterThan(src.indexOf('<div className="row wrap">'));
    // The earliest vote wins on the wire too: a duplicate commit is rejected before touching secrets.
    const town = read('src/app/townClient.ts');
    const commitStart = town.indexOf('commitBallotVote: async');
    const commitBody = town.slice(commitStart, commitStart + 1500);
    expect(commitBody).toContain("ballotCommits.some((c) => c.pollId === pollId && c.masterId === peerId)");
    expect(commitBody).toContain("throw new Error(t('已密封，不可更改'))");
    expect(commitBody.indexOf('throw new Error')).toBeLessThan(commitBody.indexOf('tabtown-ballot-secrets'));
  });
});

describe('P1-22 haul helpers, wall panels, finish order and Esc cancel', () => {
  const base = (over: Partial<SemanticArtifact> & { artifactId: string }): SemanticArtifact => ({
    name: over.artifactId, parentKind: 'chunk_ground', parentId: '0_0', pos: { x: 0, y: 0, z: 0 },
    creatorPeerId: PEER, holderPeerId: PEER, stateText: 'idle', accessRule: 'public', portable: true,
    createdAt: Date.now(), lastMutatedAt: Date.now(), lastWitnessedAt: 0, recentWitnesses: [], historyTail: [],
    ...over,
  } as SemanticArtifact);

  it('splits walk-in buildings into wall panels with an open doorway while solid buildings stay a solid box', () => {
    const house = base({
      artifactId: 'bldg_house', buildingKind: 'house', portable: false, pos: { x: 0, y: 0, z: -4 }, rot: 0,
      physics: { massKg: 9000, durability: 3000, maxDurability: 3000, hardness: 3.8, footprintRadiusM: 3.0 },
    });
    const walls = haulObstaclesForBuilding(house);
    expect(walls.length).toBe(5); // left, right, back, door-left, door-right
    // Doorway gap: slabs on the front (+z) side leave |x| < 1 clear.
    const frontSlabs = walls.filter((w) => w.z > -2);
    expect(frontSlabs.length).toBe(2);
    for (const slab of frontSlabs) {
      expect(Math.abs(slab.x) - slab.hx).toBeGreaterThanOrEqual(1 - 1e-6);
    }
    const hall = base({
      artifactId: 'bldg_hall', buildingKind: 'hall', portable: false,
      physics: { massKg: 9000, durability: 100, maxDurability: 100, hardness: 3, footprintRadiusM: 4 },
    });
    expect(haulObstaclesForBuilding(hall).length).toBe(1);
  });

  it('fits a chair through the house doorway, blocks it at the wall, and reports the exact reason', () => {
    const house = base({
      artifactId: 'bldg_house', buildingKind: 'house', portable: false, pos: { x: 0, y: 0, z: -4 }, rot: 0,
      physics: { massKg: 9000, durability: 3000, maxDurability: 3000, hardness: 3.8, footprintRadiusM: 3.0 },
    });
    const chair = base({
      artifactId: 'chair_1', catalogId: 'chair', propKind: 'chair', name: 'Chair', portable: true,
      physics: { massKg: 12, durability: 60, maxDurability: 60, hardness: 1.2, footprintRadiusM: 0.4 },
    });
    // Centre of the doorway → not blocked, can be carried inside the house.
    expect(checkHaulPlacementBlocked(chair, 0, -1.5, 0, [house, chair])).toBe(false);
    expect(haulPlacementReason(chair, 0, -1.5, 0, [house, chair])).toBeNull();
    // Inside the room (behind the front wall) → not blocked by the building volume.
    expect(checkHaulPlacementBlocked(chair, 0, -4, 0, [house, chair])).toBe(false);
    // Against a solid wall panel (x=1.8) → blocked with a concrete human-readable reason.
    expect(checkHaulPlacementBlocked(chair, 1.8, -1.5, 0, [house, chair])).toBe(true);
    const wallReason = haulPlacementReason(chair, 1.8, -1.5, 0, [house, chair]);
    expect(wallReason).toBe('会撞到墙，换个位置放下');
  });

  it('reports constraint violations with the constraint kind', () => {
    const locked = base({
      artifactId: 'locked_bench', propKind: 'bench', name: 'Bench', portable: true,
      pos: { x: 5, y: 0, z: 0 },
      constraint: { kind: 'zone_lock', anchorPos: { x: 0, y: 0, z: 0 }, radiusM: 2, expiresAt: Date.now() + 60_000 },
      physics: { massKg: 38, durability: 80, maxDurability: 80, hardness: 1.5, footprintRadiusM: 0.9 },
    });
    expect(haulPlacementReason(locked, 5, 0, 0, [locked], { now: Date.now() })).toContain('zone_lock');
    expect(haulPlacementReason(locked, 0.5, 0, 0, [locked], { now: Date.now() })).toBeNull();
  });

  it('finishHaul validates walls/constraints before deleting the session and shares reasons with the red preview', () => {
    const town = read('src/app/townClient.ts');
    const start = town.indexOf('const finishHaul = ');
    const end = town.indexOf('const cancelHaulFn = ');
    const body = town.slice(start, end);
    expect(body.indexOf('haulPlacementReason(')).toBeLessThan(body.indexOf('hauls.delete(artifactId)'));
    expect(body.indexOf('world.putArtifact')).toBeLessThan(body.indexOf('hauls.delete(artifactId)'));
    expect(town).toContain('const blockedReason = haulPlacementReason(artifact');
    const preview = read('src/world/HaulPreview.tsx');
    expect(preview).toContain('haulPlacementReason(artifact, haul.x, haul.z, haul.rot, all');
    expect(preview).toContain('haulPlacementIssue');
    const hud = read('src/ui/HaulHud.tsx');
    expect(hud).toContain('haulPlacementIssue');
    expect(hud).toContain('haul-issue');
  });

  it('helpers see the haul bar with G release, and Esc cancels the haul back to its origin', () => {
    const helperText = formatHaulHudText({ title: '长椅', massKg: 38, deg: 0, helpers: 2, canMove: true, isCompact: false, isHelper: true });
    expect(helperText).toContain('合搬中');
    expect(helperText).toContain('[G] 松手');
    expect(formatHaulHudText({ title: '长椅', massKg: 38, deg: 0, helpers: 2, canMove: true, isCompact: true, isHelper: true })).not.toContain('[G]');
    const hud = read('src/ui/HaulHud.tsx');
    expect(hud).toContain('h.helperIds.includes(town.peerId)');
    expect(hud).toContain('const isHelper = haul.leaderId !== town.peerId;');
    expect(hud).toContain('town.cancelHaul(artifact.artifactId)');
    const town = read('src/app/townClient.ts');
    expect(town).toContain('originX: artifact.pos.x, originZ: artifact.pos.z, originRot: artifact.rot ?? 0');
    expect(town).toContain('const cancelHaulFn = (artifactId?: string): string | null => {');
    expect(town).toContain('const err = finishHaul(session.artifactId, { x: originX, z: originZ }, originRot);');
    expect(town).toContain('cancelHaul: cancelHaulFn');
    const keys = read('src/ui/HudOverlay.tsx');
    expect(keys).toContain("isActionKey('cancel', e) && myHaul");
    expect(keys).toContain('town.cancelHaul(myHaul.artifactId)');
    const interact = read('src/app/interact.ts');
    expect(interact).toContain('s.activeHauls.find((h) => h.helperIds.includes(town.peerId))');
    expect(interact).toContain('town.cancelHaul(helping.artifactId)');
    expect(useTownStore.getState().haulPlacementIssue).toBeNull();
  });
});
