import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useShallow } from 'zustand/react/shallow';
import { actors } from '../state/actors';
import { ritualViews } from '../state/fx';
import { requiredOf } from '../state/overlays';
import { useTownStore } from '../state/useTownStore';
import type { PlacedProp } from '../types/protocol';
import { RITUAL_RADIUS } from '../types/world';
import { createRisingMaterial } from './fxMaterials';
import { mulberry32 } from './random';
import { heightAt } from './relief';

const MAX_BEAMS = 6;
const CHEST_Y = 1.05;
const CORE_Y = 0.6;
const SPARKS = 70;
const UP = new THREE.Vector3(0, 1, 0);

const sparkGeometry = () => {
  const rng = mulberry32(5);
  const points: number[] = [];
  const phases: number[] = [];
  for (let i = 0; i < SPARKS; i += 1) {
    const angle = rng() * Math.PI * 2;
    const reach = Math.sqrt(rng()) * RITUAL_RADIUS;
    points.push(Math.cos(angle) * reach, 0, Math.sin(angle) * reach);
    phases.push(rng());
  }
  return new THREE.BufferGeometry()
    .setAttribute('position', new THREE.Float32BufferAttribute(points, 3))
    .setAttribute('phase', new THREE.Float32BufferAttribute(phases, 1));
};

/** 蓝图脚下的光圈：每多一人亮一档、微粒升得更快，并从每人胸口连一条光束到基座 */
const RitualCircle = ({ prop }: { prop: PlacedProp }) => {
  const beams = useRef<THREE.Group>(null);
  const arc = useRef<THREE.Mesh>(null);
  const parts = useMemo(() => ({
    ring: new THREE.RingGeometry(RITUAL_RADIUS - 0.14, RITUAL_RADIUS, 64).rotateX(-Math.PI / 2),
    disc: new THREE.CircleGeometry(RITUAL_RADIUS - 0.14, 48).rotateX(-Math.PI / 2),
    beam: new THREE.CylinderGeometry(0.035, 0.09, 1, 6, 1, true),
    sparks: sparkGeometry(),
  }), []);
  const materials = useMemo(() => {
    const glow = (opacity: number, color = '#ffe2a0') => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, toneMapped: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
    return { ring: glow(0.5), disc: glow(0.06), beam: glow(0.75), progress: glow(0.95, '#fff3cf'), sparks: createRisingMaterial({ color: '#ffe2a0', speed: 0.15, height: 2.6, size: 6, opacity: 0.5 }) };
  }, []);
  useEffect(() => () => {
    Object.values(parts).forEach((g) => g.dispose());
    Object.values(materials).forEach((m) => m.dispose());
  }, [parts, materials]);
  const math = useMemo(() => ({ from: new THREE.Vector3(), to: new THREE.Vector3(0, CORE_Y, 0), dir: new THREE.Vector3() }), []);
  const required = requiredOf(prop);
  const time = useRef(0);

  useFrame(({ clock }, dt) => {
    const view = ritualViews.map.get(prop.id);
    const present = view?.present ?? [];
    const level = Math.min(1, present.length / required);
    materials.ring.opacity = 0.35 + level * 0.6 + Math.sin(clock.elapsedTime * (1.5 + level * 4)) * 0.08;
    materials.disc.opacity = 0.05 + level * 0.16;
    time.current += dt * (1 + level * 5); // 累加而非直接乘速度，人数变化时微粒不会跳动
    materials.sparks.uniforms.time!.value = time.current;
    materials.sparks.uniforms.opacity!.value = 0.35 + level * 0.65;
    if (arc.current) arc.current.scale.setScalar(Math.max(0.001, view?.progress ?? 0));
    beams.current?.children.forEach((beam, i) => {
      const actor = present[i] ? actors.get(present[i]) : undefined;
      beam.visible = !!actor;
      if (!actor) return;
      math.from.set(actor.pos.x - prop.pos.x, CHEST_Y, actor.pos.z - prop.pos.z);
      math.dir.subVectors(math.to, math.from);
      const length = Math.max(0.01, math.dir.length());
      beam.position.copy(math.from).addScaledVector(math.dir, 0.5);
      beam.scale.set(1, length, 1);
      beam.quaternion.setFromUnitVectors(UP, math.dir.divideScalar(length));
    });
  });

  return (
    <group position={[prop.pos.x, heightAt(prop.pos.x, prop.pos.z), prop.pos.z]}>
      <mesh geometry={parts.ring} material={materials.ring} position={[0, 0.12, 0]} />
      <mesh geometry={parts.disc} material={materials.disc} position={[0, 0.1, 0]} />
      <mesh ref={arc} geometry={parts.ring} material={materials.progress} position={[0, 0.14, 0]} />
      <points geometry={parts.sparks} material={materials.sparks} frustumCulled={false} />
      <group ref={beams}>
        {Array.from({ length: MAX_BEAMS }, (_, i) => <mesh key={i} geometry={parts.beam} material={materials.beam} visible={false} />)}
      </group>
    </group>
  );
};

export const RitualLayer = () => {
  const blueprints = useTownStore(useShallow((s) => s.props.filter((p) => p.activationState === 'blueprint').map((p) => p.id)));
  const { props } = useTownStore.getState();
  return <>{blueprints.map((id) => <RitualCircle key={id} prop={props.find((p) => p.id === id)!} />)}</>;
};
