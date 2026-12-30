/**
 * Charming low-poly first-person right-hand / held-item viewmodel.
 * Anchored inside the player's collision cylinder (z = -0.36m, depth-tested)
 * so it never clips into solid walls while matching the player's palette.
 */
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { discLabelColor } from '../../packages/core/src/protocol/mediaRelic';
import { heldItemOf, type ItemSlot } from '../../packages/core/src/protocol/items';
import { useTown } from '../app/context';
import { useTownStore } from '../state/useTownStore';
import { ITEM_VISUALS } from './itemCatalog';
import { pointer } from './pointer';

const SWING_MS = 220;
const USE_MS = 180;

const SKIN_PALETTE = ['#f4c6a0', '#e8ad80', '#c48a5e', '#fbdcc2'];
const SLEEVE_PALETTE = ['#5b7fa6', '#6b8e6b', '#9b6b5d', '#7c6fa0', '#c9934a'];

const heldCacheKey = (slot: ItemSlot | null): string => {
  if (!slot) return 'empty';
  if (slot.kind === 'artifact') return `art:${slot.artifactId}`;
  if (slot.relic) return `relic:${slot.itemId}:${slot.relic.id}`;
  return `item:${slot.itemId}`;
};

interface PropMeshSpec {
  group: THREE.Group;
  dispose: () => void;
}

const buildHeldProp = (slot: ItemSlot | null): PropMeshSpec => {
  const group = new THREE.Group();
  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const add = (geo: THREE.BufferGeometry, color: string | number, pos: [number, number, number], rot: [number, number, number] = [0, 0, 0], roughness = 0.72) => {
    geos.push(geo);
    const mat = new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.05, flatShading: true });
    mats.push(mat);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.rotation.set(rot[0], rot[1], rot[2]);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    group.add(mesh);
  };

  if (slot?.kind === 'item') {
    const vis = ITEM_VISUALS[slot.itemId];
    if (slot.itemId === 'disc_relic') {
      const labelHex = discLabelColor(slot.relic?.id ?? slot.relic?.title ?? 'disc');
      add(new THREE.CylinderGeometry(0.072, 0.072, 0.009, 18), '#262220', [0, 0.036, 0], [Math.PI * 0.44, 0.12, -0.18], 0.55);
      add(new THREE.CylinderGeometry(0.03, 0.03, 0.011, 14), labelHex, [0, 0.036, 0], [Math.PI * 0.44, 0.12, -0.18], 0.65);
      add(new THREE.CylinderGeometry(0.007, 0.007, 0.013, 8), '#f4efe4', [0, 0.036, 0], [Math.PI * 0.44, 0.12, -0.18], 0.6);
    } else if (slot.itemId === 'book_relic') {
      add(new THREE.BoxGeometry(0.095, 0.125, 0.028), vis.primary, [0, 0.055, -0.01], [-0.15, -0.35, -0.06], 0.78);
      add(new THREE.BoxGeometry(0.088, 0.116, 0.02), '#f4ecdc', [0.004, 0.055, -0.01], [-0.15, -0.35, -0.06], 0.88);
    } else if (slot.itemId === 'floppy_relic') {
      add(new THREE.BoxGeometry(0.092, 0.092, 0.012), vis.primary, [0, 0.045, 0], [-0.12, -0.22, -0.05], 0.62);
      add(new THREE.BoxGeometry(0.052, 0.028, 0.014), '#d5dde4', [0, 0.072, 0], [-0.12, -0.22, -0.05], 0.35);
      add(new THREE.BoxGeometry(0.064, 0.034, 0.014), '#f4efe4', [0, 0.022, 0], [-0.12, -0.22, -0.05], 0.85);
    } else if (slot.itemId === 'timber' || slot.itemId === 'stick') {
      add(new THREE.CylinderGeometry(0.026, 0.03, 0.16, 7), vis.primary, [0, 0.06, -0.01], [0.22, 0.2, -0.4], 0.85);
      add(new THREE.CylinderGeometry(0.022, 0.022, 0.005, 7), vis.secondary, [0.03, 0.125, 0.01], [0.22, 0.2, -0.4], 0.85);
    } else if (slot.itemId === 'stone' || slot.itemId === 'iron_ore' || slot.itemId === 'charcoal') {
      add(new THREE.DodecahedronGeometry(0.054, 0), vis.primary, [0, 0.048, -0.01], [0.3, 0.5, 0.2], 0.9);
    } else if (slot.itemId === 'iron_ingot') {
      add(new THREE.BoxGeometry(0.09, 0.034, 0.048), vis.primary, [0, 0.036, 0], [0.1, -0.45, -0.08], 0.35);
    } else if (slot.itemId === 'wheat_seed' || slot.itemId === 'herb_seed') {
      add(new THREE.SphereGeometry(0.044, 7, 6), vis.primary, [0, 0.04, 0], [0, 0, 0], 0.85);
    } else if (slot.itemId === 'wheat' || slot.itemId === 'herb') {
      add(new THREE.ConeGeometry(0.028, 0.14, 5), vis.primary, [0, 0.07, 0], [0.1, 0, -0.22], 0.8);
    } else if (slot.itemId === 'berry' || slot.itemId === 'bread' || slot.itemId === 'cooked_meat' || slot.itemId === 'raw_meat' || slot.itemId === 'egg' || slot.itemId === 'cooked_egg' || slot.itemId === 'herb_tea') {
      add(new THREE.SphereGeometry(0.046, 8, 7), vis.primary, [0, 0.042, 0], [0, 0, 0], 0.65);
    } else {
      add(new THREE.BoxGeometry(0.068, 0.068, 0.068), vis.primary, [0, 0.046, -0.01], [0.25, -0.4, -0.1], 0.68);
    }
  } else if (slot?.kind === 'artifact') {
    add(new THREE.OctahedronGeometry(0.056, 0), '#7ec4bd', [0, 0.05, 0], [0.2, 0.4, 0], 0.6);
  }

  return {
    group,
    dispose: () => {
      geos.forEach((g) => g.dispose());
      mats.forEach((m) => m.dispose());
    },
  };
};

