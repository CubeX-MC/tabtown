import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useTown } from '../app/context';
import { useTownStore } from '../state/useTownStore';
import { portalPosition } from './layout';
import { heightAt } from './relief';
import { findRoute, type Waypoint } from './route';

const STARS = 26;
const GAP_M = 1.15;
const FLOW_RATE = 1.6;
/** 目标太远时先指向最近的传送门 */
const PORTAL_BEYOND_M = 140;

const REROUTE_MS = 900;

/** 沿折线走 along 米后的位置；超出终点返回 false */
const pointAlong = (from: Waypoint, path: readonly Waypoint[], along: number, out: Waypoint): boolean => {
  let at = from;
  let left = along;
  for (const next of path) {
    const length = Math.hypot(next.x - at.x, next.z - at.z);
    if (left <= length && length > 0) {
      out.x = at.x + ((next.x - at.x) * left) / length;
      out.z = at.z + ((next.z - at.z) * left) / length;
      return true;
    }
    left -= length;
    at = next;
  }
  return false;
};

/** 星光指引线：一串光点从脚下绕过房屋，流向线索所在 */
export const LeadTrail = () => {
  const town = useTown();
  const isActive = useTownStore((s) => s.lead !== null);
  const mesh = useRef<THREE.InstancedMesh>(null);
  const matrix = useMemo(() => new THREE.Matrix4(), []);
  const { geometry, material } = useMemo(() => ({
    geometry: new THREE.OctahedronGeometry(0.17, 0),
    material: new THREE.MeshBasicMaterial({ color: '#ffe9a8', transparent: true, opacity: 0.95, toneMapped: false, fog: false }),
  }), []);
  useEffect(() => () => {
    geometry.dispose();
    material.dispose();
  }, [geometry, material]);
  const path = useRef<Waypoint[]>([]);
  useEffect(() => {
    if (!isActive) return undefined;
    // 寻路放在定时器里，渲染循环只负责摆放光点
    const reroute = () => {
      const { lead, chunk } = useTownStore.getState();
      if (!lead) return;
      const { pos } = town.self;
      const goal = Math.hypot(lead.x - pos.x, lead.z - pos.z) > PORTAL_BEYOND_M ? portalPosition(chunk) : lead;
      path.current = findRoute(pos, goal, { goalRadiusM: 0 }) ?? [goal];
    };
    reroute();
    const timer = setInterval(reroute, REROUTE_MS);
    return () => clearInterval(timer);
  }, [isActive, town]);
  const spot = useMemo<Waypoint>(() => ({ x: 0, z: 0 }), []);
  useFrame(({ clock }) => {
    if (!mesh.current) return;
    const { pos } = town.self;
    const flow = (clock.elapsedTime * FLOW_RATE) % 1;
    for (let i = 0; i < STARS; i += 1) {
      const along = (i + flow) * GAP_M + 0.8;
      const isVisible = pointAlong(pos, path.current, along, spot);
      const twinkle = isVisible ? 0.7 + 0.5 * Math.sin(clock.elapsedTime * 5 + i * 1.7) : 0;
      matrix.makeScale(twinkle, twinkle, twinkle);
      matrix.setPosition(spot.x, heightAt(spot.x, spot.z) + 0.35 + Math.sin(i * 0.9 + clock.elapsedTime * 2) * 0.08, spot.z);
      mesh.current.setMatrixAt(i, matrix);
    }
    mesh.current.instanceMatrix.needsUpdate = true;
  });
  return isActive ? <instancedMesh ref={mesh} args={[geometry, material, STARS]} frustumCulled={false} /> : null;
};
