import type { SemanticArtifact } from './v2_1.js';

/**
 * Pure, zero-DOM shape-aware collision volumes for SemanticArtifacts.
 * Supports non-solid loose items, circles, Oriented Bounding Boxes (OBB),
 * and composite pass-through archways (`multi`), plus MTV slide resolution.
 */
export type ArtifactColliderPart =
  | { shape: 'circle'; ox: number; oz: number; radius: number; height: number }
  | { shape: 'obb'; ox: number; oz: number; halfW: number; halfD: number; height: number; rot: number };

export type ArtifactCollider =
  | { solid: false }
  | { solid: true; shape: 'circle'; radius: number; height: number }
  | { solid: true; shape: 'obb'; halfW: number; halfD: number; height: number; rot: number }
  | { solid: true; shape: 'multi'; parts: ArtifactColliderPart[] };

export interface PlacedCollider {
  artifactId: string;
  x: number;
  z: number;
  rot: number;
  collider: ArtifactCollider;
}

export interface MtvHit {
  x: number;
  z: number;
  hit: boolean;
}

const DEFAULT_FALLBACK_HEIGHT = 1.1;

const rotateOffset = (ox: number, oz: number, rot: number): [number, number] => {
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  return [ox * c + oz * s, -ox * s + oz * c];
};

/**
 * Deterministic collider specification for every SemanticArtifact.
 * Tiny loose items (<= 5 kg relics / portable drops) and destroyed/dismantled items are non-solid.
 */
