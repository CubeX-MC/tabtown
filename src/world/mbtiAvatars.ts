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

/**
 * Measure real skinned vertex bounds in world space.
 * `Box3.setFromObject` only transforms each geometry's unskinned bounding box, which for the
 * packed GLB templates misses skeleton/armature offsets and produces badly centered rigs.
 */
const measureMeshBounds = (root: THREE.Object3D): THREE.Box3 => {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const vertex = new THREE.Vector3();
  let any = false;
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const position = mesh.geometry.getAttribute('position');
    if (!position) return;
    for (let i = 0; i < position.count; i += 1) {
      mesh.getVertexPosition(i, vertex);
      vertex.applyMatrix4(mesh.matrixWorld);
      box.expandByPoint(vertex);
      any = true;
    }
  });
  return any ? box : new THREE.Box3(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, TARGET_HEIGHT_M, 0.5));
};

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
    // GLTFLoader 会把节点名里的空白 sanitize 成下划线（intj skeleton → intj_skeleton），两种写法都要认
    const match = /^(intj|intp|entj|entp|infj|infp|enfj|enfp|istj|isfj|estj|esfj|istp|isfp|estp|esfp)[\s_]+skeleton/i.exec(obj.name);
    if (!match) return;
    const type = match[1]!.toUpperCase() as Mbti;
    if (!map.has(type)) map.set(type, obj);
  });
  return map;
};

import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const FAR_PROXY_HEIGHT_M = 1.72;
const farProxies = new Map<Mbti, THREE.BufferGeometry>();
const texPixelCache = new WeakMap<THREE.Texture, { data: Uint8ClampedArray; w: number; h: number } | null>();

const srgbToLinear = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

const pixelsOf = (tex: THREE.Texture | null | undefined): { data: Uint8ClampedArray; w: number; h: number } | null => {
  if (!tex || typeof document === 'undefined') return null;
  if (texPixelCache.has(tex)) return texPixelCache.get(tex) ?? null;
  const img = tex.image as (CanvasImageSource & { width?: number; height?: number }) | undefined;
  const width = Number(img?.width ?? 0);
  const height = Number(img?.height ?? 0);
  if (!img || width <= 0 || height <= 0) {
    texPixelCache.set(tex, null);
    return null;
  }
  try {
    const scale = Math.min(1, 256 / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const pixels = { data: ctx.getImageData(0, 0, canvas.width, canvas.height).data, w: canvas.width, h: canvas.height };
    texPixelCache.set(tex, pixels);
    return pixels;
  } catch {
    texPixelCache.set(tex, null);
    return null;
  }
};

/**
 * 静态远景代理：把模板所有网格烘焙成一份带顶点色的无蒙皮几何体。
 * 颜色从原贴图按顶点 UV 采样（线性空间），远处失去细节但保留配色与轮廓。
 */
const buildFarProxy = (template: THREE.Object3D): THREE.BufferGeometry | null => {
  if (typeof document === 'undefined') return null;
  const rootInverse = new THREE.Matrix4().copy(template.matrixWorld).invert();
  const rel = new THREE.Matrix4();
  const normalMatrix = new THREE.Matrix3();
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  template.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
    const material = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    if (!material) return;
    rel.multiplyMatrices(rootInverse, obj.matrixWorld);
    normalMatrix.getNormalMatrix(rel);
    const source = obj.geometry.index ? obj.geometry.toNonIndexed() : obj.geometry;
    const pos = source.getAttribute('position');
    if (!pos) { if (source !== obj.geometry) source.dispose(); return; }
    const uv = source.getAttribute('uv');
    let normal = source.getAttribute('normal');
    if (!normal) { source.computeVertexNormals(); normal = source.getAttribute('normal'); }
    const base = (material as THREE.MeshStandardMaterial).color ?? new THREE.Color(1, 1, 1);
    const tex = (material as THREE.MeshStandardMaterial).map;
    const pixels = pixelsOf(tex);
    const flipY = tex ? tex.flipY : true;
    for (let i = 0; i < pos.count; i += 1) {
      v.fromBufferAttribute(pos, i).applyMatrix4(rel);
      positions.push(v.x, v.y, v.z);
      if (normal) { n.fromBufferAttribute(normal, i).applyMatrix3(normalMatrix).normalize(); } else { n.set(0, 1, 0); }
      normals.push(n.x, n.y, n.z);
      if (pixels && uv) {
        let u = uv.getX(i); let w = uv.getY(i);
        if (flipY) w = 1 - w;
        u -= Math.floor(u); w -= Math.floor(w);
        const px = Math.min(pixels.w - 1, Math.max(0, Math.round(u * (pixels.w - 1))));
        const py = Math.min(pixels.h - 1, Math.max(0, Math.round(w * (pixels.h - 1))));
        const idx = (py * pixels.w + px) * 4;
        colors.push(
          base.r * srgbToLinear(pixels.data[idx]! / 255),
          base.g * srgbToLinear(pixels.data[idx + 1]! / 255),
          base.b * srgbToLinear(pixels.data[idx + 2]! / 255),
        );
      } else {
        colors.push(base.r, base.g, base.b);
      }
    }
    if (source !== obj.geometry) source.dispose();
  });
  if (!positions.length) return null;
  // 归一化：居中到脚底 y=0、统一身高（与 buildMbtiRig 的近景归一化保持一致）
  const box = new THREE.Box3();
  for (let i = 0; i < positions.length; i += 3) box.expandByPoint(v.set(positions[i]!, positions[i + 1]!, positions[i + 2]!));
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const scale = size.y > 0.001 ? FAR_PROXY_HEIGHT_M / size.y : 1;
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] = (positions[i]! - center.x) * scale;
    positions[i + 1] = (positions[i + 1]! - box.min.y) * scale;
    positions[i + 2] = (positions[i + 2]! - center.z) * scale;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeBoundingSphere();
  return geometry;
};

