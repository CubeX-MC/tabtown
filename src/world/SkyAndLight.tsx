import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useTown } from '../app/context';
import { useTownStore } from '../state/useTownStore';
import { chunkAt } from '../types/world';
import { air, isRichFinish, sunlight } from './atmosphere';
import { regionOf } from './biomes';
import { skyAt } from './dayCycle';
import { glowMaterial } from './geometry';
import { grainTexture } from './noiseTexture';
import { mulberry32 } from './random';
import { SHADOW_DEPTH_M, SHADOW_RANGE_M as SHADOW_RANGE } from './richShading';
import { lightDirection, orbAt, SKY_VERTEX, skyFragment, type Orb } from './sky';
import { COZY_PALETTE } from './palette';

const SKY_RADIUS = 150;
const LIGHT_DISTANCE = 46;
const UP = new THREE.Vector3(0, 1, 0);
const RAIN_COUNT = 500;
const RAIN_AREA = 40;
const RAIN_HEIGHT = 18;
/** 雨后石面多久变湿、多久晾干 */
const SOAK_RATE = 0.35;
const DRY_RATE = 0.05;
/** 云山层数：超高、一般 */
const RICH_BANKS = 4;
const PLAIN_BANKS = 2;

const rainGeometry = (): THREE.BufferGeometry => {
  const rng = mulberry32(9);
  const points = Array.from({ length: RAIN_COUNT }, () => {
    const x = (rng() - 0.5) * RAIN_AREA;
    const y = rng() * RAIN_HEIGHT;
    const z = (rng() - 0.5) * RAIN_AREA;
    return [x, y, z, x, y + 0.5, z];
  }).flat();
  return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
};

