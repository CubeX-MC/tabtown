import { type ThreeEvent } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useTown } from '../app/context';
import { SUBCHUNKS_PER_AXIS, VOXEL_CHUNK_W } from '../../packages/core/src/protocol/voxels';
import {
  PAINT_COLORS,
  TERRAIN_Y_MAX,
  TERRAIN_Y_MIN,
  vox3Key,
  type PrimitiveShapeId,
  type SurfaceFinishId,
} from '../../packages/core/src/protocol/primitives';
import { useTownStore } from '../state/useTownStore';
import { mergedPrimitiveGridOf } from '../state/voxelWorld';
import type { ChunkKey } from '../types/protocol';
import { chunkCenter } from '../types/world';
import { getFinishMaterialParams } from './blockTextures';
import { DebrisPhysicsLayer, spawnBlockDebris } from './DebrisPhysics';
import { buildGreedyPrimitiveSubchunk, type GreedyMeshBuffers, type PrimitiveInstanceBucket } from './greedyMesher';
import { getPrimitiveGeometry, rotationEulerFor } from './primitiveShapes';

const MAX_RAYCAST_RANGE_M = 6.5;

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

const buildGeometry = (data: GreedyMeshBuffers): THREE.BufferGeometry | null => {
  if (!data.quadCount) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
  g.setAttribute('color', new THREE.BufferAttribute(data.colors, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(data.uvs, 2));
  g.setIndex(new THREE.BufferAttribute(data.indices, 1));
  g.computeBoundingSphere();
  return g;
};

const worldToPrimLocal = (wx: number, wy: number, wz: number, chunk: ChunkKey) => {
  const center = chunkCenter(chunk);
  return {
    x: Math.floor(wx - (center.x - VOXEL_CHUNK_W / 2)),
    y: Math.max(TERRAIN_Y_MIN, Math.min(TERRAIN_Y_MAX, Math.floor(wy))),
    z: Math.floor(wz - (center.z - VOXEL_CHUNK_W / 2)),
  };
};

const computeVoxelTarget = (e: ThreeEvent<PointerEvent | MouseEvent>, chunk: ChunkKey): VoxelTarget | null => {
  if (!e.face) return null;
  const n = e.face.normal.clone();
  // Instanced meshes pass object-space normal; rotate by instance matrix if available
  if (e.object instanceof THREE.InstancedMesh && e.instanceId !== undefined) {
    const mat4 = new THREE.Matrix4();
    e.object.getMatrixAt(e.instanceId, mat4);
    n.transformDirection(mat4);
  }
  const p = e.point;
  const hit = worldToPrimLocal(p.x - n.x * 0.04, p.y - n.y * 0.04, p.z - n.z * 0.04, chunk);
  const place = worldToPrimLocal(p.x + n.x * 0.04, p.y + n.y * 0.04, p.z + n.z * 0.04, chunk);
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

const InstancedShapeGroup = ({
  bucket,
  onMove,
  onOut,
  onClick,
  onContext,
}: {
  bucket: PrimitiveInstanceBucket;
  onMove: (e: ThreeEvent<PointerEvent>) => void;
  onOut: () => void;
  onClick: (e: ThreeEvent<MouseEvent>) => void;
  onContext: (e: ThreeEvent<MouseEvent>) => void;
}) => {
  const ref = useRef<THREE.InstancedMesh>(null);
  const geo = useMemo(() => getPrimitiveGeometry(bucket.shape), [bucket.shape]);
  const matParams = useMemo(() => getFinishMaterialParams(bucket.finish), [bucket.finish]);

  useEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    for (let i = 0; i < bucket.items.length; i += 1) {
      const it = bucket.items[i]!;
      dummy.position.set(it.x, it.y, it.z);
      const [rx, ry, rz] = rotationEulerFor(it.rot);
      dummy.rotation.set(rx, ry, rz);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      color.set(it.colorHex);
      mesh.setColorAt(i, color);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [bucket]);

  return (
    <instancedMesh
      ref={ref}
      args={[geo, undefined, bucket.items.length]}
      castShadow={bucket.finish !== 5 && bucket.finish !== 3}
      receiveShadow
      onPointerMove={onMove}
      onPointerOut={onOut}
      onClick={onClick}
      onContextMenu={onContext}
    >
      <meshStandardMaterial {...matParams} />
    </instancedMesh>
  );
};

interface SubchunkProps {
  chunk: ChunkKey;
  sx: number;
  sz: number;
  rev: number;
  onHover: (target: VoxelTarget | null) => void;
  onBreak: (target: VoxelTarget) => void;
  onPlace: (target: VoxelTarget) => void;
  onPaint: (target: VoxelTarget) => void;
  inRange: (target: VoxelTarget) => boolean;
}

const SubchunkMesh = ({ chunk, sx, sz, rev, onHover, onBreak, onPlace, onPaint, inRange }: SubchunkProps) => {
  const center = chunkCenter(chunk);
  const ox = center.x - VOXEL_CHUNK_W / 2;
  const oz = center.z - VOXEL_CHUNK_W / 2;

  const { cubes, instances } = useMemo(() => {
    const grid = mergedPrimitiveGridOf(chunk);
    const data = buildGreedyPrimitiveSubchunk(grid, sx, sz);
    const built = new Map<SurfaceFinishId, THREE.BufferGeometry>();
    for (const [finish, buf] of data.cubeMeshes) {
      const g = buildGeometry(buf);
      if (g) built.set(finish, g);
    }
    return { cubes: built, instances: data.instances };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chunk, sx, sz, rev]);

  useEffect(() => () => {
    cubes.forEach((g) => g.dispose());
  }, [cubes]);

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
    const state = useTownStore.getState();
    if (state.buildBrush === 'tag') onPaint(target);
    else if (state.isBuilding) onPlace(target);
    else onBreak(target);
  };

  const handleContext = (e: ThreeEvent<MouseEvent>) => {
    const target = computeVoxelTarget(e, chunk);
    if (!target || !inRange(target)) return;
    e.stopPropagation();
    e.nativeEvent.preventDefault();
    if (useTownStore.getState().buildBrush === 'tag') onPaint(target);
    else onPlace(target);
  };

  if (!cubes.size && !instances.length) return null;
  return (
    <group position={[ox, 0, oz]} name={`voxel-sub-${chunk}-${sx}-${sz}`}>
      {[...cubes.entries()].map(([finish, geometry]) => (
        <mesh
          key={`c-${finish}`}
          geometry={geometry}
          castShadow={finish !== 5 && finish !== 3}
          receiveShadow
          onPointerMove={handleMove}
          onPointerOut={() => onHover(null)}
          onClick={handleClick}
          onContextMenu={handleContext}
        >
          <meshStandardMaterial vertexColors {...getFinishMaterialParams(finish)} />
        </mesh>
      ))}
      {instances.map((bucket) => (
        <InstancedShapeGroup
          key={`i-${bucket.shape}-${bucket.finish}`}
          bucket={bucket}
          onMove={handleMove}
          onOut={() => onHover(null)}
          onClick={handleClick}
          onContext={handleContext}
        />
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
 * Pure Geometric Voxel World Layer (v3):
 * - Greedy-meshed cubes with crisp 16×16 NearestFilter textures + corner AO
 * - InstancedMesh non-cube primitives (cylinders, wedges, arches, panels, rods, foliage, water)
 * - MC-style face raycasting for mining, placing white/painted shapes, and painting blocks
 * - Zero-network local rigid-body debris physics on break/collapse
 */
export const FullVoxelWorldLayer = () => {
  const town = useTown();
  const windowChunks = useTownStore((s) => s.window);
  const rev = useTownStore((s) => s.voxelRev);
  const [hover, setHover] = useState<VoxelTarget | null>(null);

  const wireGeo = useMemo(() => new THREE.EdgesGeometry(new THREE.BoxGeometry(1.015, 1.015, 1.015)), []);
  useEffect(() => () => wireGeo.dispose(), [wireGeo]);

  const inRange = (t: VoxelTarget) =>
    Math.hypot(t.worldX - town.self.pos.x, t.worldY - (town.self.pos.y + 1.0), t.worldZ - town.self.pos.z) <= MAX_RAYCAST_RANGE_M;

  const handleBreak = (target: VoxelTarget) => {
    const grid = mergedPrimitiveGridOf(target.chunk);
    const prim = grid.get(vox3Key(target.hx, target.hy, target.hz));
    const colorHex = PAINT_COLORS[prim?.color ?? 0]?.hex ?? '#c48f5a';
    const err = town.breakPrimitive(target.hx, target.hy, target.hz);
    if (!err) {
      spawnBlockDebris(target.worldX, target.worldY, target.worldZ, colorHex, 7);
      setHover(null);
    }
  };

  const handlePlace = (target: VoxelTarget) => {
    const s = useTownStore.getState();
    const shape = Math.max(1, Math.min(15, s.buildShape)) as PrimitiveShapeId;
    const finish = Math.max(0, Math.min(7, s.buildFinish)) as SurfaceFinishId;
    town.placePrimitive(target.px, target.py, target.pz, {
      shape,
      rot: s.buildRot & 7,
      color: s.buildPaintColor & 31,
      finish,
      flags: 0,
    });
  };

  const handlePaint = (target: VoxelTarget) => {
    const colorId = useTownStore.getState().buildPaintColor & 31;
    town.paintBlock(target.hx, target.hy, target.hz, colorId);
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
            onPaint={handlePaint}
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
      <DebrisPhysicsLayer />
    </group>
  );
};