export const resolveArtifactCollider = (artifact: SemanticArtifact): ArtifactCollider => {
  if (artifact.dismantled) return { solid: false };
  if (artifact.parentKind !== 'chunk_ground' || !artifact.pos) return { solid: false };
  const dur = artifact.physics?.durability;
  if (dur !== undefined && dur <= 0) return { solid: false };
  const mass = artifact.physics?.massKg;
  if (artifact.relic || (artifact.portable && (mass === undefined || mass <= 5))) {
    return { solid: false };
  }
  if (mass !== undefined && mass <= 5 && !artifact.buildingKind && !artifact.propKind && !artifact.station) {
    return { solid: false };
  }

  const rot = Number.isFinite(artifact.rot) ? (artifact.rot as number) : 0;
  const key = artifact.buildingKind ?? artifact.propKind ?? artifact.station?.kind ?? artifact.catalogId ?? '';
  const radius = artifact.physics?.footprintRadiusM ?? 0.7;

  // Composite pass-through archways: solid left/right pillars, open center!
  if (key === 'portal_arch' || key === 'portal' || key === 'portal_gate') {
    return {
      solid: true,
      shape: 'multi',
      parts: [
        { shape: 'obb', ox: -1.7, oz: 0, halfW: 0.47, halfD: 0.47, height: 3.2, rot: 0 },
        { shape: 'obb', ox: 1.7, oz: 0, halfW: 0.47, halfD: 0.47, height: 3.2, rot: 0 },
      ],
    };
  }

  switch (key) {
    case 'fountain':
      return { solid: true, shape: 'circle', radius: 3.6, height: 2.9 };
    case 'lamp':
    case 'street_lamp':
      return { solid: true, shape: 'circle', radius: 0.28, height: 3.4 };
    case 'campfire_hearth':
      return { solid: true, shape: 'circle', radius: 0.65, height: 0.6 };
    case 'lantern':
      return { solid: true, shape: 'circle', radius: 0.3, height: 0.8 };
    case 'statue':
    case 'sculpture':
    case 'native_cradle':
      return { solid: true, shape: 'circle', radius: 0.85, height: 2.8 };
    case 'lighthouse':
      return { solid: true, shape: 'circle', radius: 1.45, height: 6.2 };
    case 'knowledge_pavilion':
      return { solid: true, shape: 'circle', radius: 1.75, height: 3.8 };
    case 'bell':
      return { solid: true, shape: 'circle', radius: 1.45, height: 4.5 };
    case 'chair':
    case 'stool':
      return { solid: true, shape: 'circle', radius: 0.32, height: 0.55 };
    case 'bench':
      return { solid: true, shape: 'obb', halfW: 0.95, halfD: 0.38, height: 0.85, rot };
    case 'table':
    case 'party_table':
      return { solid: true, shape: 'obb', halfW: 1.0, halfD: 0.55, height: 0.8, rot };
    case 'upright_piano':
    case 'piano':
      return { solid: true, shape: 'obb', halfW: 0.82, halfD: 0.4, height: 1.25, rot };
    case 'bookshelf':
    case 'library_bookshelf':
      return { solid: true, shape: 'obb', halfW: 0.72, halfD: 0.28, height: 1.6, rot };
    case 'lectern':
      return { solid: true, shape: 'obb', halfW: 0.42, halfD: 0.32, height: 1.1, rot };
    case 'gramophone':
      return { solid: true, shape: 'obb', halfW: 0.48, halfD: 0.42, height: 1.25, rot };
    case 'cooking_stove':
    case 'smelter':
      return { solid: true, shape: 'obb', halfW: 0.55, halfD: 0.48, height: 1.0, rot };
    case 'craft_workbench':
    case 'workbench':
      return { solid: true, shape: 'obb', halfW: 0.85, halfD: 0.48, height: 0.92, rot };
    case 'archive_desk':
      return { solid: true, shape: 'obb', halfW: 0.8, halfD: 0.46, height: 1.0, rot };
    case 'journal_desk':
      return { solid: true, shape: 'obb', halfW: 0.65, halfD: 0.4, height: 0.85, rot };
    case 'cafe_counter':
      return { solid: true, shape: 'obb', halfW: 1.1, halfD: 0.42, height: 1.05, rot };
    case 'icebox_cooler':
      return { solid: true, shape: 'obb', halfW: 0.48, halfD: 0.42, height: 1.35, rot };
    case 'market_display':
      return { solid: true, shape: 'obb', halfW: 0.95, halfD: 0.48, height: 1.1, rot };
    case 'stall':
    case 'turing_stall':
      return { solid: true, shape: 'obb', halfW: 1.3, halfD: 0.6, height: 2.6, rot };
    case 'board':
      return { solid: true, shape: 'obb', halfW: 1.55, halfD: 0.32, height: 2.6, rot };
    case 'public_chalkboard':
      return { solid: true, shape: 'obb', halfW: 1.1, halfD: 0.22, height: 1.9, rot };
    case 'painting_easel':
      return { solid: true, shape: 'obb', halfW: 0.48, halfD: 0.34, height: 1.6, rot };
    case 'notebox':
      return { solid: true, shape: 'obb', halfW: 1.0, halfD: 0.62, height: 1.5, rot };
    case 'ballot_box':
      return { solid: true, shape: 'obb', halfW: 0.4, halfD: 0.38, height: 1.1, rot };
    case 'plaza_microphone':
      return { solid: true, shape: 'circle', radius: 0.28, height: 1.55 };
    case 'signpost':
      return { solid: true, shape: 'circle', radius: 0.26, height: 1.85 };
    case 'cube_block':
      return { solid: true, shape: 'obb', halfW: 0.5, halfD: 0.5, height: 1.0, rot };
    case 'storage_chest':
    case 'crate':
    case 'lockbox':
      return { solid: true, shape: 'obb', halfW: 0.46, halfD: 0.42, height: 0.85, rot };
    case 'fence': {
      const isShort = artifact.artifactId.endsWith('_21') || artifact.artifactId.endsWith('_23');
      return { solid: true, shape: 'obb', halfW: isShort ? 4.9 : 10.5, halfD: 0.22, height: 1.1, rot };
    }
    case 'garden_bed':
      return { solid: false };
    case 'library':
      return { solid: true, shape: 'obb', halfW: 6.0, halfD: 4.5, height: 6.0, rot };
    case 'town_hall':
    case 'hall':
    case 'cafe':
    case 'market':
    case 'workshop':
    case 'canteen':
    case 'clinic':
    case 'house':
    case 'cottage': {
      const hw = Math.max(2.6, Math.min(6.2, radius));
      const hd = Math.max(2.4, Math.min(5.2, radius * 0.82));
      return { solid: true, shape: 'obb', halfW: hw, halfD: hd, height: 4.5, rot };
    }
    default:
      if (artifact.buildingKind) {
        const hw = Math.max(2.6, Math.min(6.2, radius));
        return { solid: true, shape: 'obb', halfW: hw, halfD: hw * 0.82, height: 4.2, rot };
      }
      if (radius > 0.2) {
        return { solid: true, shape: 'circle', radius: Math.min(4.5, radius), height: DEFAULT_FALLBACK_HEIGHT };
      }
      return { solid: false };
  }
};