export const SkyAndLight = ({ shadow }: { shadow: number }) => {
  const town = useTown();
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const shadowCache = useRef({ snapX: NaN, snapZ: NaN, at: -Infinity });
  const sun = useRef<THREE.DirectionalLight>(null);
  const hemi = useRef<THREE.HemisphereLight>(null);
  const dome = useRef<THREE.Mesh>(null);
  const rain = useRef<THREE.LineSegments>(null);

  const isRich = isRichFinish();
  const uniforms = useMemo(() => ({
    top: air.skyTop, horizon: air.skyHorizon, orb: air.orbTint, orbDir: air.orbWay,
    night: { value: 0 }, rain: { value: 0 }, time: { value: 0 }, aurora: { value: 0 }, grain: { value: grainTexture() },
  }), []);
  const orb = useMemo<Orb>(() => ({ dir: new THREE.Vector3(), isMoon: false, strength: 1 }), []);
  const aim = useMemo(() => ({ dir: new THREE.Vector3(), right: new THREE.Vector3(), up: new THREE.Vector3(), at: new THREE.Vector3() }), []);
  const skyTint = useMemo(() => ({ color: new THREE.Color('#cfe6ea'), mix: 0 }), []);
  const mix = useMemo(() => new THREE.Color(), []);
  const drops = useMemo(rainGeometry, []);
  const fog = useMemo(() => new THREE.Fog('#dcebe6', 54, 140), []);
  const stars = useRef<THREE.Points>(null);
  const starGeo = useMemo(() => { const rng = mulberry32(42); const pts = Array.from({ length: 420 }, () => { const a = rng() * Math.PI * 2; const e = Math.asin(rng() * 0.95); const r = 140; return [Math.cos(a) * Math.cos(e) * r, Math.sin(e) * r + 4, Math.sin(a) * Math.cos(e) * r]; }).flat(); return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)); }, []);

  useEffect(() => {
    scene.fog = fog;
    return () => {
      scene.fog = null;
      drops.dispose();
      starGeo.dispose();
    };
  }, [scene, fog, drops, starGeo]);

  // 静态阴影缓存：手动标记 needsUpdate，避免每帧把整个静态世界重绘进阴影贴图。
  useEffect(() => {
    if (shadow <= 0) return;
    const previous = gl.shadowMap.autoUpdate;
    gl.shadowMap.autoUpdate = false;
    gl.shadowMap.needsUpdate = true;
    return () => {
      gl.shadowMap.autoUpdate = previous;
      gl.shadowMap.needsUpdate = true;
    };
  }, [gl, shadow]);

  useFrame(({ clock }, dt) => {
    const seconds = town.clock.seconds();
    const { from, to, k } = skyAt(seconds);
    const isRaining = town.clock.weather() === 'rain';
    const dim = isRaining ? 0.65 : 1;
    uniforms.top.value.set(from.top).lerp(mix.set(to.top), k).multiplyScalar(dim);
    uniforms.horizon.value.set(from.horizon).lerp(mix.set(to.horizon), k).multiplyScalar(dim);
    // 每片区域的天色：走过去时慢慢换
    const { biome } = regionOf(chunkAt(town.self.pos));
    const ease = Math.min(1, dt * 0.8);
    skyTint.color.lerp(mix.set(biome.sky), ease);
    skyTint.mix += (biome.skyMix - skyTint.mix) * ease;
    const level = (c: THREE.Color) => Math.max(c.r, c.g, c.b);
    uniforms.horizon.value.lerp(mix.copy(skyTint.color).multiplyScalar(level(uniforms.horizon.value)), skyTint.mix);
    uniforms.top.value.lerp(mix.copy(skyTint.color).multiplyScalar(level(uniforms.top.value) * 0.8), skyTint.mix * 0.4);
    const glow = THREE.MathUtils.lerp(from.glow, to.glow, k);
    fog.color.copy(uniforms.horizon.value);
    const isIso = useTownStore.getState().viewMode === 'iso25d';
    fog.near = isIso ? 82 : 52;
    fog.far = isIso ? 190 : 128;
    uniforms.aurora.value += (biome.snow - uniforms.aurora.value) * ease;
    air.wet.value += (Number(isRaining) - air.wet.value) * Math.min(1, dt * (isRaining ? SOAK_RATE : DRY_RATE));
    glowMaterial.color.setScalar(0.68 + glow * 0.44);
    const night = THREE.MathUtils.clamp((glow - 0.45) / 0.5, 0, 1);
    air.night.value = night;
    air.cloud.value = (isRaining ? 0.06 : 0.2) * (1 - night);
    orbAt(seconds, orb);
    uniforms.orbDir.value.copy(orb.dir);
    uniforms.orb.value.set(from.sun).lerp(mix.set(to.sun), k);
    uniforms.night.value += (Number(orb.isMoon) - uniforms.night.value) * Math.min(1, dt * 1.5);
    uniforms.rain.value += (Number(isRaining) - uniforms.rain.value) * Math.min(1, dt * 0.6);
    uniforms.time.value = clock.elapsedTime;
    dome.current?.position.copy(camera.position);
    if (stars.current) { stars.current.position.copy(camera.position); const m = stars.current.material as THREE.PointsMaterial; m.opacity = Math.max(0, THREE.MathUtils.lerp(from.glow, to.glow, k) - 0.55) * (isRaining ? 0.2 : 1); }
    if (hemi.current) {
      hemi.current.intensity = THREE.MathUtils.lerp(from.ambient, to.ambient, k);
      // 天光偏向天顶的冷色，和太阳的暖色拉开；地面反光随昼夜柔和过渡，避免死黑阴影
      hemi.current.color.set(from.fill).lerp(mix.set(to.fill), k);
      hemi.current.groundColor
        .set(COZY_PALETTE.lighting.hemiGroundBounce)
        .lerp(mix.set('#8f7564'), THREE.MathUtils.clamp(glow - 0.25, 0, 0.55) * 0.65)
        .lerp(mix.set('#3d4360'), night * 0.72);
    }
    const { x, z } = town.self.pos;
    if (sun.current) {
      sunlight.current = sun.current;
      sun.current.intensity = THREE.MathUtils.lerp(from.sunIntensity, to.sunIntensity, k) * dim * orb.strength;
      sun.current.color.copy(uniforms.orb.value);
      // 阴影相机按贴图格子对齐移动，走动时影子边缘不会爬行
      lightDirection(orb.dir, aim.dir);
      aim.right.crossVectors(UP, aim.dir).normalize();
      aim.up.crossVectors(aim.dir, aim.right);
      const texel = (SHADOW_RANGE * 2) / (shadow || 1024);
      const snap = (axis: THREE.Vector3) => Math.round((x * axis.x + z * axis.z) / texel) * texel;
      const snapRight = snap(aim.right);
      const snapUp = snap(aim.up);
      const depth = x * aim.dir.x + z * aim.dir.z;
      aim.at.set(0, 0, 0).addScaledVector(aim.right, snapRight).addScaledVector(aim.up, snapUp).addScaledVector(aim.dir, depth);
      sun.current.target.position.copy(aim.at);
      sun.current.position.copy(aim.at).addScaledVector(aim.dir, LIGHT_DISTANCE);
      sun.current.target.updateMatrixWorld();
      if (shadow > 0) {
        const cache = shadowCache.current;
        const nowMs = performance.now();
        const hauling = useTownStore.getState().activeHauls.length > 0;
        const movedSnap = Math.abs(cache.snapX - snapRight) > 1e-3 || Math.abs(cache.snapZ - snapUp) > 1e-3;
        const intervalMs = hauling ? 80 : 1000;
        if (movedSnap || nowMs - cache.at >= intervalMs) {
          gl.shadowMap.needsUpdate = true;
          cache.snapX = snapRight; cache.snapZ = snapUp; cache.at = nowMs;
        }
      }
    }
    if (rain.current) {
      rain.current.visible = isRaining;
      rain.current.position.set(x, (rain.current.position.y - dt * 14) % (RAIN_HEIGHT / 3), z);
    }
  });

  return (
    <>
      <hemisphereLight ref={hemi} groundColor={COZY_PALETTE.lighting.hemiGroundBounce} />
      <directionalLight
        ref={sun}
        name="town-sun"
        castShadow={shadow > 0}
        shadow-mapSize={[shadow || 1024, shadow || 1024]}
        shadow-bias={-0.00035}
        shadow-normalBias={0.035}
        shadow-camera-left={-SHADOW_RANGE}
        shadow-camera-right={SHADOW_RANGE}
        shadow-camera-top={SHADOW_RANGE}
        shadow-camera-bottom={-SHADOW_RANGE}
        shadow-camera-far={SHADOW_DEPTH_M}
      />
      {/* 天幕最后画：被地面与房屋挡住的部分不用算 */}
      <mesh ref={dome} renderOrder={1} frustumCulled={false}>
        <sphereGeometry args={[SKY_RADIUS, 32, 20]} />
        <shaderMaterial args={[{ uniforms, vertexShader: SKY_VERTEX, fragmentShader: skyFragment(isRich ? RICH_BANKS : PLAIN_BANKS), side: THREE.BackSide, depthWrite: false, fog: false }]} />
      </mesh>
      <points ref={stars} geometry={starGeo} frustumCulled={false}>
        <pointsMaterial color="#eaf0ff" size={0.55} sizeAttenuation transparent opacity={0} depthWrite={false} fog={false} />
      </points>
      <lineSegments ref={rain} geometry={drops} visible={false} frustumCulled={false}>
        <lineBasicMaterial color="#cfe3ea" transparent opacity={0.45} />
      </lineSegments>
    </>
  );
};