export const FirstPersonHand = () => {
  const town = useTown();
  const camera = useThree((s) => s.camera);
  const rootRef = useRef<THREE.Group>(null);
  const armPivotRef = useRef<THREE.Group>(null);
  const cameraMode = useTownStore((s) => s.cameraMode);
  const vitalState = useTownStore((s) => s.vitalState);
  const held = useTownStore((s) => heldItemOf(s.inventory));
  const seed = town.self.avatarSeed;
  const isCalm = useMemo(
    () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
    [],
  );

  const skinColor = SKIN_PALETTE[Math.abs(seed) % SKIN_PALETTE.length]!;
  const sleeveColor = SLEEVE_PALETTE[Math.abs(Math.floor(seed / 7)) % SLEEVE_PALETTE.length]!;
  const propKey = heldCacheKey(held);
  const propSpec = useMemo(() => buildHeldProp(held), [propKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => propSpec.dispose(), [propSpec]);

  const armGeos = useMemo(() => ({
    hand: new THREE.BoxGeometry(0.068, 0.064, 0.088),
    sleeve: new THREE.BoxGeometry(0.076, 0.072, 0.14),
    cuff: new THREE.BoxGeometry(0.08, 0.076, 0.022),
  }), []);
  const armMats = useMemo(() => ({
    hand: new THREE.MeshStandardMaterial({ color: skinColor, roughness: 0.82, flatShading: true }),
    sleeve: new THREE.MeshStandardMaterial({ color: sleeveColor, roughness: 0.88, flatShading: true }),
    cuff: new THREE.MeshStandardMaterial({ color: '#f4ecde', roughness: 0.9, flatShading: true }),
  }), [skinColor, sleeveColor]);

  useEffect(() => () => {
    Object.values(armGeos).forEach((g) => g.dispose());
    Object.values(armMats).forEach((m) => m.dispose());
  }, [armGeos, armMats]);

  const walkPhase = useRef(0);
  const visible = cameraMode === '1p' && vitalState !== 'downed';

  useFrame(({ clock }, dt) => {
    const root = rootRef.current;
    const pivot = armPivotRef.current;
    if (!root || !pivot || !visible) return;

    // Anchor cleanly to camera inside the player's 0.45m collision radius so depth-test never clips walls.
    root.position.copy(camera.position);
    root.quaternion.copy(camera.quaternion);

    const isWalking = town.self.anim === 'walk' && !isCalm;
    if (isWalking) walkPhase.current += Math.min(dt, 0.1) * (town.self.pose === 'run' ? 12.5 : 8.5);
    const breath = isCalm ? 0 : Math.sin(clock.elapsedTime * 1.9) * 0.004;
    const bobX = isWalking ? Math.cos(walkPhase.current) * 0.012 : 0;
    const bobY = isWalking ? Math.abs(Math.sin(walkPhase.current)) * 0.014 : 0;

    const now = performance.now();
    const swingAge = now - pointer.handSwingAt;
    const useAge = now - pointer.handUseAt;
    let swingRotX = 0;
    let swingRotZ = 0;
    let swingPosZ = 0;
    let swingPosY = 0;

    if (swingAge >= 0 && swingAge < SWING_MS) {
      const p = swingAge / SWING_MS;
      const arc = Math.sin(p * Math.PI);
      swingRotX = -arc * 0.78;
      swingRotZ = arc * 0.52;
      swingPosZ = -arc * 0.08;
      swingPosY = arc * 0.03;
    } else if (useAge >= 0 && useAge < USE_MS) {
      const p = useAge / USE_MS;
      const dip = Math.sin(p * Math.PI);
      swingRotX = -dip * 0.28;
      swingPosZ = -dip * 0.05;
      swingPosY = -dip * 0.025;
    }

    pivot.position.set(0.24 + bobX, -0.21 + breath + bobY + swingPosY, -0.35 + swingPosZ);
    pivot.rotation.set(-0.08 + swingRotX, -0.14, 0.06 + swingRotZ);
  });

  if (!visible) return null;
  return (
    <group ref={rootRef} renderOrder={10}>
      <group ref={armPivotRef}>
        <mesh geometry={armGeos.sleeve} material={armMats.sleeve} position={[0.02, -0.025, 0.115]} />
        <mesh geometry={armGeos.cuff} material={armMats.cuff} position={[0.01, -0.015, 0.042]} />
        <mesh geometry={armGeos.hand} material={armMats.hand} position={[0, -0.005, -0.008]} />
        <primitive object={propSpec.group} position={[-0.01, 0.022, -0.045]} />
      </group>
    </group>
  );
};