export const resolveCircleVsCircle = (
  cx: number,
  cz: number,
  cr: number,
  tx: number,
  tz: number,
  tr: number,
): MtvHit => {
  const dx = cx - tx;
  const dz = cz - tz;
  const dist = Math.hypot(dx, dz);
  const min = cr + tr;
  if (dist >= min) return { x: cx, z: cz, hit: false };
  if (dist < 1e-4) return { x: tx + min, z: tz, hit: true };
  return { x: tx + (dx / dist) * min, z: tz + (dz / dist) * min, hit: true };
};

/**
 * Exact circle vs Oriented Bounding Box (OBB) Minimum Translation Vector resolution.
 * Uses the same Three.js Y-rotation convention (`x' = x*cos(r) + z*sin(r)`, `z' = -x*sin(r) + z*cos(r)`).
 */
export const resolveCircleVsOBB = (
  cx: number,
  cz: number,
  cr: number,
  bx: number,
  bz: number,
  halfW: number,
  halfD: number,
  rot: number,
): MtvHit => {
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  const dx = cx - bx;
  const dz = cz - bz;
  // Transform into box local frame (inverse rotation by -rot)
  const lx = dx * c - dz * s;
  const lz = dx * s + dz * c;

  const clampedX = Math.max(-halfW, Math.min(halfW, lx));
  const clampedZ = Math.max(-halfD, Math.min(halfD, lz));
  const diffX = lx - clampedX;
  const diffZ = lz - clampedZ;
  const distSq = diffX * diffX + diffZ * diffZ;

  let pushLX = 0;
  let pushLZ = 0;
  if (distSq > 1e-8) {
    if (distSq >= cr * cr) return { x: cx, z: cz, hit: false };
    const dist = Math.sqrt(distSq);
    const overlap = cr - dist;
    pushLX = (diffX / dist) * overlap;
    pushLZ = (diffZ / dist) * overlap;
  } else {
    // Circle center is inside the OBB — push out along the shortest axis face
    const penX = halfW + cr - Math.abs(lx);
    const penZ = halfD + cr - Math.abs(lz);
    if (penX < penZ) pushLX = (lx >= 0 ? 1 : -1) * penX;
    else pushLZ = (lz >= 0 ? 1 : -1) * penZ;
  }

  // Transform push vector back to world frame (rotation by +rot)
  const pushWX = pushLX * c + pushLZ * s;
  const pushWZ = -pushLX * s + pushLZ * c;
  return { x: cx + pushWX, z: cz + pushWZ, hit: true };
};

export interface ResolveCollisionsOptions {
  ignoreIds?: ReadonlySet<string>;
  iterations?: number;
}

export const resolveCircleCollisions = (
  x: number,
  z: number,
  actorRadius: number,
  colliders: readonly PlacedCollider[],
  opts: ResolveCollisionsOptions = {},
): { x: number; z: number; hitIds: string[] } => {
  const ignore = opts.ignoreIds;
  const iterations = Math.max(1, Math.min(5, opts.iterations ?? 3));
  let px = x;
  let pz = z;
  const hitSet = new Set<string>();

  for (let iter = 0; iter < iterations; iter += 1) {
    let moved = false;
    for (const item of colliders) {
      if (ignore?.has(item.artifactId)) continue;
      const col = item.collider;
      if (!col.solid) continue;
      if (col.shape === 'circle') {
        const res = resolveCircleVsCircle(px, pz, actorRadius, item.x, item.z, col.radius);
        if (res.hit) {
          px = res.x;
          pz = res.z;
          hitSet.add(item.artifactId);
          moved = true;
        }
      } else if (col.shape === 'obb') {
        const res = resolveCircleVsOBB(px, pz, actorRadius, item.x, item.z, col.halfW, col.halfD, col.rot);
        if (res.hit) {
          px = res.x;
          pz = res.z;
          hitSet.add(item.artifactId);
          moved = true;
        }
      } else {
        for (const part of col.parts) {
          const [wx, wz] = rotateOffset(part.ox, part.oz, item.rot);
          const res = part.shape === 'circle'
            ? resolveCircleVsCircle(px, pz, actorRadius, item.x + wx, item.z + wz, part.radius)
            : resolveCircleVsOBB(px, pz, actorRadius, item.x + wx, item.z + wz, part.halfW, part.halfD, item.rot + part.rot);
          if (res.hit) {
            px = res.x;
            pz = res.z;
            hitSet.add(item.artifactId);
            moved = true;
          }
        }
      }
    }
    if (!moved) break;
  }

  return { x: px, z: pz, hitIds: [...hitSet] };
};
