import * as THREE from 'three';
import {
  computeMicroBounds,
  MICRO_PAINT_COLORS,
  type MicroGeometrySpec,
  type MicroPrimKind,
  type MicroSurfaceFinishId,
} from '../../packages/core/src/protocol/microGeometry';

/** Self-contained pure-color PBR finish table for Layer-2 micro-sculptures. */
export const MICRO_FINISH_PARAMS: Record<MicroSurfaceFinishId, THREE.MeshStandardMaterialParameters> = {
  0: { roughness: 0.92, metalness: 0 },
  1: { roughness: 0.78, metalness: 0 },
  2: { roughness: 0.85, metalness: 0.04 },
  3: { roughness: 0.12, metalness: 0, transparent: true, opacity: 0.45, depthWrite: false },
  4: { roughness: 0.35, metalness: 0, emissive: '#ffffff', emissiveIntensity: 0.95 },
  5: { roughness: 0.15, metalness: 0.08, transparent: true, opacity: 0.78, depthWrite: false },
  6: { roughness: 0.32, metalness: 0.65 },
  7: { roughness: 0.88, metalness: 0 },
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
    const hex = MICRO_PAINT_COLORS[color]?.hex ?? '#f4f1ea';
    mat = new THREE.MeshStandardMaterial({
      ...MICRO_FINISH_PARAMS[finish as MicroSurfaceFinishId],
      color: hex,
      ...(finish === 4 && { emissive: hex }),
    });
    materials.set(key, mat);
  }
  return mat;
}

// Keep shared buffers and materials alive across mounts, including hand swaps.
export function MicroGeometryMesh({ spec, held = false }: { spec: MicroGeometrySpec; held?: boolean }) {
  const { size, min, max } = computeMicroBounds(spec);
  return (
    <group scale={held ? 0.38 : 1}>
      {!held && (
        <mesh rotation-x={-Math.PI / 2} position={[(min[0] + max[0]) / 2, 0.008, (min[2] + max[2]) / 2]} scale={[size[0], size[2], 1]}>
          <circleGeometry args={[0.48, 24]} />
          <meshBasicMaterial transparent opacity={0.21} color="#382a22" depthWrite={false} />
        </mesh>
      )}
      {spec.parts.map((p, i) => (
        <mesh
          key={i}
          dispose={null}
          castShadow
          receiveShadow
          geometry={geometries[p.kind]}
          material={material(p.color, p.finish)}
          position={p.pos}
          rotation={p.rot}
          scale={p.scale}
        />
      ))}
    </group>
  );
}
