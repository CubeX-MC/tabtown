import { Canvas } from '@react-three/fiber';
import { useCallback, useState } from 'react';
import { useTownStore } from '../state/useTownStore';
import { VOXEL_PLOT_ORIGIN } from '../state/voxelSync';
import { ActorsLayer } from './ActorMesh';
import { LeadTrail } from './LeadTrail';
import { MemoryRipple } from './MemoryRipple';
import { MeshOverlay } from './MeshOverlay';
import { Photographer } from './Photographer';
import { PlacedPropsLayer } from './PlacedPropsLayer';
import { PlayerController } from './PlayerController';
import { ProceduralTerrain } from './ProceduralTerrain';
import { FrameGovernor, GpuGuard } from './RenderGuards';
import { RestoreFx } from './RestoreFx';
import { RitualLayer } from './RitualLayer';
import { SkyAndLight } from './SkyAndLight';
import { VOXEL_SIZE } from './voxel';
import { VoxelLayer } from './VoxelLayer';

const isCoarsePointer = () => window.matchMedia('(pointer: coarse)').matches;

/** 体素地块：草坪上的一圈矮边框标出可搭范围，方块本身走 InstancedMesh */
const VoxelPlot = () => {
  const cells = useTownStore((s) => s.voxelCells);
  const { x, z } = VOXEL_PLOT_ORIGIN;
  const c = VOXEL_SIZE / 2;
  const edges: readonly (readonly [number, number, number, number])[] = [
    [x + c, z, VOXEL_SIZE, 0.18], [x + c, z + VOXEL_SIZE, VOXEL_SIZE, 0.18],
    [x, z + c, 0.18, VOXEL_SIZE], [x + VOXEL_SIZE, z + c, 0.18, VOXEL_SIZE],
  ];
  return (
    <group>
      {edges.map(([ex, ez, w, d], i) => (
        <mesh key={i} position={[ex, 0.06, ez]} receiveShadow>
          <boxGeometry args={[w, 0.12, d]} />
          <meshStandardMaterial color="#a8683f" roughness={0.9} />
        </mesh>
      ))}
      <VoxelLayer cells={cells} origin={[x, 0, z]} />
    </group>
  );
};

export const TownCanvas = () => {
  const isMobile = isCoarsePointer();
  const isMeshVisible = useTownStore((s) => s.isMeshVisible);
  const isInferring = useTownStore((s) => s.isInferring);
  const [generation, setGeneration] = useState(0);
  const remount = useCallback(() => setGeneration((g) => g + 1), []);
  return (
    <Canvas
      key={generation}
      frameloop={isInferring ? 'demand' : 'always'}
      shadows={isMobile ? false : 'soft'}
      dpr={[1, isMobile ? 1.5 : 2]}
      camera={{ fov: 50, near: 0.3, far: 220 }}
      gl={{ antialias: !isMobile, powerPreference: 'high-performance' }}
      onCreated={({ gl }) => { gl.toneMappingExposure = 1.08; }}
    >
      <GpuGuard onUnrecoverable={remount} />
      {isInferring && <FrameGovernor />}
      <PlayerController />
      <SkyAndLight hasShadows={!isMobile} />
      <ProceduralTerrain />
      <PlacedPropsLayer />
      <VoxelPlot />
      <ActorsLayer />
      <MemoryRipple />
      <RestoreFx />
      <RitualLayer />
      <LeadTrail />
      <Photographer />
      {isMeshVisible && <MeshOverlay />}
    </Canvas>
  );
};
