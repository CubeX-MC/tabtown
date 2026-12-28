import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useTown } from '../app/context';
import {
  SUBCHUNKS_PER_AXIS,
  VOXEL_CHUNK_W,
  VOXEL_MATERIALS,
  worldToChunkLocalVoxel,
  type VoxelMatId,
} from '../../packages/core/src/protocol/voxels';
import { useTownStore } from '../state/useTownStore';
import { mergedVoxelGridOf } from '../state/voxelWorld';
import type { ChunkKey } from '../types/protocol';
import { chunkCenter } from '../types/world';
import { buildGreedySubchunkMesh } from './greedyMesher';

const MAX_RAYCAST_RANGE_M = 4.5;
const PUFF_LIFE_S = 0.35;

interface VoxelTarget {
  chunk: ChunkKey;
  hx: number;
  hy: number;
  hz: number;
  px: number;
  py: number;
  pz: number;
  worldX: number;
  worldY: number;
  worldZ: number;
  nx: number;
  ny: number;
  nz: number;
}

interface BreakPuff {
  id: number;
  x: number;
  y: number;
  z: number;
  color: string;
  age: number;
}

const buildGeometry = (data: ReturnType<typeof buildGreedySubchunkMesh>): THREE.BufferGeometry | null => {
  if (!data.quadCount) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
  g.setAttribute('color', new THREE.BufferAttribute(data.colors, 3));
  g.setIndex(new THREE.BufferAttribute(data.indices, 1));
  g.computeBoundingSphere();
  return g;
};

const computeVoxelTarget = (e: ThreeEvent<PointerEvent | MouseEvent>, chunk: ChunkKey): VoxelTarget | null => {
  if (!e.face) return null;
  const n = e.face.normal;
  const p = e.point;
  const hit = worldToChunkLocalVoxel(p.x - n.x * 0.02, p.y - n.y * 0.02, p.z - n.z * 0.02, chunk);
  const place = worldToChunkLocalVoxel(p.x + n.x * 0.02, p.y + n.y * 0.02, p.z + n.z * 0.02, chunk);
  const center = chunkCenter(chunk);
  return {
    chunk,
    hx: hit.x,
    hy: hit.y,
    hz: hit.z,
    px: place.x,
    py: place.y,
    pz: place.z,
    worldX: center.x - VOXEL_CHUNK_W / 2 + hit.x + 0.5,
    worldY: hit.y + 0.5,
    worldZ: center.z - VOXEL_CHUNK_W / 2 + hit.z + 0.5,
    nx: Math.round(n.x),
    ny: Math.round(n.y),
    nz: Math.round(n.z),
  };
};

interface SubchunkProps {
  chunk: ChunkKey;
  sx: number;
  sz: number;
  rev: number;
  onHover: (target: VoxelTarget | null) => void;
  onBreak: (target: VoxelTarget) => void;
  onPlace: (target: VoxelTarget) => void;
  inRange: (target: VoxelTarget) => boolean;
}

const SubchunkMesh = ({ chunk, sx, sz, rev, onHover, onBreak, onPlace, inRange }: SubchunkProps) => {
  const center = chunkCenter(chunk);
  const ox = center.x - VOXEL_CHUNK_W / 2;
  const oz = center.z - VOXEL_CHUNK_W / 2;

  const { opaque, emissive } = useMemo(() => {
    const grid = mergedVoxelGridOf(chunk);
    return {
      opaque: buildGeometry(buildGreedySubchunkMesh(grid, sx, sz, { emissiveOnly: false })),
      emissive: buildGeometry(buildGreedySubchunkMesh(grid, sx, sz, { emissiveOnly: true })),
    };
    // rev triggers rebuild only when voxel overrides actually change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chunk, sx, sz, rev]);

  useEffect(() => () => {
    opaque?.dispose();
    emissive?.dispose();
  }, [opaque, emissive]);

  const handleMove = (e: ThreeEvent<PointerEvent>) => {
    const target = computeVoxelTarget(e, chunk);
    if (!target || !inRange(target)) return;
    e.stopPropagation();
    onHover(target);
  };

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 6 || e.button !== 0) return;
    const target = computeVoxelTarget(e, chunk);
    if (!target || !inRange(target)) return;
    e.stopPropagation();
    if (useTownStore.getState().isBuilding) onPlace(target);
    else onBreak(target);
  };

  const handleContext = (e: ThreeEvent<MouseEvent>) => {
    const target = computeVoxelTarget(e, chunk);
    if (!target || !inRange(target)) return;
    e.stopPropagation();
    e.nativeEvent.preventDefault();
    onPlace(target);
  };

  if (!opaque && !emissive) return null;
  return (
    <group position={[ox, 0, oz]} name={`voxel-sub-${chunk}-${sx}-${sz}`}>
      {opaque && (
        <mesh
          geometry={opaque}
          castShadow
          receiveShadow
          onPointerMove={handleMove}
          onPointerOut={() => onHover(null)}
          onClick={handleClick}
          onContextMenu={handleContext}
        >
          <meshStandardMaterial vertexColors roughness={0.88} metalness={0.04} />
        </mesh>
      )}
      {emissive && (
        <mesh
          geometry={emissive}
          onPointerMove={handleMove}
          onPointerOut={() => onHover(null)}
          onClick={handleClick}
          onContextMenu={handleContext}
        >
          <meshStandardMaterial vertexColors emissive="#ffbe5c" emissiveIntensity={0.85} roughness={0.4} metalness={0} />
        </mesh>
      )}
    </group>
  );
};

