import * as THREE from 'three';
import {
  computeMicroBounds,
  MICRO_PAINT_COLORS,
  type MicroGeometrySpec,
  type MicroPrimKind,
  type MicroSurfaceFinishId,
} from '../../packages/core/src/protocol/microGeometry';

/** Self-contained pure-color PBR finish table matched to the cozy low-poly town diorama. */
export const MICRO_FINISH_PARAMS: Record<MicroSurfaceFinishId, THREE.MeshStandardMaterialParameters> = {
  0: { roughness: 0.9, metalness: 0 }, // matte paint
  1: { roughness: 0.84, metalness: 0 }, // satin wood
  2: { roughness: 0.92, metalness: 0.02 }, // soft stone
  3: { roughness: 0.12, metalness: 0, transparent: true, opacity: 0.45, depthWrite: false }, // glass
  4: { roughness: 0.35, metalness: 0, emissive: '#ffbe6b', emissiveIntensity: 0.95 }, // warm emissive
  5: { roughness: 0.15, metalness: 0.08, transparent: true, opacity: 0.78, depthWrite: false }, // crystal / glaze
  6: { roughness: 0.32, metalness: 0.65 }, // warm metal
  7: { roughness: 0.88, metalness: 0 }, // foliage / fabric
};

const buildWedge = (): THREE.BufferGeometry => {
  const s = new THREE.Shape();
  s.moveTo(-0.5, -0.5);
  s.lineTo(0.5, -0.5);
  s.lineTo(0.5, 0.5);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 1, bevelEnabled: false });
  g.translate(0, 0, -0.5);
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

const geometries: Record<MicroPrimKind, THREE.BufferGeometry> = {
  box: new THREE.BoxGeometry(1, 1, 1),
  sphere: new THREE.SphereGeometry(0.5, 14, 10),
  cylinder: new THREE.CylinderGeometry(0.5, 0.5, 1, 12),
  cone: new THREE.ConeGeometry(0.5, 1, 12),
  torus: new THREE.TorusGeometry(0.38, 0.12, 8, 16),
  capsule: new THREE.CapsuleGeometry(0.35, 0.3, 6, 10),
  wedge: buildWedge(),
  arch: buildArch(),
};

const materials = new Map<number, THREE.MeshStandardMaterial>();
function material(color: number, finish: number) {
  const key = color * 8 + finish;
  let mat = materials.get(key);
  if (!mat) {
    const rawHex = MICRO_PAINT_COLORS[color]?.hex ?? '#f4f1ea';
    // Lift dark metals slightly without an envMap so cast-iron props read cleanly in toy-diorama daylight.
    const c = new THREE.Color(rawHex);
    if (finish === 6 && c.r + c.g + c.b < 0.45) c.lerp(new THREE.Color('#6b7380'), 0.45);
    mat = new THREE.MeshStandardMaterial({
      ...MICRO_FINISH_PARAMS[finish as MicroSurfaceFinishId],
      color: c,
      ...(finish === 4 && { emissive: rawHex }),
    });
    materials.set(key, mat);
  }
  return mat;
}

const ghostMaterials = {
  valid: new THREE.MeshStandardMaterial({ color: '#8de0ad', emissive: '#4fa876', emissiveIntensity: 0.25, roughness: 0.6, transparent: true, opacity: 0.48, depthWrite: false }),
  invalid: new THREE.MeshStandardMaterial({ color: '#ef7b6c', emissive: '#c84b3a', emissiveIntensity: 0.25, roughness: 0.6, transparent: true, opacity: 0.48, depthWrite: false }),
};

// Keep shared buffers and materials alive across mounts, including hand swaps.
export function MicroGeometryMesh({
  spec,
  held = false,
  ghost,
}: {
  spec: MicroGeometrySpec;
  held?: boolean;
  ghost?: 'valid' | 'invalid';
}) {
  const { size, min, max } = computeMicroBounds(spec);
  const shadowW = Math.max(0.46, size[0] * 1.06);
  const shadowD = Math.max(0.46, size[2] * 1.06);
  return (
    <group scale={held ? 0.36 : 1}>
      {!held && !ghost && (
        <mesh rotation-x={-Math.PI / 2} position={[(min[0] + max[0]) / 2, 0.012, (min[2] + max[2]) / 2]} scale={[shadowW, shadowD, 1]}>
          <circleGeometry args={[0.5, 24]} />
          <meshBasicMaterial transparent opacity={0.22} color="#3b2d23" depthWrite={false} />
        </mesh>
      )}
      {spec.parts.map((p, i) => (
        <mesh
          key={i}
          dispose={null}
          castShadow={!ghost && !held}
          receiveShadow={!ghost}
          geometry={geometries[p.kind]}
          material={ghost ? ghostMaterials[ghost] : material(p.color, p.finish)}
          position={p.pos}
          rotation={p.rot}
          scale={p.scale}
        />
      ))}
    </group>
  );
}
