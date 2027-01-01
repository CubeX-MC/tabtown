import { resolveArtifactCollider } from '../../packages/core/src/protocol/collision';
import { resolveArtifactPhysics } from '../../packages/core/src/protocol/physics';
import type { SemanticArtifact } from '../types/protocol';

export type WearTier = 0 | 1 | 2;

/** Shared three-tier wear palette used by every artifact renderer. */
export const ARTIFACT_WEAR_COLORS: Readonly<Record<WearTier, string>> = {
  0: '#ffffff',
  1: '#c8b8a4',
  2: '#6a5848',
};

/** 0 = full health, 1 = worn, 2 = critical (thresholds shared across layers). */
export const wearTierFor = (durability: number, maxDurability: number): WearTier => {
  const max = Number.isFinite(maxDurability) && maxDurability > 0 ? maxDurability : 1;
  const ratio = (Number.isFinite(durability) ? durability : max) / max;
  return ratio < 0.35 ? 2 : ratio < 0.7 ? 1 : 0;
};

export const wearTierForArtifact = (artifact: SemanticArtifact): WearTier => {
  const physics = resolveArtifactPhysics(artifact);
  return wearTierFor(physics.durability, physics.maxDurability);
};

export const wearColorFor = (tier: WearTier): string => ARTIFACT_WEAR_COLORS[tier];

export interface SelectionRingSpec {
  innerRadius: number;
  outerRadius: number;
  color: string;
  opacity: number;
  y: number;
}

/** Shared selection / hover ring language for buildings, props and special artifacts. */
export const selectionRingFor = (radius: number, selected: boolean, hovered = false): SelectionRingSpec | null => {
  if (!selected && !hovered) return null;
  const r = Math.max(0.24, Number.isFinite(radius) ? radius : 0.7);
  return {
    innerRadius: Math.max(0.2, r * 0.92),
    outerRadius: Math.max(0.28, r * 1.08),
    color: selected ? '#ffd26a' : '#fff8e8',
    opacity: selected ? 0.85 : 0.6,
    y: 0.03,
  };
};

export const ARTIFACT_LABEL_LIFT_M = 0.3;

/** Collision height used as the single label anchor, independent of visual layer. */
export const artifactColliderHeight = (artifact: SemanticArtifact): number => {
  const collider = resolveArtifactCollider(artifact);
  if (!collider.solid) return 0.8;
  if (collider.shape === 'multi') return Math.max(1, ...collider.parts.map((part) => part.height));
  return collider.height;
};

export const artifactLabelHeight = (artifact: SemanticArtifact): number =>
  artifactColliderHeight(artifact) + ARTIFACT_LABEL_LIFT_M;

/**
 * Deterministic label heights for prefab rows: P3-1 unifies every anchor to
 * `collider height + 0.3 m` (same rule as `artifactLabelHeight`). Values are
 * pinned to the core collider table in `protocol/collision.ts`; the test suite
 * asserts they stay in sync for every prefab in `PREFABS`.
 */
export const PREFAB_LABEL_HEIGHT: Partial<Record<string, number>> = {
  bench: 1.15,
  lamp: 3.7,
  tree: 1.4,
  signpost: 2.15,
  stall: 2.9,
  cube_block: 1.3,
  lighthouse: 6.5,
  knowledge_pavilion: 4.1,
  portal_gate: 3.5,
  sculpture: 3.1,
  native_cradle: 3.1,
};

export const labelHeightForPrefab = (prefabId: string): number => PREFAB_LABEL_HEIGHT[prefabId] ?? 1.9;

/** Shared shadow policy: fences and tiny loose relics do not cast, everything grounded does. */
export const artifactShadowRule = (artifact: Pick<SemanticArtifact, 'propKind' | 'relic'>, opts: { small?: boolean } = {}): { castShadow: boolean; receiveShadow: boolean } => ({
  castShadow: artifact.propKind !== 'fence' && !opts.small && !artifact.relic,
  receiveShadow: true,
});