/** 同一骨架、同一材质的 SkinnedMesh 合并成一个，降低每个近景角色的绘制调用（不影响骨骼动画）。 */
const optimizeSkinnedTemplate = (template: THREE.Object3D): void => {
  const rootInverse = new THREE.Matrix4().copy(template.matrixWorld).invert();
  const rel = new THREE.Matrix4();
  const identity = new THREE.Matrix4();
  const groups = new Map<string, { meshes: THREE.SkinnedMesh[]; material: THREE.Material; skeleton: THREE.Skeleton; bind: THREE.Matrix4 }>();
  template.traverse((obj) => {
    if (!(obj instanceof THREE.SkinnedMesh) || !obj.skeleton || Array.isArray(obj.material)) return;
    rel.multiplyMatrices(rootInverse, obj.matrixWorld);
    // 只合并处于骨架根坐标系同一位置（通常是单位变换）的网格
    if (!rel.equals(identity) && rel.elements.some((value, i) => Math.abs(value - identity.elements[i]!) > 1e-4)) return;
    const bindKey = obj.bindMatrix.elements.map((value) => value.toFixed(4)).join(',');
    const key = `${obj.material.uuid}|${obj.skeleton.uuid}|${bindKey}|${obj.parent?.uuid ?? ''}`;
    const hit = groups.get(key);
    if (hit) hit.meshes.push(obj);
    else groups.set(key, { meshes: [obj], material: obj.material, skeleton: obj.skeleton, bind: obj.bindMatrix });
  });
  for (const group of groups.values()) {
    if (group.meshes.length < 2) continue;
    const first = group.meshes[0]!;
    const parent = first.parent;
    if (!parent) continue;
    const prepared: THREE.BufferGeometry[] = [];
    const attributeSets = group.meshes.map((mesh) => mesh.geometry.getAttribute('position') ? mesh.geometry : null);
    if (attributeSets.some((geo) => !geo)) continue;
    const common = (attributeSets.filter(Boolean) as THREE.BufferGeometry[])
      .map((geo) => new Set(Object.keys(geo.attributes)))
      .reduce((acc, set) => new Set([...acc].filter((name) => set.has(name))));
    if (!common.has('position') || !common.has('skinIndex') || !common.has('skinWeight')) continue;
    let failed = false;
    for (const mesh of group.meshes) {
      const geo = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
      for (const name of Object.keys(geo.attributes)) if (!common.has(name)) geo.deleteAttribute(name);
      for (const name of common) if (!geo.getAttribute(name)) failed = true;
      if (failed) { geo.dispose(); break; }
      prepared.push(geo);
    }
    if (failed) { prepared.forEach((geo) => geo.dispose()); continue; }
    const merged = mergeGeometries(prepared, false);
    prepared.forEach((geo) => geo.dispose());
    if (!merged) continue;
    const combined = new THREE.SkinnedMesh(merged, group.material);
    combined.name = first.name;
    combined.position.copy(first.position);
    combined.quaternion.copy(first.quaternion);
    combined.scale.copy(first.scale);
    combined.bindMode = first.bindMode;
    combined.bind(group.skeleton, group.bind);
    parent.add(combined);
    for (const mesh of group.meshes) {
      parent.remove(mesh);
      mesh.geometry.dispose();
    }
  }
};

