import { Canvas } from '@react-three/fiber';
import { useCallback, useEffect, useMemo, useState } from 'react';
import * as THREE from 'three';
import { patchTown, useTownStore } from '../state/useTownStore';
import { PerfSampler } from '../ui/PerfHud';
import { AmbientAudioDriver } from './AmbientAudioDriver';
import { AmbientMotes } from './AmbientMotes';
import { AnimalsLayer } from './AnimalsLayer';
import { ArtifactsLayer } from './ArtifactsLayer';
import { AtmosphereLayer } from './AtmosphereLayer';
import { BuildingsLayer } from './BuildingsLayer';
import { UnifiedPropsLayer } from './UnifiedPropsLayer';
import { FarmingLayer } from './FarmingLayer';
import { MeadowDecorLayer } from './MeadowDecorLayer';
import { setFinish } from './atmosphere';
import { ActorsLayer } from './ActorMesh';
import { CreaturesLayer } from './CreaturesLayer';
import { FirstPersonHand } from './FirstPersonHand';
import { FootDust } from './FootDust';
import { GrassLayer } from './GrassLayer';
import { HaulAnimator } from './haulAnimator';
import { LampLight } from './LampLight';
import { LeadTrail } from './LeadTrail';
import { loadMbtiTemplates } from './mbtiAvatars';
import { MemoryRipple } from './MemoryRipple';
import { MeshOverlay } from './MeshOverlay';
import { NativeBeams } from './NativeBeams';
import { Photographer } from './Photographer';
import { PlacedPropsLayer } from './PlacedPropsLayer';
import { PlayerController } from './PlayerController';
import { PlotsLayer } from './PlotsLayer';
import { PostPipeline } from './PostPipeline';
import { ProceduralTerrain } from './ProceduralTerrain';
import { PROFILES } from './quality';
import { AdaptiveResolution, FrameGovernor, GpuGuard, MIN_DPR } from './RenderGuards';
import { RestoreFx } from './RestoreFx';
import { RitualLayer } from './RitualLayer';
import { SkyAndLight } from './SkyAndLight';
import { WorldItemsLayer } from './WorldItemsLayer';

const isCoarsePointer = () => window.matchMedia('(pointer: coarse)').matches;

export const TownCanvas = () => {
  const isMobile = isCoarsePointer();
  const { choice, level } = useTownStore((s) => s.quality);
  const profile = PROFILES[level];
  // 着色器在画布重建后的第一帧编译，须赶在那之前定好
  useMemo(() => setFinish(profile.hasPost), [profile]);
  const [scale, setScale] = useState(1);
  useEffect(() => setScale(1), [level]);
  useEffect(() => { loadMbtiTemplates().catch(() => {}); }, []);
  const dpr = Math.max(MIN_DPR, Math.min(window.devicePixelRatio, profile.maxDpr) * scale);
  const onSlow = useCallback((step: number) => {
    // 自动画质：分辨率降过一次仍跟不上，就整档降到低
    if (choice === 'auto' && level !== 'low' && scale < 1) return patchTown({ quality: { choice, level: 'low' } });
    setScale((s) => s * step);
  }, [choice, level, scale]);
  const isMeshVisible = useTownStore((s) => s.isMeshVisible);
  const isInferring = useTownStore((s) => s.isInferring);
  const [generation, setGeneration] = useState(0);
  const remount = useCallback(() => setGeneration((g) => g + 1), []);
  return (
    <Canvas
      key={`${generation}:${level}`}
      frameloop={isInferring ? 'demand' : 'always'}
      shadows={profile.shadow ? 'soft' : false}
      dpr={dpr}
      camera={{ fov: 50, near: 0.15, far: 220 }}
      gl={{ antialias: !isMobile, powerPreference: 'high-performance' }}
      onCreated={({ gl }) => Object.assign(gl, { toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.06 })}
      onContextMenu={(e) => e.preventDefault()}
    >
      <GpuGuard onUnrecoverable={remount} />
      <PerfSampler />
      {isInferring ? <FrameGovernor /> : <AdaptiveResolution onSlow={onSlow} />}
      <PlayerController />
      <FirstPersonHand />
      <HaulAnimator />
      <SkyAndLight shadow={profile.shadow} />
      <ProceduralTerrain hasLeafCards={profile.hasLeafCards} />
      <MeadowDecorLayer />
      {profile.tufts > 0 && <GrassLayer count={profile.tufts} blades={profile.blades} />}
      {profile.motes > 0 && <AmbientMotes count={profile.motes} />}
      <AtmosphereLayer />
      <AmbientAudioDriver />
      {profile.hasPost && <PostPipeline />}
      <LampLight />
      <BuildingsLayer />
      <UnifiedPropsLayer />
      <PlacedPropsLayer />
      <WorldItemsLayer />
      <FarmingLayer />
      <AnimalsLayer />
      <ArtifactsLayer />
      <PlotsLayer />
      <ActorsLayer />
      <NativeBeams />
      <FootDust />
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