const PuffMesh = ({ puff }: { puff: BreakPuff }) => {
  const ref = useRef<THREE.Group>(null);
  const ageRef = useRef(puff.age);
  useFrame((_, dt) => {
    ageRef.current += Math.min(dt, 0.1);
    const k = Math.min(1, ageRef.current / PUFF_LIFE_S);
    if (ref.current) {
      ref.current.scale.setScalar(1 + k * 0.9);
      ref.current.position.y = puff.y + k * 0.35;
    }
  });
  return (
    <group ref={ref} position={[puff.x, puff.y, puff.z]}>
      {[[-0.18, 0, -0.14], [0.18, 0.08, 0.12], [0, -0.1, 0.2]].map(([ox, oy, oz], idx) => (
        <mesh key={idx} position={[ox!, oy!, oz!]}>
          <boxGeometry args={[0.14, 0.14, 0.14]} />
          <meshStandardMaterial color={puff.color} roughness={0.9} transparent opacity={0.82} />
        </mesh>
      ))}
    </group>
  );
};

const faceRotation = (nx: number, ny: number, nz: number): [number, number, number] => {
  if (ny > 0.5) return [-Math.PI / 2, 0, 0];
  if (ny < -0.5) return [Math.PI / 2, 0, 0];
  if (nx > 0.5) return [0, Math.PI / 2, 0];
  if (nx < -0.5) return [0, -Math.PI / 2, 0];
  if (nz < -0.5) return [0, Math.PI, 0];
  return [0, 0, 0];
};

/**
 * Unified Full-Chunk 64×64×16 Voxel World Layer (Greedy Meshed per 16×16×16 sub-chunk
 * with baked corner AO, cozy matte diorama shading, and MC-style face raycast build/mine).
 */
export const FullVoxelWorldLayer = () => {
  const town = useTown();
  const windowChunks = useTownStore((s) => s.window);
  const rev = useTownStore((s) => s.voxelRev);
  const [hover, setHover] = useState<VoxelTarget | null>(null);
  const [puffs, setPuffs] = useState<BreakPuff[]>([]);
  const puffSeq = useRef(0);

  const wireGeo = useMemo(() => new THREE.EdgesGeometry(new THREE.BoxGeometry(1.015, 1.015, 1.015)), []);
  useEffect(() => () => wireGeo.dispose(), [wireGeo]);

  useEffect(() => {
    if (!puffs.length) return;
    const timer = setTimeout(() => {
      setPuffs((cur) => cur.slice(1));
    }, Math.round(PUFF_LIFE_S * 1000));
    return () => clearTimeout(timer);
  }, [puffs]);

  const inRange = (t: VoxelTarget) =>
    Math.hypot(t.worldX - town.self.pos.x, t.worldY - (town.self.pos.y + 1.0), t.worldZ - town.self.pos.z) <= MAX_RAYCAST_RANGE_M;

  const handleBreak = (target: VoxelTarget) => {
    const grid = mergedVoxelGridOf(target.chunk);
    const mat = grid.get((target.hy << 12) | (target.hz << 6) | target.hx) ?? 1;
    const err = town.breakVoxel(target.hx, target.hy, target.hz);
    if (!err) {
      const id = ++puffSeq.current;
      const color = VOXEL_MATERIALS[mat as VoxelMatId]?.color ?? '#c48f5a';
      setPuffs((cur) => [...cur.slice(-5), { id, x: target.worldX, y: target.worldY, z: target.worldZ, color, age: 0 }]);
      setHover(null);
    }
  };

  const handlePlace = (target: VoxelTarget) => {
    const rawMat = useTownStore.getState().buildMaterial;
    const mat = (Math.max(1, Math.min(15, rawMat)) || 1) as VoxelMatId;
    town.placeVoxel(target.px, target.py, target.pz, mat);
  };

  const subcoords = useMemo(() => {
    const list: Array<{ sx: number; sz: number }> = [];
    for (let sx = 0; sx < SUBCHUNKS_PER_AXIS; sx += 1) {
      for (let sz = 0; sz < SUBCHUNKS_PER_AXIS; sz += 1) list.push({ sx, sz });
    }
    return list;
  }, []);

  return (
    <group name="full-voxel-world-layer">
      {windowChunks.map((chunk) =>
        subcoords.map(({ sx, sz }) => (
          <SubchunkMesh
            key={`${chunk}:${sx}_${sz}`}
            chunk={chunk}
            sx={sx}
            sz={sz}
            rev={rev}
            onHover={setHover}
            onBreak={handleBreak}
            onPlace={handlePlace}
            inRange={inRange}
          />
        )),
      )}
      {hover && (
        <group position={[hover.worldX, hover.worldY, hover.worldZ]} name="voxel-hover-highlight">
          <lineSegments geometry={wireGeo}>
            <lineBasicMaterial color="#fff6d6" transparent opacity={0.9} depthTest />
          </lineSegments>
          <mesh
            position={[hover.nx * 0.509, hover.ny * 0.509, hover.nz * 0.509]}
            rotation={faceRotation(hover.nx, hover.ny, hover.nz)}
          >
            <planeGeometry args={[0.98, 0.98]} />
            <meshBasicMaterial color="#ffe39a" transparent opacity={0.28} depthWrite={false} side={THREE.DoubleSide} />
          </mesh>
        </group>
      )}
      {puffs.map((p) => <PuffMesh key={p.id} puff={p} />)}
    </group>
  );
};
