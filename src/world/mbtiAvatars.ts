import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { updateGaitMotion, type Gait, type HaulAnimState } from './actorPose';
import type { ActorRuntime } from '../state/actors';
import { lookOf, MBTI, type Mbti } from '../state/looks';

/**
 * MBTI 16Personalities 3D 角色模型加载器与骨骼动画驱动。
 * 模型来源：Taniachi Fractal (Sketchfab, CC-BY-NC-SA-4.0)，位于 public/models/mbti_16personalities_avatars.glb。
 * 加载期间或无 WebGL 环境下自动回退至程序化角色，零阻塞、零报错。
 */
const MODEL_URL = './models/mbti_16personalities_avatars.glb';
const TARGET_HEIGHT_M = 1.72;

export interface MbtiRig {
  root: THREE.Group;
  bones: {
    body?: THREE.Object3D;
    head?: THREE.Object3D;
    armL?: THREE.Object3D;
    armR?: THREE.Object3D;
    legL?: THREE.Object3D;
    legR?: THREE.Object3D;
  };
  rest: Map<THREE.Object3D, THREE.Euler>;
  dispose: () => void;
}

let cachedTemplates: Promise<Map<Mbti, THREE.Object3D>> | null = null;
const upgradedMaterials = new WeakMap<THREE.Material, THREE.MeshStandardMaterial>();
const cachedTemplateBounds = new WeakMap<THREE.Object3D, { scale: number; ox: number; oy: number; oz: number }>();
const tmpBox = new THREE.Box3();
const tmpSize = new THREE.Vector3();
const tmpCenter = new THREE.Vector3();

/** 把 GLB 的 KHR_materials_unlit (MeshBasicMaterial) 升级为带柔和自发光的 PBR 材质，保留色彩并吃进阳光与阴影 */
const upgradeMaterial = (mat: THREE.Material): THREE.Material => {
  const cached = upgradedMaterials.get(mat);
  if (cached) return cached;
  if (!(mat instanceof THREE.MeshBasicMaterial)) return mat;
  const std = new THREE.MeshStandardMaterial({
    name: mat.name,
    color: mat.color.clone(),
    map: mat.map ?? null,
    emissive: mat.map ? new THREE.Color('#ffffff') : mat.color.clone(),
    emissiveMap: mat.map ?? null,
    emissiveIntensity: 0.36,
    roughness: 0.72,
    metalness: 0.06,
    transparent: mat.transparent,
    opacity: mat.opacity,
    alphaTest: mat.alphaTest,
    side: mat.side,
    vertexColors: mat.vertexColors,
  });
  upgradedMaterials.set(mat, std);
  return std;
};

const findTemplates = (scene: THREE.Object3D): Map<Mbti, THREE.Object3D> => {
  const map = new Map<Mbti, THREE.Object3D>();
  scene.traverse((obj) => {
    const match = /^(intj|intp|entj|entp|infj|infp|enfj|enfp|istj|isfj|estj|esfj|istp|isfp|estp|esfp)\s+skeleton/i.exec(obj.name);
    if (!match) return;
    const type = match[1]!.toUpperCase() as Mbti;
    if (!map.has(type)) map.set(type, obj);
  });
  return map;
};

export const loadMbtiTemplates = (): Promise<Map<Mbti, THREE.Object3D>> => {
  if (cachedTemplates) return cachedTemplates;
  cachedTemplates = new Promise<Map<Mbti, THREE.Object3D>>((resolve, reject) => {
    const loader = new GLTFLoader();
    loader.load(
      MODEL_URL,
      (gltf) => resolve(findTemplates(gltf.scene)),
      undefined,
      (err) => {
        cachedTemplates = null;
        reject(err);
      },
    );
  });
  return cachedTemplates;
};

export const mbtiForSeed = (seed: number): Mbti =>
  lookOf(seed)?.type ?? MBTI[Math.abs(Math.trunc(seed)) % MBTI.length]!;

const findBone = (root: THREE.Object3D, pattern: RegExp): THREE.Object3D | undefined => {
  let found: THREE.Object3D | undefined;
  root.traverse((o) => {
    if (!found && pattern.test(o.name)) found = o;
  });
  return found;
};

/** 克隆并归一化单个 MBTI 角色（居中、脚底贴地 y=0、统一身高 1.72m、独立骨骼） */
export const buildMbtiRig = (template: THREE.Object3D): MbtiRig => {
  const cloned = cloneSkinned(template);
  cloned.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.castShadow = true;
    obj.receiveShadow = true;
    if (Array.isArray(obj.material)) obj.material = obj.material.map(upgradeMaterial);
    else if (obj.material) obj.material = upgradeMaterial(obj.material);
  });

  const holder = new THREE.Group();
  holder.add(cloned);

  let bounds = cachedTemplateBounds.get(template);
  if (!bounds) {
    holder.updateMatrixWorld(true);
    tmpBox.setFromObject(cloned);
    tmpBox.getSize(tmpSize);
    tmpBox.getCenter(tmpCenter);
    const scale = tmpSize.y > 0.001 ? TARGET_HEIGHT_M / tmpSize.y : 1;
    bounds = {
      scale,
      ox: -tmpCenter.x * scale,
      oy: -tmpBox.min.y * scale,
      oz: -tmpCenter.z * scale,
    };
    cachedTemplateBounds.set(template, bounds);
  }
  cloned.scale.multiplyScalar(bounds.scale);
  cloned.position.set(
    cloned.position.x + bounds.ox,
    cloned.position.y + bounds.oy,
    cloned.position.z + bounds.oz,
  );

  const bones: MbtiRig['bones'] = {
    body: findBone(cloned, /^body 1/i),
    head: findBone(cloned, /^head_/i),
    armL: findBone(cloned, /^arm l 1/i),
    armR: findBone(cloned, /^arm r 1/i),
    legL: findBone(cloned, /^leg l 1/i),
    legR: findBone(cloned, /^leg r 1/i),
  };
  const rest = new Map<THREE.Object3D, THREE.Euler>();
  for (const bone of Object.values(bones)) {
    if (bone) rest.set(bone, bone.rotation.clone());
  }

  return {
    root: holder,
    bones,
    rest,
    dispose: () => {
      // 共享模板几何与贴图不销毁；仅清空克隆容器引用
      holder.clear();
    },
  };
};

