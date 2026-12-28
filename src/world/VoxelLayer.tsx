import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { groupVoxelsByMaterial, visibleVoxels, VOXEL_PALETTE } from './voxel';

/** 方块边长略小于 1m，留出细缝读出网格，又不漏光成筛子 */
const CUBE_SCALE = 0.985;

/**
 * 一个 16×16×16 体素区块的渲染：埋藏剔除后按材质分组，
 * 每种材质一个 InstancedMesh。cells 变化时整体重建实例矩阵——
 * 4096 格上限下重建成本可忽略，不做增量维护。
 * origin 为区块最小角的世界坐标（格子中心在其上 +0.5）。
 */
export const VoxelLayer = ({ cells, origin = [0, 0, 0] }: { cells: Uint8Array; origin?: readonly [number, number, number] }) => {
  const [ox, oy, oz] = origin;
  const meshes = useMemo(() => {
    const geometry = new THREE.BoxGeometry(CUBE_SCALE, CUBE_SCALE, CUBE_SCALE);
    const matrix = new THREE.Matrix4();
    return groupVoxelsByMaterial(visibleVoxels(cells)).map(({ material, entries }) => {
      const spec = VOXEL_PALETTE[material]!;
      const isGlass = spec.opacity !== undefined && spec.opacity > 0 && spec.opacity < 1;
      const meshMaterial = new THREE.MeshStandardMaterial({
        color: spec.color,
        roughness: 0.85,
        metalness: 0,
        ...(spec.emissive ? { emissive: spec.emissive, emissiveIntensity: 0.9 } : {}),
        ...(isGlass ? { transparent: true, opacity: spec.opacity, depthWrite: false } : {}),
      });
      const mesh = new THREE.InstancedMesh(geometry, meshMaterial, entries.length);
      entries.forEach((entry, i) => {
        matrix.makeTranslation(ox + entry.x + 0.5, oy + entry.y + 0.5, oz + entry.z + 0.5);
        mesh.setMatrixAt(i, matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.castShadow = !isGlass;
      mesh.receiveShadow = true;
      // 实例包围球默认只算原点附近，开剔除会整块消失
      mesh.frustumCulled = false;
      return mesh;
    });
  }, [cells, ox, oy, oz]);
  useEffect(() => () => {
    const geometries = new Set<THREE.BufferGeometry>();
    meshes.forEach((mesh) => {
      geometries.add(mesh.geometry);
      (mesh.material as THREE.Material).dispose();
      mesh.dispose();
    });
    geometries.forEach((geometry) => geometry.dispose());
  }, [meshes]);
  return (
    <>
      {meshes.map((mesh, i) => <primitive key={i} object={mesh} />)}
    </>
  );
};
