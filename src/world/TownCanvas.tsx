import { Canvas } from '@react-three/fiber';
import { useCallback, useState } from 'react';
import { useTownStore } from '../state/useTownStore';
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

const isCoarsePointer = () => window.matchMedia('(pointer: coarse)').matches;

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
      shadows={!isMobile}
      dpr={[1, isMobile ? 1.5 : 2]}
      camera={{ fov: 50, near: 0.3, far: 220 }}
      gl={{ antialias: !isMobile, powerPreference: 'high-performance' }}
      flat
    >
      <GpuGuard onUnrecoverable={remount} />
      {isInferring && <FrameGovernor />}
      <PlayerController />
      <SkyAndLight hasShadows={!isMobile} />
      <ProceduralTerrain />
      <PlacedPropsLayer />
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
