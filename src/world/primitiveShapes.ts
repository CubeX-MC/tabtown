import * as THREE from 'three';
import type { PrimitiveShapeId } from '../../packages/core/src/protocol/primitives';

/**
 * Normalized 1×1×1 Three.js BufferGeometries centered at origin (0, 0, 0)
 * for all v3 geometric voxel shapes (rendered via InstancedMesh grouped by shape+finish).
 * Base colors stay neutral white so instanceColor paints them freely!
 */

const geoCache = new Map<PrimitiveShapeId, THREE.BufferGeometry>();

const buildWedge = (): THREE.BufferGeometry => {
  // Triangular prism ramp: low edge at z = -0.5 (y = -0.5), high edge at z = +0.5 (y = +0.5)
  const s = new THREE.Shape();
  s.moveTo(-0.5, -0.5);
  s.lineTo(0.5, -0.5);
  s.lineTo(0.5, 0.5);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 1, bevelEnabled: false });
  g.translate(0, 0, -0.5);
  // Rotate so the slope rises along +Z (facing rot=0)
  g.rotateY(-Math.PI / 2);
  g.computeVertexNormals();
  return g;
};

const buildArch = (): THREE.BufferGeometry => {
  const s = new THREE.Shape();
  s.moveTo(-0.5, -0.5);
  s.lineTo(-0.5, 0.5);
  s.lineTo(0.5, 0.5);
  s.lineTo(0.5, -0.5);
  s.lineTo(0.32, -0.5);
  s.absarc(0, -0.5, 0.32, 0, Math.PI, false);
  s.lineTo(-0.5, -0.5);
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.72, bevelEnabled: false, curveSegments: 8 });
  g.translate(0, 0, -0.36);
  g.computeVertexNormals();
  return g;
};

const buildStairs = (): THREE.BufferGeometry => {
  const s = new THREE.Shape();
  s.moveTo(-0.5, -0.5);
  s.lineTo(0.5, -0.5);
  s.lineTo(0.5, 0.5);
  s.lineTo(0, 0.5);
  s.lineTo(0, 0);
  s.lineTo(-0.5, 0);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 1, bevelEnabled: false });
  g.translate(0, 0, -0.5);
  g.rotateY(-Math.PI / 2);
  g.computeVertexNormals();
  return g;
};

const buildFrame = (): THREE.BufferGeometry => {
  const outer = new THREE.Shape();
  outer.moveTo(-0.5, -0.5);
  outer.lineTo(0.5, -0.5);
  outer.lineTo(0.5, 0.5);
  outer.lineTo(-0.5, 0.5);
  outer.closePath();
  const hole = new THREE.Path();
  hole.moveTo(-0.34, -0.34);
  hole.lineTo(0.34, -0.34);
  hole.lineTo(0.34, 0.34);
  hole.lineTo(-0.34, 0.34);
  hole.closePath();
  outer.holes.push(hole);
  const g = new THREE.ExtrudeGeometry(outer, { depth: 0.28, bevelEnabled: false });
  g.translate(0, 0, -0.14);
  g.computeVertexNormals();
  return g;
};

export const getPrimitiveGeometry = (shape: PrimitiveShapeId): THREE.BufferGeometry => {
  const cached = geoCache.get(shape);
  if (cached) return cached;
  let g: THREE.BufferGeometry;
  switch (shape) {
    case 2: // slab (bottom half)
      g = new THREE.BoxGeometry(1, 0.5, 1);
      g.translate(0, -0.25, 0);
      break;
    case 3: // wedge / triangular ramp
      g = buildWedge();
      break;
    case 4: // 4-sided pyramid / corner wedge
      g = new THREE.ConeGeometry(0.68, 1, 4);
      g.rotateY(Math.PI / 4);
      break;
    case 5: // cylinder pillar / trunk
      g = new THREE.CylinderGeometry(0.42, 0.46, 1, 12);
      break;
    case 6: // cone (pine crown / spire)
      g = new THREE.ConeGeometry(0.56, 1, 10);
      break;
    case 7: // arch lintel
      g = buildArch();
      break;
    case 8: // thin panel (signboard / chair back / fence rail) — anchored lower so it rests flush on slabs & rods
      g = new THREE.BoxGeometry(0.96, 1.0, 0.16);
      g.translate(0, -0.32, -0.34);
      break;
    case 9: // vertical rod / post / table leg
      g = new THREE.CylinderGeometry(0.11, 0.13, 1, 8);
      break;
    case 10: // stairs
      g = buildStairs();
      break;
    case 11: // door leaf
      g = new THREE.BoxGeometry(0.92, 1.0, 0.16);
      g.translate(0, 0, -0.38);
      break;
    case 12: // ladder rung
      g = new THREE.BoxGeometry(0.76, 0.98, 0.14);
      g.translate(0, 0, -0.38);
      break;
    case 13: // hollow window / portal frame
      g = buildFrame();
      break;
    case 14: // stylized geometric foliage puff
      g = new THREE.DodecahedronGeometry(0.58, 0);
      break;
    case 15: // liquid water surface
      g = new THREE.BoxGeometry(1, 0.86, 1);
      g.translate(0, -0.07, 0);
      break;
    default: // cube (1)
      g = new THREE.BoxGeometry(1, 1, 1);
      break;
  }
  geoCache.set(shape, g);
  return g;
};

/** Quaternion rotation matching 3-bit `rot` (bits 0..1 yaw × bit 2 vertical flip). */
export const rotationEulerFor = (rot: number): [number, number, number] => {
  const yaw = (rot & 3) * (Math.PI / 2);
  const flip = (rot & 4) !== 0 ? Math.PI : 0;
  return [flip, yaw, 0];
};
