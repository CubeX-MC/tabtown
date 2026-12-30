import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { evaluateSmelterState, stationForCatalog } from '../../packages/core/src/protocol/stations';
import { useTown } from '../app/context';
import { useTownStore } from '../state/useTownStore';
import { air } from './atmosphere';
import { drainDropDust } from './dropJuice';
import { mulberry32 } from './random';
import { heightAt } from './relief';

const POLLEN_COUNT = 44;
const LEAF_COUNT = 12;
const FIREFLY_COUNT = 52;
const MIST_COUNT = 24;
const SMOKE_COUNT = 24;
const DUST_POOL = 48;

interface DustPuff {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  size: number;
}

/**
 * Lightweight instanced atmospheric particle system:
 * - Daytime golden pollen motes & drifting leaves
 * - Dusk/Night pulsing warm-yellow fireflies around meadows, crops, and lamps
 * - Plaza fountain sparkling mist droplets
 * - Campfire & active cooking-stove warm smoke wisps
 * - Landing dust burst ring on artifact drop (`finish_haul`)
 */
export const AtmosphereLayer = () => {
  const town = useTown();
  const level = useTownStore((s) => s.quality.level);
  const pollenRef = useRef<THREE.InstancedMesh>(null);
  const leafRef = useRef<THREE.InstancedMesh>(null);
  const fireflyRef = useRef<THREE.InstancedMesh>(null);
  const fireflyHaloRef = useRef<THREE.InstancedMesh>(null);
  const mistRef = useRef<THREE.InstancedMesh>(null);
  const smokeRef = useRef<THREE.InstancedMesh>(null);
  const dropDustRef = useRef<THREE.InstancedMesh>(null);

  const matrix = useMemo(() => new THREE.Matrix4(), []);
  const quat = useMemo(() => new THREE.Quaternion(), []);
  const euler = useMemo(() => new THREE.Euler(), []);
  const pos = useMemo(() => new THREE.Vector3(), []);
  const scl = useMemo(() => new THREE.Vector3(), []);

  const seeds = useMemo(() => {
    const rng = mulberry32(3950);
    return {
      pollen: Array.from({ length: POLLEN_COUNT }, () => ({
        ox: (rng() - 0.5) * 28,
        oy: 0.6 + rng() * 5.2,
        oz: (rng() - 0.5) * 28,
        phase: rng() * Math.PI * 2,
        speed: 0.4 + rng() * 0.5,
      })),
      leaves: Array.from({ length: LEAF_COUNT }, () => ({
        ox: (rng() - 0.5) * 26,
        oz: (rng() - 0.5) * 26,
        phase: rng() * Math.PI * 2,
        speed: 0.18 + rng() * 0.14,
      })),
      fireflies: Array.from({ length: FIREFLY_COUNT }, (_, i) => {
        // Cluster around meadows, crop beds (8..13, 13..15), and lamp ring (r~12.4)
        let x: number;
        let z: number;
        if (i < 10) {
          x = 8.4 + rng() * 5.2;
          z = 12.6 + rng() * 3.4;
        } else if (i < 26) {
          const a = (i / 14) * Math.PI * 2 + rng() * 0.4;
          const r = 10.6 + rng() * 3.8;
          x = Math.cos(a) * r;
          z = Math.sin(a) * r;
        } else if (i < 38) {
          // Archive corner, library lawn, and portal path
          x = -14.5 + rng() * 11;
          z = -15.5 + rng() * 8;
        } else {
          x = (rng() - 0.5) * 32;
          z = (rng() - 0.5) * 32;
        }
        return { x, y: 0.55 + rng() * 1.9, z, phase: rng() * Math.PI * 2, speed: 0.55 + rng() * 0.5 };
      }),
    };
  }, []);

  const dustPool = useMemo<DustPuff[]>(
    () => Array.from({ length: DUST_POOL }, () => ({ x: 0, y: -99, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 0.45, size: 0.12 })),
    [],
  );
  const smokeSourcesRef = useRef<Array<{ x: number; y: number; z: number }>>([]);
  const lastSmokeScanRef = useRef(0);

  const assets = useMemo(() => ({
    dotGeo: new THREE.OctahedronGeometry(0.055, 0),
    fireflyGeo: new THREE.IcosahedronGeometry(0.085, 0),
    fireflyHaloGeo: new THREE.IcosahedronGeometry(0.21, 0),
    leafGeo: new THREE.BoxGeometry(0.14, 0.025, 0.08),
    mistGeo: new THREE.OctahedronGeometry(0.045, 0),
    smokeGeo: new THREE.IcosahedronGeometry(0.16, 0),
    dustGeo: new THREE.IcosahedronGeometry(0.12, 0),
    pollenMat: new THREE.MeshBasicMaterial({ color: '#fff1b3', transparent: true, opacity: 0.55, depthWrite: false, toneMapped: false }),
    leafMat: new THREE.MeshStandardMaterial({ color: '#d99e4b', roughness: 0.85, metalness: 0 }),
    fireflyMat: new THREE.MeshBasicMaterial({
      color: '#ffe866',
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    }),
    fireflyHaloMat: new THREE.MeshBasicMaterial({
      color: '#ffb82e',
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    }),
    mistMat: new THREE.MeshBasicMaterial({ color: '#e6f7fa', transparent: true, opacity: 0.48, depthWrite: false }),
    smokeMat: new THREE.MeshBasicMaterial({ color: '#f5efe6', transparent: true, opacity: 0.34, depthWrite: false }),
    dustMat: new THREE.MeshBasicMaterial({ color: '#efe2cb', transparent: true, opacity: 0.6, depthWrite: false }),
  }), []);

  useEffect(() => () => {
    Object.values(assets).forEach((item) => item.dispose());
  }, [assets]);

  useFrame(({ clock }, dt) => {
    const t = clock.elapsedTime;
    const night = air.night.value;
    const dayFactor = Math.max(0, 1 - night * 1.45);
    const fireflyFactor = Math.max(0, Math.min(1, (night - 0.18) / 0.45));
    const px = town.self.pos.x;
    const pz = town.self.pos.z;

    // 1. Daytime golden pollen motes
    if (pollenRef.current) {
      pollenRef.current.visible = dayFactor > 0.05 && level !== 'low';
      assets.pollenMat.opacity = dayFactor * 0.52;
      if (pollenRef.current.visible) {
        for (let i = 0; i < POLLEN_COUNT; i += 1) {
          const s = seeds.pollen[i]!;
          const x = px + s.ox + Math.sin(t * s.speed + s.phase) * 1.1;
          const z = pz + s.oz + Math.cos(t * s.speed * 0.8 + s.phase) * 1.1;
          const y = heightAt(x, z) + s.oy + Math.sin(t * 0.9 + s.phase) * 0.35;
          const pulse = 0.65 + 0.4 * Math.sin(t * 2.1 + s.phase);
          pos.set(x, y, z);
          scl.setScalar(pulse);
          quat.identity();
          matrix.compose(pos, quat, scl);
          pollenRef.current.setMatrixAt(i, matrix);
        }
        pollenRef.current.instanceMatrix.needsUpdate = true;
      }
    }

    // 2. Slow tumbling drifting leaves during day
    if (leafRef.current) {
      leafRef.current.visible = dayFactor > 0.1 && level !== 'low';
      if (leafRef.current.visible) {
        for (let i = 0; i < LEAF_COUNT; i += 1) {
          const s = seeds.leaves[i]!;
          const fall = ((t * s.speed + s.phase) % 1);
          const x = px + s.ox + Math.sin(t * 0.85 + s.phase) * 1.8;
          const z = pz + s.oz + Math.cos(t * 0.65 + s.phase) * 1.4;
          const y = heightAt(x, z) + 5.2 * (1 - fall) + 0.15;
          const fade = Math.min(1, fall * 4, (1 - fall) * 4);
          pos.set(x, y, z);
          euler.set(t * 1.3 + s.phase, t * 1.7, Math.sin(t * 2 + s.phase) * 0.7);
          quat.setFromEuler(euler);
          scl.setScalar(fade * dayFactor);
          matrix.compose(pos, quat, scl);
          leafRef.current.setMatrixAt(i, matrix);
        }
        leafRef.current.instanceMatrix.needsUpdate = true;
      }
    }

    // 3. Dusk & Night pulsing warm-yellow fireflies (core + soft additive glow halo)
    if (fireflyRef.current) {
      fireflyRef.current.visible = fireflyFactor > 0.04;
      assets.fireflyMat.opacity = fireflyFactor * 0.96;
      if (fireflyHaloRef.current) {
        fireflyHaloRef.current.visible = fireflyFactor > 0.04;
        assets.fireflyHaloMat.opacity = fireflyFactor * 0.34;
      }
      if (fireflyRef.current.visible) {
        for (let i = 0; i < FIREFLY_COUNT; i += 1) {
          const s = seeds.fireflies[i]!;
          const x = s.x + Math.sin(t * s.speed + s.phase) * 0.95;
          const z = s.z + Math.cos(t * s.speed * 0.78 + s.phase) * 0.95;
          const y = heightAt(x, z) + s.y + Math.sin(t * 1.35 + s.phase) * 0.28;
          const pulse = 0.65 + 0.75 * Math.pow(Math.max(0, Math.sin(t * 2.6 + s.phase * 2.1)), 2);
          pos.set(x, y, z);
          scl.setScalar(pulse * fireflyFactor);
          quat.identity();
          matrix.compose(pos, quat, scl);
          fireflyRef.current.setMatrixAt(i, matrix);
          fireflyHaloRef.current?.setMatrixAt(i, matrix);
        }
        fireflyRef.current.instanceMatrix.needsUpdate = true;
        if (fireflyHaloRef.current) fireflyHaloRef.current.instanceMatrix.needsUpdate = true;
      }
    }

    // 4. Sparkling fountain mist droplets around plaza fountain (0, 0)
    if (mistRef.current) {
      for (let i = 0; i < MIST_COUNT; i += 1) {
        const p = (t * 0.45 + i / MIST_COUNT) % 1;
        const a = i * 2.399 + t * 0.15;
        const r = 1.2 + p * 2.1;
        pos.set(Math.cos(a) * r, 0.85 + Math.sin(p * Math.PI) * 1.55, Math.sin(a) * r);
        const s = (1 - p) * 0.9 + 0.15;
        scl.setScalar(s);
        quat.identity();
        matrix.compose(pos, quat, scl);
        mistRef.current.setMatrixAt(i, matrix);
      }
      mistRef.current.instanceMatrix.needsUpdate = true;
    }

    // 5. Warm rising smoke wisps from lit campfires & burning cooking stoves (cached scan every 500ms, zero per-frame alloc)
    if (smokeRef.current) {
      const nowMs = Date.now();
      const sources = smokeSourcesRef.current;
      if (level !== 'low' && nowMs - lastSmokeScanRef.current >= 500) {
        lastSmokeScanRef.current = nowMs;
        sources.length = 0;
        const arts = useTownStore.getState().artifacts;
        for (const a of arts) {
          if (!a.pos || a.dismantled) continue;
          if (Math.hypot(a.pos.x - px, a.pos.z - pz) > 45) continue;
          if (a.catalogId === 'campfire_hearth') {
            sources.push({ x: a.pos.x, y: heightAt(a.pos.x, a.pos.z) + 0.72, z: a.pos.z });
          } else if (a.catalogId === 'cooking_stove') {
            const st = a.station ?? stationForCatalog(a.catalogId, nowMs);
            if (st?.kind === 'smelter' && evaluateSmelterState(st.smelter, nowMs).isBurning) {
              sources.push({ x: a.pos.x + 0.24, y: heightAt(a.pos.x, a.pos.z) + 1.62, z: a.pos.z - 0.22 });
            }
          }
        }
      }
      smokeRef.current.visible = sources.length > 0 && level !== 'low';
      if (smokeRef.current.visible) {
        for (let i = 0; i < SMOKE_COUNT; i += 1) {
          const src = sources[i % sources.length]!;
          const p = (t * 0.34 + (i / SMOKE_COUNT) * 1.7) % 1;
          pos.set(
            src.x + Math.sin(t * 1.2 + i * 1.9) * 0.18 + p * 0.35,
            src.y + p * 2.15,
            src.z + Math.cos(t * 1.0 + i * 1.3) * 0.16,
          );
          const s = (0.45 + p * 0.95) * (1 - p * 0.55);
          scl.setScalar(s);
          euler.set(0, t * 0.4 + i, 0);
          quat.setFromEuler(euler);
          matrix.compose(pos, quat, scl);
          smokeRef.current.setMatrixAt(i, matrix);
        }
        smokeRef.current.instanceMatrix.needsUpdate = true;
      }
    }

    // 6. Drop-landing dust puff bursts (`finish_haul`)
    if (dropDustRef.current) {
      const incoming = drainDropDust();
      for (const ev of incoming) {
        const count = 8;
        for (let k = 0; k < count; k += 1) {
          const slot = dustPool.find((d) => d.life <= 0);
          if (!slot) break;
          const a = (k / count) * Math.PI * 2 + Math.random() * 0.25;
          const r = Math.max(0.35, ev.radiusM * 0.65);
          slot.x = ev.x + Math.cos(a) * r;
          slot.y = heightAt(ev.x, ev.z) + 0.08;
          slot.z = ev.z + Math.sin(a) * r;
          slot.vx = Math.cos(a) * 1.35;
          slot.vy = 0.65 + Math.random() * 0.45;
          slot.vz = Math.sin(a) * 1.35;
          slot.maxLife = 0.42 + Math.random() * 0.14;
          slot.life = slot.maxLife;
          slot.size = 0.8 + Math.random() * 0.45;
        }
      }
      const cdt = Math.min(dt, 0.08);
      let anyAlive = false;
      for (let i = 0; i < DUST_POOL; i += 1) {
        const d = dustPool[i]!;
        if (d.life <= 0) {
          pos.set(0, -99, 0);
          scl.setScalar(0.001);
        } else {
          anyAlive = true;
          d.life -= cdt;
          d.x += d.vx * cdt;
          d.y += d.vy * cdt;
          d.z += d.vz * cdt;
          d.vx *= 0.92;
          d.vz *= 0.92;
          d.vy -= 1.4 * cdt;
          const k = Math.max(0, d.life / d.maxLife);
          pos.set(d.x, d.y, d.z);
          scl.setScalar(d.size * k * (1.2 - k * 0.4));
        }
        quat.identity();
        matrix.compose(pos, quat, scl);
        dropDustRef.current.setMatrixAt(i, matrix);
      }
      dropDustRef.current.visible = anyAlive;
      if (anyAlive) dropDustRef.current.instanceMatrix.needsUpdate = true;
    }
  });

  return (
    <group name="atmosphere-layer">
      <instancedMesh ref={pollenRef} args={[assets.dotGeo, assets.pollenMat, POLLEN_COUNT]} frustumCulled={false} renderOrder={2} />
      <instancedMesh ref={leafRef} args={[assets.leafGeo, assets.leafMat, LEAF_COUNT]} frustumCulled={false} renderOrder={2} />
      <instancedMesh ref={fireflyHaloRef} args={[assets.fireflyHaloGeo, assets.fireflyHaloMat, FIREFLY_COUNT]} frustumCulled={false} renderOrder={3} />
      <instancedMesh ref={fireflyRef} args={[assets.fireflyGeo, assets.fireflyMat, FIREFLY_COUNT]} frustumCulled={false} renderOrder={4} />
      <instancedMesh ref={mistRef} args={[assets.mistGeo, assets.mistMat, MIST_COUNT]} frustumCulled={false} renderOrder={2} />
      <instancedMesh ref={smokeRef} args={[assets.smokeGeo, assets.smokeMat, SMOKE_COUNT]} frustumCulled={false} renderOrder={2} />
      <instancedMesh ref={dropDustRef} args={[assets.dustGeo, assets.dustMat, DUST_POOL]} frustumCulled={false} renderOrder={3} visible={false} />
    </group>
  );
};
