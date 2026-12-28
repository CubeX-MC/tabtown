import { Canvas } from '@react-three/fiber';
import { useCallback, useState } from 'react';
import { useTownStore } from '../state/useTownStore';
import { ActorsLayer } from './ActorMesh';
import { CreaturesLayer } from './CreaturesLayer';
import { LeadTrail } from './LeadTrail';
import { MemoryRipple } from './MemoryRipple';
import { MeshOverlay } from './MeshOverlay';
import { Photographer } from './Photographer';
import { PlacedPropsLayer } from './PlacedPropsLayer';
import { PlayerController } from './PlayerController';
import { PlotsLayer } from './PlotsLayer';
import { ProceduralTerrain } from './ProceduralTerrain';
import { AdaptiveResolution, FrameGovernor, GpuGuard, MIN_DPR } from './RenderGuards';
import { RestoreFx } from './RestoreFx';
import { RitualLayer } from './RitualLayer';
import { SkyAndLight } from './SkyAndLight';

const isCoarsePointer = () => window.matchMedia('(pointer: coarse)').matches;

export const TownCanvas = () => {
  const isMobile = isCoarsePointer();
  const [dpr, setDpr] = useState(() => Math.max(1, Math.min(window.devicePixelRatio, isMobile ? 1.5 : 2)));
  const onSlow = useCallback((step: number) => setDpr((d) => Math.max(MIN_DPR, d * step)), []);
  const isMeshVisible = useTownStore((s) => s.isMeshVisible);
  const isInferring = useTownStore((s) => s.isInferring);
  const [generation, setGeneration] = useState(0);
  const remount = useCallback(() => setGeneration((g) => g + 1), []);
  return (
    <Canvas
      key={generation}
      frameloop={isInferring ? 'demand' : 'always'}
      shadows={isMobile ? false : 'soft'}
      dpr={dpr}
      camera={{ fov: 50, near: 0.3, far: 220 }}
      gl={{ antialias: !isMobile, powerPreference: 'high-performance' }}
      onCreated={({ gl }) => { gl.toneMappingExposure = 1.08; }}
    >
      <GpuGuard onUnrecoverable={remount} />
      {isInferring ? <FrameGovernor /> : <AdaptiveResolution onSlow={onSlow} />}
      <PlayerController />
      <SkyAndLight hasShadows={!isMobile} />
      <ProceduralTerrain />
      <PlacedPropsLayer />
      <PlotsLayer />
      <ActorsLayer />
      <CreaturesLayer />
      <MemoryRipple />
      <RestoreFx />
      <RitualLayer />
      <LeadTrail />
      <Photographer />
      {isMeshVisible && <MeshOverlay />}
    </Canvas>
  );
};