const rot = (rig: MbtiRig, key: keyof MbtiRig['bones'], dx: number, dy = 0, dz = 0) => {
  const b = rig.bones[key];
  const r = b && rig.rest.get(b);
  if (!b || !r) return;
  b.rotation.set(r.x + dx, r.y + dy, r.z + dz);
};

/** 基于真实帧间位移速度与持久化步态相位驱动 MBTI 骨骼动作（走/跑/蹲走/虚弱/合搬/坐姿/倒地） */
export const animateMbtiRig = (
  rig: MbtiRig,
  actor: ActorRuntime,
  t: number,
  dt = 0.016,
  gait?: Gait,
  haul?: HaulAnimState,
) => {
  const isSitting = actor.anim === 'sit' || actor.pose === 'sit' || actor.pose === 'lounge';
  const isDown = actor.pose === 'down' || actor.vitalState === 'downed' || actor.hp === 0;
  const isCrouch = actor.pose === 'crouch';
  const isWeak = actor.pose === 'weakened' || actor.vitalState === 'weakened';
  const isWaving = actor.anim === 'wave' || actor.anim === 'beckon';
  const isClapping = actor.anim === 'clap';
  const isTalking = actor.anim === 'talk';
  const isThinking = actor.anim === 'think' || actor.anim === 'inspect';

  const motion = gait
    ? updateGaitMotion(gait, actor, dt, haul)
    : {
        speed: actor.anim === 'walk' ? 3.5 : 0,
        isMoving: actor.anim === 'walk',
        isSprinting: actor.pose === 'run',
        walkPhase: t * (actor.pose === 'run' ? 12 : 8.5),
      };
  const isHauling = !!haul?.isHauling;
  const straining = isHauling && (haul?.strain01 ?? 0) >= 0.85;
  const s = Math.sin(motion.walkPhase);
  const breathe = Math.sin(t * 2.1) * 0.02;

  const legSwing = isSitting || isDown
    ? 0
    : motion.isMoving
      ? s * (isCrouch ? 0.32 : isWeak ? 0.35 : isHauling ? 0.42 : motion.isSprinting ? 0.85 : 0.55)
      : 0;
  const armSwing = motion.isMoving
    ? s * (isCrouch ? 0.24 : isWeak ? 0.2 : motion.isSprinting ? 0.72 : 0.42)
    : 0;

  rig.root.scale.y = isCrouch ? 0.78 : rig.root.scale.x || 1;
  rig.root.rotation.x = isDown ? -Math.PI / 2 : 0;

  const bodyLean = isSitting
    ? -0.1
    : isHauling
      ? (straining ? 0.32 : 0.2)
      : isCrouch
        ? 0.28
        : isWeak
          ? 0.24
          : motion.isSprinting
            ? 0.16
            : isThinking
              ? 0.12
              : breathe * 0.6;
  const bodyTwist = motion.isMoving && !isHauling ? -s * (motion.isSprinting ? 0.09 : 0.06) : 0;
  const wobble = straining ? Math.sin(t * 16) * 0.045 : motion.isMoving ? s * 0.04 : 0;
  rot(rig, 'body', bodyLean, bodyTwist, wobble);
  rot(
    rig,
    'head',
    isTalking ? Math.sin(t * 7) * 0.08 : isThinking ? 0.15 : breathe,
    isTalking ? Math.sin(t * 3.1) * 0.08 : 0,
    0,
  );

  if (isHauling) {
    rot(rig, 'armL', -1.25 + wobble, 0.15, 0.12);
    rot(rig, 'armR', -1.25 - wobble, -0.15, -0.12);
  } else if (isWaving) {
    rot(rig, 'armR', -1.8, 0, -0.5 + Math.sin(t * 10) * 0.35);
    rot(rig, 'armL', breathe, 0, 0.08);
  } else if (isClapping) {
    rot(rig, 'armR', -1.1, 0, -0.25 + Math.sin(t * 12) * 0.18);
    rot(rig, 'armL', -1.1, 0, 0.25 - Math.sin(t * 12) * 0.18);
  } else {
    rot(rig, 'armL', -armSwing + breathe, 0, 0.06);
    rot(rig, 'armR', armSwing - breathe, 0, -0.06);
  }

  if (isSitting) {
    rot(rig, 'legL', -1.45);
    rot(rig, 'legR', -1.45);
  } else if (isHauling && !motion.isMoving) {
    rot(rig, 'legL', -0.35);
    rot(rig, 'legR', 0.35);
  } else {
    rot(rig, 'legL', legSwing);
    rot(rig, 'legR', -legSwing);
  }

  rig.root.position.y = isDown
    ? 0.22
    : isSitting
      ? -0.32
      : motion.isMoving
        ? Math.abs(s) * (isCrouch ? 0.025 : motion.isSprinting ? 0.075 : 0.05)
        : Math.sin(t * 2.1) * 0.015;
};
