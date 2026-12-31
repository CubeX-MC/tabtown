import { describe, expect, test } from 'vitest';
import { createLoopbackBus } from '../packages/daemon/src/adapters/transport';
import { createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';
import { createSigner, generateSecretKeyHex } from '../packages/core/src/index';

type SelfView = {
  pos: { x: number; z: number };
  walkingPos?: { x: number; z: number };
  navigation?: { targetId: string | null; destination: { x: number; z: number } };
};

describe('daemon interpolated goto traversal', () => {
  test('walks waypoints incrementally, replans around new obstacles, and stops on target destruction', async () => {
    const bus = createLoopbackBus();
    const secret = generateSecretKeyHex();
    const peer = createSigner(secret).peerId;
    const citizen = await createDaemonCitizen({
      secretKeyHex: secret, displayName: '步行者', chunks: ['0_0'], storage: createMemoryStorage(),
      transport: bus.connect(peer), nativeStepMs: 0, antiEntropyMs: 0,
    });
    await citizen.start();
    try {
      const start = citizen.readResource('town://self') as SelfView;
      const target = { x: 0, z: 22 };
      const go = await citizen.callTool('goto', { target: '坐标点', x: target.x, z: target.z });
      // Coordinates goto with an arbitrary label is not_found; use {x,z} only.
      expect(go.ok).toBe(false);
      const walk = await citizen.callTool('goto', { x: target.x, z: target.z });
      expect(walk.ok).toBe(true);
      expect((walk.data as { walking?: boolean }).walking).toBe(true);
      // Starts at the current position instead of teleporting.
      const afterStart = citizen.readResource('town://self') as SelfView;
      expect(afterStart.pos.x).toBeCloseTo(start.pos.x);
      expect(afterStart.pos.z).toBeCloseTo(start.pos.z);
      expect(afterStart.navigation?.destination).toMatchObject(target);
      expect(afterStart.walkingPos).toBeDefined();

      let clock = Date.now();
      const step = () => { clock += 200; citizen.stepNavigation(clock); return citizen.readResource('town://self') as SelfView; };
      const midway = step();
      expect(Math.hypot(midway.pos.x - start.pos.x, midway.pos.z - start.pos.z)).toBeGreaterThan(0.05);
      expect(Math.hypot(midway.pos.x - target.x, midway.pos.z - target.z)).toBeGreaterThan(1);

      // Build an obstacle on the remaining straight corridor while mid-route.
      const obstacleX = (start.pos.x + target.x) / 2;
      const obstacleZ = (midway.pos.z + target.z) / 2;
      const obstacle = await citizen.callTool('create_artifact', {
        name: '路障桌', catalogId: 'party_table', parentKind: 'chunk_ground', parentId: '0_0',
        pos: { x: obstacleX, y: 0, z: obstacleZ }, stateText: 'table', accessRule: 'public',
      });
      expect(obstacle.ok).toBe(true);

      let arrived = false;
      for (let i = 0; i < 200; i += 1) {
        const selfView = step();
        // Never cut through the newly built dynamic obstacle.
        const insideTable = Math.abs(selfView.pos.x - obstacleX) < 0.95 && Math.abs(selfView.pos.z - obstacleZ) < 0.5;
        expect(insideTable).toBe(false);
        if (!selfView.navigation) { arrived = true; break; }
      }
      expect(arrived).toBe(true);
      const done = citizen.readResource('town://self') as SelfView;
      expect(Math.hypot(done.pos.x - target.x, done.pos.z - target.z)).toBeLessThan(0.1);
      expect((citizen.readResource('town://perception') as { lastActionResult?: string }).lastActionResult).toContain('OK: arrived at');

      // Landmark goto interrupted by a destruction tombstone mid-flight.
      const built = await citizen.callTool('create_artifact', {
        name: '终点亭', catalogId: 'party_table', parentKind: 'chunk_ground', parentId: '0_0',
        pos: { x: -18, y: 0, z: 0 }, stateText: 'quiet tea table', accessRule: 'public',
      });
      expect(built.ok).toBe(true);
      const lmId = (built.data as { artifactId: string }).artifactId;
      const toLandmark = await citizen.callTool('goto', { target: lmId });
      expect(toLandmark.ok).toBe(true);
      expect((toLandmark.data as { walking?: boolean }).walking).toBe(true);
      const beforeDestruction = step();
      expect(beforeDestruction.navigation?.targetId).toBe(lmId);
      const removed = await citizen.callTool('remove_artifact', { artifactId: lmId });
      expect(removed.ok).toBe(true);
      const afterDestruction = citizen.readResource('town://self') as SelfView;
      expect(afterDestruction.navigation).toBeUndefined();
      const stoppedAt = afterDestruction.pos;
      clock += 2_000;
      citizen.stepNavigation(clock);
      expect((citizen.readResource('town://self') as SelfView).pos).toEqual(stoppedAt);

      // A subsequent explicit goto reports the tombstone with ruin coordinates.
      const dead = await citizen.callTool('goto', { target: lmId });
      expect(dead.ok).toBe(false);
      expect(dead.error).toBe('target_destroyed');
      expect(dead.data).toMatchObject({ status: 'target_destroyed', targetId: lmId, ruin_pos: { x: -18, z: 0 } });
    } finally {
      await citizen.stop();
    }
  });
});
