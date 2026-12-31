import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import * as THREE from 'three';
import { createSenses } from '../src/agent/senses';
import { actors, createActor } from '../src/state/actors';
import { useTownStore } from '../src/state/useTownStore';
import { chunkAt } from '../src/types/world';
import type { SemanticArtifact } from '../packages/core/src/protocol/v2_1';

const read = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

const PEER = 'b'.repeat(64);

const artifact = (artifactId: string, x: number, z: number, extra: Partial<SemanticArtifact> = {}): SemanticArtifact => ({
  artifactId,
  name: artifactId,
  parentKind: 'chunk_ground',
  parentId: chunkAt({ x, z }),
  pos: { x, y: 0, z },
  creatorPeerId: PEER,
  holderPeerId: PEER,
  stateText: '',
  accessRule: 'public',
  portable: false,
  createdAt: 1,
  lastMutatedAt: 1,
  lastWitnessedAt: 1,
  recentWitnesses: [],
  historyTail: [],
  ...extra,
});

describe('P3 boundary audit: obstacle invalidation guards', () => {
  test('haul helper membership changes are immutable so the hauls Map invalidates nav obstacles', () => {
    const src = read('src/app/townClient.ts');
    // assist (local), finish (non-leader), assist_haul (remote) and leave_haul (remote) must not mutate helperIds in place,
    // otherwise prev.helperIds.join() === value.helperIds.join() and markChunkObstaclesDirty() is skipped.
    expect(src).not.toMatch(/session\.helperIds\.push\(/);
    expect(src).not.toMatch(/session\.helperIds\s*=/);
    expect(src).toContain('helperIds: [...session.helperIds, helperId]');
    expect(src).toContain('helperIds: [...session.helperIds, env.senderPeerId]');
    expect(src).toContain('prev.helperIds.join() !== value.helperIds.join()');
  });

  test('collider-affecting store slices and hauls trigger markChunkObstaclesDirty automatically', () => {
    const src = read('src/app/townClient.ts');
    expect(src).toMatch(/state\.artifacts !== prev\.artifacts \|\| state\.containers !== prev\.containers \|\| state\.plots !== prev\.plots/);
    expect(src).toContain('markChunkObstaclesDirty();');
    expect(src).toContain('markChunkObstaclesDirty(aoi.current())');
  });
});

describe('P3 boundary audit: senses spatial index stays in sync', () => {
  test('follows haul/move coords, drops dismantled and unloaded (removed-from-array) artifacts', () => {
    const actor = createActor({
      id: `${PEER.slice(0, 24)}:self`,
      ownerPeerId: PEER,
      kind: 'agent',
      name: 'Auditor',
      avatarSeed: 1,
      pos: { x: 0, y: 0, z: 0 },
    }, false);
    actors.set(actor.id, actor);
    const near = artifact('near', 5, 0);
    const far = artifact('far', 30, 0);
    const hauled = artifact('hauled', 60, 0);
    useTownStore.setState({
      props: [],
      notes: [],
      knowledge: [],
      plots: {},
      artifacts: [near, far, hauled],
      activeHauls: [{
        artifactId: 'hauled', leaderId: PEER, helperIds: [], x: 3, z: 0, rot: 0, strain01: 0, speedMultiplier: 1, canMove: true,
        totalForce: 0, loadRatio: 0, massKg: 1, hungerDrainPerMin: 0,
      } as never],
    });
    const senses = createSenses({
      peerId: PEER,
      zone: { clock: { seconds: () => 0, weather: () => 'sunny' } } as never,
      chunk: () => '0_0',
      isHidden: () => false,
      isHushed: () => false,
    });
    const perceive = () => senses.perceive(
      { actor, persona: 'p', home: { x: 0, z: 0 }, isMoving: false, activity: 'idle' },
      senses.survey(),
    );
    try {
      // Hauled artifact is included via its live haul overlay even though its stored pos is 60m away.
      let ids = (perceive().artifacts ?? []).map((a) => a.artifactId);
      expect(ids).toContain('near');
      expect(ids).toContain('hauled');
      expect(ids).not.toContain('far');

      // Haul finish: stored position changes (array replaced) -> brief reports the new x.
      const movedNear = { ...near, pos: { x: 8, y: 0, z: 0 } };
      useTownStore.setState({ artifacts: [movedNear, far, hauled], activeHauls: [] });
      const afterMove = (perceive().artifacts ?? []).find((a) => a.artifactId === 'near');
      expect(afterMove?.x).toBe(8);
      ids = (perceive().artifacts ?? []).map((a) => a.artifactId);
      expect(ids).not.toContain('hauled'); // haul overlay gone; stored pos is > 22m

      // Dismantled artifact disappears from the grid and the brief list.
      useTownStore.setState({ artifacts: [{ ...movedNear, dismantled: true }, far] });
      expect((perceive().artifacts ?? []).map((a) => a.artifactId)).not.toContain('near');

      // Chunk unload / removal from the window array leaves no ghost entry.
      useTownStore.setState({ artifacts: [] });
      expect(perceive().artifacts).toEqual([]);
    } finally {
      actors.delete(actor.id);
      useTownStore.setState({ artifacts: [], activeHauls: [] });
    }
  });
});

describe('P3 boundary audit: geometry ownership', () => {
  test('BuildingMesh owns clones of cached building geometry and disposes them itself', () => {
    const src = read('src/world/BuildingsLayer.tsx');
    expect(src).toContain('built.solid.clone()');
    expect(src).toContain('useEffect(() => () => { geo?.solid.dispose(); geo?.glow?.dispose(); }, [geo]);');
    expect(src).toContain('built.solid.dispose();');
  });

  test('disposing a cached geometry does not corrupt a clone already taken for a mounted mesh', () => {
    const cached = new THREE.BoxGeometry(1, 1, 1);
    const clone = cached.clone();
    cached.dispose();
    expect(clone.getAttribute('position').count).toBeGreaterThan(0);
    const copy = clone.clone();
    expect(copy.getAttribute('position').count).toBe(clone.getAttribute('position').count);
    clone.dispose();
    copy.dispose();
  });
});
