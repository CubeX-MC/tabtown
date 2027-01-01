import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { emptyInventory } from '../packages/core/src/protocol/items';
import { EN } from '../src/i18n/en';
import { resolveCrosshairTarget } from '../src/world/crosshairTarget';
import { decideMcRmbAction } from '../src/world/controls/mouseControls';
import {
  formatDirectArtifactHint,
  getPrimaryActionLabel,
  isCustomInspectableArtifact,
  isPortalArtifact,
} from '../src/world/directActions';
import { generateSeedWorldArtifacts } from '../src/world/worldSeeds';

describe('portal_arch universal recognition across all chunks', () => {
  it('resolves portal_arch in both 0_0 and remote chunks (1_0, 0_1) to open_portal, never generic ArtifactStage', () => {
    for (const chunk of ['0_0', '1_0', '0_1'] as const) {
      const portal = generateSeedWorldArtifacts(chunk).find((a) => a.propKind === 'portal_arch');
      expect(portal, `Expected seeded portal_arch in ${chunk}`).toBeDefined();
      expect(isPortalArtifact(portal)).toBe(true);
      expect(isCustomInspectableArtifact(portal!)).toBe(false);
      expect(getPrimaryActionLabel(portal!, emptyInventory(8))).toBe('开启传送门');
      expect(
        decideMcRmbAction({
          leadingHaulId: null,
          isSeated: false,
          target: { kind: 'artifact', id: portal!.artifactId, artifact: portal!, dist: 2.8 },
          inventory: emptyInventory(8),
          hp: 100,
          hunger: 100,
          hasNearby: false,
          playerPos: { x: portal!.pos!.x, z: portal!.pos!.z + 2.8 },
          peerId: 'player_1',
        }),
      ).toEqual({ type: 'open_portal', artifactId: portal!.artifactId });
      expect(
        formatDirectArtifactHint({
          artifact: portal!,
          title: '传送门',
          inventory: emptyInventory(8),
          activeHauls: [],
          peerId: 'player_1',
        }),
      ).toContain('[右键] 开启传送门');
    }
    expect(EN['开启传送门']).toBe('Open Portal');
  });

  it('hits portal_arch when aiming straight through the glowing center vortex in 1P/3D and misses far rays', () => {
    const portal = generateSeedWorldArtifacts('0_0').find((a) => a.propKind === 'portal_arch')!;
    const px = portal.pos!.x;
    const pz = portal.pos!.z;

    // Straight through the center glowing opening (y = 1.6m)
    const centerHit = resolveCrosshairTarget({
      ray: {
        origin: { x: px, y: 1.6, z: pz + 3.2 },
        direction: { x: 0, y: 0, z: -1 },
      },
      playerPos: { x: px, y: 0, z: pz + 3.2 },
      artifacts: [portal],
      actors: [],
      crops: [],
      animals: [],
    });
    expect(centerHit?.kind).toBe('artifact');
    expect(centerHit?.id).toBe(portal.artifactId);

    // Rotated 90° portal_arch hit through its center
    const rotated = { ...portal, artifactId: 'world_1_0_portal', rot: Math.PI / 2 };
    const rotHit = resolveCrosshairTarget({
      ray: {
        origin: { x: px + 3.0, y: 1.6, z: pz },
        direction: { x: -1, y: 0, z: 0 },
      },
      playerPos: { x: px + 3.0, y: 0, z: pz },
      artifacts: [rotated],
      actors: [],
      crops: [],
      animals: [],
    });
    expect(rotHit?.kind).toBe('artifact');
    expect(rotHit?.id).toBe('world_1_0_portal');

    // Ray aiming far beside the archway misses
    const miss = resolveCrosshairTarget({
      ray: {
        origin: { x: px + 4.5, y: 1.6, z: pz + 3.2 },
        direction: { x: 0, y: 0, z: -1 },
      },
      playerPos: { x: px + 4.5, y: 0, z: pz + 3.2 },
      artifacts: [portal],
      actors: [],
      crops: [],
      animals: [],
    });
    expect(miss).toBeNull();
  });

  it('wires ArtifactStage [E] Open Portal action, ArtifactPropsLayer direct open, and PortalModal Esc/E close', () => {
    const stage = readFileSync(resolve(process.cwd(), 'src/ui/ArtifactStage.tsx'), 'utf8');
    const modal = readFileSync(resolve(process.cwd(), 'src/ui/Modal.tsx'), 'utf8');
    const portalModal = readFileSync(resolve(process.cwd(), 'src/ui/PortalModal.tsx'), 'utf8');
    const propsLayer = readFileSync(resolve(process.cwd(), 'src/world/ArtifactPropsLayer.tsx'), 'utf8');

    expect(stage).toContain('isPortalArtifact(artifact)');
    expect(stage).toContain("t('开启传送门')");
    expect(stage).toContain("patchTown({ inspectedArtifactId: null, panel: 'portal' })");
    expect(modal).toContain('panel-close-btn');
    // P1-3: the Esc badge is rendered from the single keymap source.
    expect(modal).toContain('<kbd>{keyLabel(\'cancel\')}</kbd>');
    expect(portalModal).toContain("e.code === 'KeyE' || e.code === 'Escape'");
    expect(propsLayer).toContain('isPortalArtifact(artifact)');
  });
});
