import * as THREE from 'three';
import { resolveArtifactCollider } from '../../packages/core/src/protocol/collision';
import type { SemanticArtifact } from '../types/protocol';

export interface HaulPreviewGeos {
  outline: THREE.BufferGeometry;
  fill: THREE.BufferGeometry;
  arrow: THREE.BufferGeometry;
  frontOffsetM: number;
}

const OUTLINE_THICKNESS = 0.055;

const addRectBorder = (
  target: number[],
  cx: number,
  cz: number,
  halfW: number,
  halfD: number,
  thickness = OUTLINE_THICKNESS,
): void => {
  const pushQuad = (x0: number, z0: number, x1: number, z1: number) => {
    target.push(
      x0, 0, z0, x0, 0, z1, x1, 0, z1,
      x0, 0, z0, x1, 0, z1, x1, 0, z0,
    );
  };
  const iw = Math.max(0.05, halfW - thickness);
  const id = Math.max(0.05, halfD - thickness);
  // North / South edges
  pushQuad(cx - halfW, cz - halfD, cx + halfW, cz - id);
  pushQuad(cx - halfW, cz + id, cx + halfW, cz + halfD);
  // West / East edges
  pushQuad(cx - halfW, cz - id, cx - iw, cz + id);
  pushQuad(cx + iw, cz - id, cx + halfW, cz + id);
};

const addRectFill = (target: number[], cx: number, cz: number, halfW: number, halfD: number): void => {
  target.push(
    cx - halfW, 0, cz - halfD, cx - halfW, 0, cz + halfD, cx + halfW, 0, cz + halfD,
    cx - halfW, 0, cz - halfD, cx + halfW, 0, cz + halfD, cx + halfW, 0, cz - halfD,
  );
};

const addCircleRing = (target: number[], cx: number, cz: number, outerR: number, innerR: number, segs = 28): void => {
  for (let i = 0; i < segs; i += 1) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    const c0 = Math.cos(a0);
    const s0 = Math.sin(a0);
    const c1 = Math.cos(a1);
    const s1 = Math.sin(a1);
    target.push(
      cx + c0 * innerR, 0, cz + s0 * innerR,
      cx + c0 * outerR, 0, cz + s0 * outerR,
      cx + c1 * outerR, 0, cz + s1 * outerR,
      cx + c0 * innerR, 0, cz + s0 * innerR,
      cx + c1 * outerR, 0, cz + s1 * outerR,
      cx + c1 * innerR, 0, cz + s1 * innerR,
    );
  }
};

const addCircleFill = (target: number[], cx: number, cz: number, r: number, segs = 28): void => {
  for (let i = 0; i < segs; i += 1) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    target.push(
      cx, 0, cz,
      cx + Math.cos(a0) * r, 0, cz + Math.sin(a0) * r,
      cx + Math.cos(a1) * r, 0, cz + Math.sin(a1) * r,
    );
  }
};

/** Build crisp front-facing chevron pointing strictly along canonical local +Z. */
export const buildFrontChevronGeo = (frontOffsetM: number): THREE.BufferGeometry => {
  const zTip = frontOffsetM + 0.56;
  const zMid = frontOffsetM + 0.28;
  const zBack = frontOffsetM + 0.14;
  const wingW = 0.26;
  const stemW = 0.085;
  const verts = [
    // Arrow head triangle pointing +Z
    -wingW, 0, zMid,
    0, 0, zTip,
    wingW, 0, zMid,
    // Stem quad
    -stemW, 0, zBack,
    -stemW, 0, zMid,
    stemW, 0, zMid,
    -stemW, 0, zBack,
    stemW, 0, zMid,
    stemW, 0, zBack,
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.computeVertexNormals();
  return geo;
};

const makeFlatGeo = (verts: number[]): THREE.BufferGeometry => {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.computeVertexNormals();
  return geo;
};

/** Build ground footprint outline, soft interior pad, and +Z front chevron matching exact collider bounds. */
export const buildHaulPreviewGeos = (artifact: SemanticArtifact): HaulPreviewGeos => {
  const col = resolveArtifactCollider({ ...artifact, rot: 0 });
  const outlineVerts: number[] = [];
  const fillVerts: number[] = [];
  let frontOffsetM = 0.55;

  if (!col.solid) {
    const r = Math.max(0.35, artifact.physics?.footprintRadiusM ?? 0.5);
    addCircleRing(outlineVerts, 0, 0, r, Math.max(0.08, r - OUTLINE_THICKNESS));
    addCircleFill(fillVerts, 0, 0, Math.max(0.08, r - OUTLINE_THICKNESS));
    frontOffsetM = r;
  } else if (col.shape === 'circle') {
    addCircleRing(outlineVerts, 0, 0, col.radius, Math.max(0.08, col.radius - OUTLINE_THICKNESS));
    addCircleFill(fillVerts, 0, 0, Math.max(0.08, col.radius - OUTLINE_THICKNESS));
    frontOffsetM = col.radius;
  } else if (col.shape === 'obb') {
    addRectBorder(outlineVerts, 0, 0, col.halfW, col.halfD);
    addRectFill(fillVerts, 0, 0, Math.max(0.05, col.halfW - OUTLINE_THICKNESS), Math.max(0.05, col.halfD - OUTLINE_THICKNESS));
    frontOffsetM = col.halfD;
  } else {
    let maxZ = 0.45;
    for (const part of col.parts) {
      if (part.shape === 'circle') {
        addCircleRing(outlineVerts, part.ox, part.oz, part.radius, Math.max(0.08, part.radius - OUTLINE_THICKNESS));
        addCircleFill(fillVerts, part.ox, part.oz, Math.max(0.08, part.radius - OUTLINE_THICKNESS));
        maxZ = Math.max(maxZ, part.oz + part.radius);
      } else {
        addRectBorder(outlineVerts, part.ox, part.oz, part.halfW, part.halfD);
        addRectFill(fillVerts, part.ox, part.oz, Math.max(0.05, part.halfW - OUTLINE_THICKNESS), Math.max(0.05, part.halfD - OUTLINE_THICKNESS));
        maxZ = Math.max(maxZ, part.oz + part.halfD);
      }
    }
    frontOffsetM = maxZ;
  }

  return {
    outline: makeFlatGeo(outlineVerts),
    fill: makeFlatGeo(fillVerts),
    arrow: buildFrontChevronGeo(frontOffsetM),
    frontOffsetM,
  };
};

export const disposeHaulPreviewGeos = (geos: HaulPreviewGeos): void => {
  geos.outline.dispose();
  geos.fill.dispose();
  geos.arrow.dispose();
};
