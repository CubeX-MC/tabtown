import { useEffect } from 'react';
import { createAmbience, type Ambience, type SoundScene } from '../app/ambience';
import { useTown } from '../app/context';
import { isAmbienceOn, soundContext } from '../app/sounds';
import type { TownClient } from '../app/townClient';
import { chunkAt, chunkCenter } from '../types/world';
import { air } from '../world/atmosphere';
import { regionOf } from '../world/biomes';
import { LANDMARKS, layoutOf, roomAt } from '../world/layout';

const TICK_MS = 500;
const CENTER = '0_0';

/** 最近的水面：中心喷泉，或所在区块的池塘 */
const waterDistance = (x: number, z: number): number => {
  const chunk = chunkAt({ x, z });
  const { wonder } = layoutOf(chunk);
  const center = chunkCenter(chunk);
  const pond = wonder?.kind === 'pond' ? Math.hypot(x - center.x - wonder.x, z - center.z - wonder.z) : Infinity;
  return Math.min(pond, chunk === CENTER ? Math.hypot(x - LANDMARKS.fountain.x, z - LANDMARKS.fountain.z) : Infinity);
};
const sceneOf = (town: TownClient): SoundScene => {
  const { x, z } = town.self.pos;
  const { biome } = regionOf(chunkAt({ x, z }));
  return { night: air.night.value, isRaining: town.clock.weather() === 'rain', isIndoors: roomAt(x, z) !== null, waterM: waterDistance(x, z), green: Math.min(1, biome.grass * (1 - biome.snow)) };
};

/** 背景里的风雨虫鸟；标签页切走或在设置里关掉时静音 */
export const AmbientSound = () => {
  const town = useTown();
  useEffect(() => {
    let ambience: Ambience | null = null;
    const tick = () => {
      const isWanted = isAmbienceOn() && !document.hidden;
      if (!ambience && !isWanted) return;
      const ctx = soundContext();
      if (!ctx) return;
      ambience ??= createAmbience(ctx);
      ambience.update(isWanted ? sceneOf(town) : null);
    };
    const timer = window.setInterval(tick, TICK_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
      ambience?.close();
    };
  }, [town]);
  return null;
};
