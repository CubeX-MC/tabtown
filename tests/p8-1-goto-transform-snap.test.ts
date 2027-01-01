import { describe, expect, test } from 'vitest';
import { createSigner, generateSecretKeyHex, type CoreTransformPacket } from '../packages/core/src/index';
import { createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import type { ExtendedTransportAdapter } from '../packages/daemon/src/adapters/webrtc';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';

/**
 * Issue #63: when a goto traversal ends with `pos` only a few millimeters ahead of the
 * interpolated `visualPos`, `sendTransformNow()` must snap `visualPos` onto `pos` so the
 * last published transform carries the exact destination instead of staying < 1 cm short.
 */

type Point = { x: number; y: number; z: number };
type SelfView = {
  pos: Point;
  walkingPos?: Point;
  navigation?: { targetId: string | null; destination: Point } | null;
};

// Mirrors NAV_WALK_SPEED_MPS in packages/daemon/src/daemon.ts.
const WALK_SPEED_MPS = 2.2;
// Every remote peer sees the exact goal; a sub-centimeter residual is the #63 defect.
const SNAP_DISTANCE_TOLERANCE_M = 1e-9;

describe('P8.1 daemon goto transform snap', () => {
  test('the last transform after a goto publishes the exact destination, not a sub-centimeter shortfall', async () => {
    const remote = createSigner(generateSecretKeyHex());
    const transforms: CoreTransformPacket[] = [];
    const transport = {
      kind: 'node-datachannel',
      appId: 'tabtown',
      roomId: 'p81-goto-snap',
      start: async () => {},
      stop: async () => {},
      setChunks: () => {},
      send: () => {},
      broadcast: () => {},
      onMessage: () => () => {},
      peers: () => [remote.peerId],
      peerMeta: () => ({ chunk: '0_0', interest: ['0_0'], device: 'dev' }),
      sendTransform: (packet: CoreTransformPacket) => { transforms.push(packet); },
    } as unknown as ExtendedTransportAdapter;

    // Deterministic clock: nav ticks pass explicit timestamps and transform publishes read this.
    let clock = 1_700_000_000_000;
    const citizen = await createDaemonCitizen({
      displayName: 'SnapProbe',
      chunks: ['0_0'],
      storage: createMemoryStorage(),
      transport,
      nativeStepMs: 0,
      antiEntropyMs: 0,
      now: () => clock,
    });
    await citizen.start();
    try {
      const readSelf = () => citizen.readResource('town://self') as SelfView;
      const start = readSelf();
      expect(start.pos).toMatchObject({ x: 0, z: 8 });
      expect(start.navigation).toBeUndefined();

      // A single-waypoint (straight-line) coordinate route, ~1.39 m long, stays in the open.
      const target = { x: 0.5, z: 9.3 };
      const go = await citizen.callTool('goto', { x: target.x, z: target.z });
      expect(go.ok).toBe(true);
      const goData = go.data as { walking?: boolean; path: Point[]; destination: Point };
      expect(goData.walking).toBe(true);
      expect(goData.path).toHaveLength(1);
      const destination = goData.path.at(-1)!;
      expect(destination.x).toBeCloseTo(target.x, 9);
      expect(destination.z).toBeCloseTo(target.z, 9);

      // First tick: 0.5 s budget (clamped), walks 1.1 m and leaves ~0.29 m to the destination.
      clock += 500;
      citizen.stepNavigation(clock);
      let self = readSelf();
      expect(self.navigation).toBeDefined();
      const remainingAfterFirstTick = Math.hypot(destination.x - self.pos.x, destination.z - self.pos.z);
      expect(remainingAfterFirstTick).toBeGreaterThan(0.01);

      // Second tick: walk to exactly 6 mm short of the destination and stop navigation there.
      const deltaM = 0.006;
      clock += ((remainingAfterFirstTick - deltaM) / WALK_SPEED_MPS) * 1000;
      citizen.stepNavigation(clock);
      self = readSelf();
      expect(self.navigation).toBeDefined();
      const remaining = Math.hypot(destination.x - self.pos.x, destination.z - self.pos.z);
      expect(remaining).toBeGreaterThan(0);
      expect(remaining).toBeLessThan(0.01);
      expect(remaining).toBeCloseTo(deltaM, 6);

      // Let the transform interpolator catch up to the walking position while nav is still active.
      const stand = await citizen.callTool('sit', { stand: true });
      expect(stand.ok).toBe(true);
      self = readSelf();
      expect(self.walkingPos).toBeDefined();
      expect(self.walkingPos!.x).toBeCloseTo(self.pos.x, 9);
      expect(self.walkingPos!.z).toBeCloseTo(self.pos.z, 9);
      expect(self.navigation).toBeDefined();

      // Final navigation tick lands on the destination and finishNavigation() publishes the last transform.
      clock += 50;
      citizen.stepNavigation(clock);
      const finalPacket = transforms.at(-1);
      expect(finalPacket).toBeDefined();
      expect(readSelf().navigation).toBeUndefined();
      expect(finalPacket!.anim).toBe('idle');

      const shortfall = Math.hypot(finalPacket!.pos.x - destination.x, finalPacket!.pos.z - destination.z);
      expect(shortfall).toBeLessThan(SNAP_DISTANCE_TOLERANCE_M);
      expect(finalPacket!.pos.x).toBeCloseTo(destination.x, 9);
      expect(finalPacket!.pos.z).toBeCloseTo(destination.z, 9);
    } finally {
      await citizen.stop();
    }
  });
});