export const getFarProxy = (type: Mbti): THREE.BufferGeometry | undefined => farProxies.get(type);
const finalizeTemplates = (scene: THREE.Object3D): Map<Mbti, THREE.Object3D> => {
  const templates = findTemplates(scene);
  scene.updateMatrixWorld(true);
  for (const [type, template] of templates) {
    template.updateMatrixWorld(true);
    const proxy = buildFarProxy(template);
    if (proxy) farProxies.set(type, proxy);
    optimizeSkinnedTemplate(template);
  }
  return templates;
};

export const loadMbtiTemplates = (): Promise<Map<Mbti, THREE.Object3D>> => {
  if (cachedTemplates) return cachedTemplates;
  cachedTemplates = new Promise<Map<Mbti, THREE.Object3D>>((resolve, reject) => {
    const loader = new GLTFLoader();
    loader.load(
      MODEL_URL,
      (gltf) => {
        try {
          resolve(finalizeTemplates(gltf.scene));
        } catch (err) {
          cachedTemplates = null;
          reject(err);
        }
      },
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
    // 角色使用接触阴影贴片；真实阴影 pass 对每角色 4–18 个蒙皮网格是最大的一笔重复绘制
    obj.castShadow = false;
    obj.receiveShadow = true;
    if (Array.isArray(obj.material)) obj.material = obj.material.map(upgradeMaterial);
    else if (obj.material) obj.material = upgradeMaterial(obj.material);
  });

  const holder = new THREE.Group();
  holder.add(cloned);

  let bounds = cachedTemplateBounds.get(template);
  if (!bounds) {
    holder.updateMatrixWorld(true);
    // Measure real skinned rest-pose bounds (grid-packed GLB templates carry large armature offsets).
    tmpBox.copy(measureMeshBounds(holder));
    tmpBox.getSize(tmpSize);
    const scale = tmpSize.y > 0.001 ? TARGET_HEIGHT_M / tmpSize.y : 1;
    cloned.scale.multiplyScalar(scale);
    holder.updateMatrixWorld(true);
    // Re-measure after scaling so the holder-space translation centers the real rendered vertices.
    tmpBox.copy(measureMeshBounds(holder));
    tmpBox.getCenter(tmpCenter);
    bounds = {
      scale,
      ox: -tmpCenter.x,
      oy: -tmpBox.min.y,
      oz: -tmpCenter.z,
    };
    cachedTemplateBounds.set(template, bounds);
  } else {
    cloned.scale.multiplyScalar(bounds.scale);
  }
  cloned.position.x += bounds.ox;
  cloned.position.y += bounds.oy;
  cloned.position.z += bounds.oz;

  // 节点名经 GLTFLoader sanitize 后空格变成下划线（arm l 1 → arm_l_1），兼容两种形式
  const bones: MbtiRig['bones'] = {
    body: findBone(cloned, /^body[ _]1/i),
    head: findBone(cloned, /^head_/i),
    armL: findBone(cloned, /^arm[ _]l[ _]1/i),
    armR: findBone(cloned, /^arm[ _]r[ _]1/i),
    legL: findBone(cloned, /^leg[ _]l[ _]1/i),
    legR: findBone(cloned, /^leg[ _]r[ _]1/i),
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
      // 共享模板几何与贴图不销毁；克隆出来的骨骼纹理必须各自释放，否则角色离开后显存不回收
      const skeletons = new Set<THREE.Skeleton>();
      holder.traverse((obj) => { if (obj instanceof THREE.SkinnedMesh && obj.skeleton) skeletons.add(obj.skeleton); });
      skeletons.forEach((skeleton) => skeleton.dispose());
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
