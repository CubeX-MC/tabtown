import { useEffect, useRef } from 'react';
import { memo } from 'react';
import * as THREE from 'three';
import { BUBBLE_STYLE, layoutLabel, NAME_STYLE, paintLabel, WORLD_PER_PX, type LabelLayout, type TextStyle } from './textSprite';

/**
 * 所有角色名牌/气泡/活动标签合并为一个实例化批次：
 * 图集 CanvasTexture（仅文本变化时重绘、限频上传）+ 单个 InstancedBufferGeometry 网格 = 1 次 draw call。
 */
export type LabelStyleId = 'name' | 'bubble' | 'activity';
const STYLES: Record<LabelStyleId, TextStyle> = {
  name: NAME_STYLE,
  bubble: BUBBLE_STYLE,
  activity: { ...NAME_STYLE, size: 17, color: '#fffceb', background: 'rgba(29,65,61,0.88)', padding: 6 },
};

const ATLAS_W = 2048;
const ATLAS_H = 1024;
const PIXEL_SCALE = 1.2;
const MAX_LABELS = 192;
const UPLOAD_INTERVAL_MS = 80;

interface Shelf { y: number; h: number; x: number; }
interface Slot { key: string; x: number; y: number; allocW: number; allocH: number; wPx: number; hPx: number; textKey: string; layout: LabelLayout; }
interface Candidate {
  key: string; style: LabelStyleId; text: string; badge?: string;
  x: number; y: number; z: number; scale: number; opacity: number; priority: number;
  slot: Slot | null;
}

let canvas: HTMLCanvasElement | null = null;
let ctx: CanvasRenderingContext2D | null = null;
let texture: THREE.CanvasTexture | null = null;
let atlasDirty = false;
let lastUploadAt = -Infinity;
let shelves: Shelf[] = [];
const slots = new Map<string, Slot>();

const ensureAtlas = (): boolean => {
  if (ctx && canvas) return true;
  if (typeof document === 'undefined') return false;
  canvas = document.createElement('canvas');
  canvas.width = ATLAS_W;
  canvas.height = ATLAS_H;
  ctx = canvas.getContext('2d');
  if (!ctx) return false;
  texture = new THREE.CanvasTexture(canvas);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return true;
};

const pack = (w: number, h: number): { x: number; y: number } | null => {
  if (w > ATLAS_W || h > ATLAS_H) return null;
  for (const shelf of shelves) {
    if (shelf.x + w <= ATLAS_W && h <= shelf.h) {
      const x = shelf.x;
      shelf.x += w;
      return { x, y: shelf.y };
    }
  }
  const last = shelves[shelves.length - 1];
  const top = last ? last.y + last.h : 0;
  if (top + h > ATLAS_H) return null;
  shelves.push({ x: w, y: top, h });
  return { x: 0, y: top };
};

const resetAtlas = (): void => {
  if (ctx && canvas) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, ATLAS_W, ATLAS_H);
  }
  shelves = [];
  slots.clear();
  atlasDirty = true;
};

const prepareSlot = (c: Candidate): Slot | null => {
  if (!ctx) return null;
  const textKey = `${c.style}|${c.badge ?? ''}|${c.text}`;
  let slot = slots.get(c.key);
  if (slot && slot.textKey === textKey) return slot;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const layout = layoutLabel(ctx, STYLES[c.style], c.text, c.badge);
  const wPx = Math.max(1, Math.ceil(layout.width * PIXEL_SCALE));
  const hPx = Math.max(1, Math.ceil(layout.height * PIXEL_SCALE));
  if (slot && (wPx > slot.allocW || hPx > slot.allocH)) slot = undefined;
  if (!slot) {
    const rect = pack(wPx, hPx);
    if (!rect) return null;
    slot = { key: c.key, x: rect.x, y: rect.y, allocW: wPx, allocH: hPx, wPx, hPx, textKey: '', layout };
    slots.set(c.key, slot);
  }
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(slot.x, slot.y, slot.allocW, slot.allocH);
  ctx.restore();
  ctx.save();
  ctx.setTransform(PIXEL_SCALE, 0, 0, PIXEL_SCALE, slot.x, slot.y);
  paintLabel(ctx, STYLES[c.style], layout, c.badge);
  ctx.restore();
  slot.textKey = textKey;
  slot.layout = layout;
  slot.wPx = wPx;
  slot.hPx = hPx;
  atlasDirty = true;
  return slot;
};

// ---------- mesh / geometry ----------
/**
 * 材质与图集资源按引用计数懒创建：首个 LabelBatchMesh 挂载时 acquire，最后一个卸载（或 Canvas 重挂）时
 * release 并完整 dispose 材质/CanvasTexture，并清空图集状态，下次挂载再重建。
 */
let material: THREE.ShaderMaterial | null = null;
let atlasRefs = 0;

const createLabelMaterial = (): THREE.ShaderMaterial => new THREE.ShaderMaterial({
  uniforms: { atlas: { value: null } },
  vertexShader: [
    'attribute vec3 iPos;',
    'attribute vec2 iSize;',
    'attribute vec4 iUv;',
    'attribute float iOpacity;',
    'varying vec2 vUv;',
    'varying float vOpacity;',
    'void main() {',
    '  vec4 mv = modelViewMatrix * vec4(iPos, 1.0);',
    '  mv.xy += vec2(position.x - 0.5, position.y) * iSize;',
    '  gl_Position = projectionMatrix * mv;',
    '  vUv = vec2(mix(iUv.x, iUv.z, position.x), mix(iUv.y, iUv.w, position.y));',
    '  vOpacity = iOpacity;',
    '}',
  ].join('\n'),
  fragmentShader: [
    'uniform sampler2D atlas;',
    'varying vec2 vUv;',
    'varying float vOpacity;',
    'void main() {',
    '  vec4 tex = texture2D(atlas, vUv);',
    '  float alpha = tex.a * vOpacity;',
    '  if (alpha < 0.01) discard;',
    '  gl_FragColor = vec4(tex.rgb, alpha);',
    '}',
  ].join('\n'),
  transparent: true,
  depthWrite: false,
  depthTest: true,
  toneMapped: false,
  fog: false,
});

let activeMesh: THREE.Mesh | null = null;
let posAttr: THREE.InstancedBufferAttribute | null = null;
let sizeAttr: THREE.InstancedBufferAttribute | null = null;
let uvAttr: THREE.InstancedBufferAttribute | null = null;
let opacityAttr: THREE.InstancedBufferAttribute | null = null;

const makeGeometry = (): THREE.InstancedBufferGeometry => {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const attr = (size: number) => new THREE.InstancedBufferAttribute(new Float32Array(MAX_LABELS * size), size).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('iPos', attr(3));
  geometry.setAttribute('iSize', attr(2));
  geometry.setAttribute('iUv', attr(4));
  geometry.setAttribute('iOpacity', attr(1));
  geometry.instanceCount = 0;
  return geometry;
};

// ---------- per-frame collection ----------
const pool: Candidate[] = [];
let candidateCount = 0;
let budget = 72;
const picked: Candidate[] = [];
let frameSeq = 0;

export const labelBatch = {
  setBudget(max: number): void {
    budget = Math.max(0, Math.min(MAX_LABELS, Math.floor(max)));
  },
  begin(): void {
    candidateCount = 0;
    frameSeq += 1;
  },
  push(
    key: string, style: LabelStyleId, text: string, badge: string | undefined,
    x: number, y: number, z: number, scale: number, opacity: number, priority: number,
  ): void {
    if (candidateCount >= MAX_LABELS * 3) return;
    let c = pool[candidateCount];
    if (!c) {
      c = { key: '', style: 'name', text: '', badge: undefined, x: 0, y: 0, z: 0, scale: 1, opacity: 1, priority: 0, slot: null };
      pool[candidateCount] = c;
    }
    c.key = key; c.style = style; c.text = text; c.badge = badge;
    c.x = x; c.y = y; c.z = z; c.scale = scale; c.opacity = opacity; c.priority = priority; c.slot = null;
    candidateCount += 1;
  },
  end(): void {
    const mesh = activeMesh;
    const geom = mesh?.geometry as THREE.InstancedBufferGeometry | undefined;
    if (!mesh || !geom || !posAttr || !sizeAttr || !uvAttr || !opacityAttr) return;
    if (candidateCount === 0 || budget === 0) {
      geom.instanceCount = 0;
      if (atlasDirty && texture && performance.now() - lastUploadAt >= UPLOAD_INTERVAL_MS) {
        texture.needsUpdate = true;
        atlasDirty = false;
        lastUploadAt = performance.now();
      }
      return;
    }
    picked.length = 0;
    for (let i = 0; i < candidateCount; i += 1) picked.push(pool[i]!);
    picked.sort((a, b) => a.priority - b.priority);
    const limit = Math.min(budget, picked.length);
    let resetUsed = false;
    for (let i = 0; i < limit; i += 1) {
      const c = picked[i]!;
      const slot = prepareSlot(c);
      if (!slot && !resetUsed) {
        resetAtlas();
        resetUsed = true;
        i = -1;
        continue;
      }
      c.slot = slot;
    }
    let count = 0;
    for (let i = 0; i < limit; i += 1) {
      const c = picked[i]!;
      const slot = c.slot;
      if (!slot) continue;
      posAttr.setXYZ(count, c.x, c.y, c.z);
      sizeAttr.setXY(count, slot.layout.width * WORLD_PER_PX * c.scale, slot.layout.height * WORLD_PER_PX * c.scale);
      uvAttr.setXYZW(count, slot.x / ATLAS_W, 1 - (slot.y + slot.hPx) / ATLAS_H, (slot.x + slot.wPx) / ATLAS_W, 1 - slot.y / ATLAS_H);
      opacityAttr.setX(count, c.opacity);
      count += 1;
    }
    geom.instanceCount = count;
    posAttr.needsUpdate = true;
    sizeAttr.needsUpdate = true;
    uvAttr.needsUpdate = true;
    opacityAttr.needsUpdate = true;
    if (atlasDirty && texture) {
      const now = performance.now();
      if (now - lastUploadAt >= UPLOAD_INTERVAL_MS) {
        texture.needsUpdate = true;
        atlasDirty = false;
        lastUploadAt = now;
      }
    }
  },
  reset(): void {
    resetAtlas();
    lastUploadAt = -Infinity;
    frameSeq = 0;
  },
  get debug() { return { slots: slots.size, candidates: candidateCount, budget, frameSeq }; },
};

/** 增加图集引用；首次引用时创建材质与（可用时的）图集画布。 */
export const acquireLabelAtlas = (): void => {
  atlasRefs += 1;
  if (!material) material = createLabelMaterial();
  ensureAtlas();
};

/** 释放图集引用；最后一个引用释放时完整 dispose 材质、CanvasTexture 并清空图集状态。 */
export const releaseLabelAtlas = (): void => {
  if (atlasRefs === 0) return;
  atlasRefs -= 1;
  if (atlasRefs > 0) return;
  if (activeMesh) detach(activeMesh);
  texture?.dispose();
  material?.dispose();
  material = null;
  texture = null;
  canvas = null;
  ctx = null;
  shelves = [];
  slots.clear();
  atlasDirty = false;
  lastUploadAt = -Infinity;
  candidateCount = 0;
};

/** 调试/测试用：当前引用计数与是否持有 GPU 资源句柄。 */
export const labelAtlasStats = (): { refs: number; hasMaterial: boolean; hasTexture: boolean; slots: number } => ({
  refs: atlasRefs,
  hasMaterial: material !== null,
  hasTexture: texture !== null,
  slots: slots.size,
});

const createMesh = (): THREE.Mesh => {
  const mesh = new THREE.Mesh(makeGeometry(), material ?? (material = createLabelMaterial()));
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  mesh.matrixAutoUpdate = false;
  mesh.name = 'label-batch';
  return mesh;
};

const attach = (mesh: THREE.Mesh): void => {
  activeMesh = mesh;
  const geometry = mesh.geometry as THREE.InstancedBufferGeometry;
  posAttr = geometry.getAttribute('iPos') as THREE.InstancedBufferAttribute;
  sizeAttr = geometry.getAttribute('iSize') as THREE.InstancedBufferAttribute;
  uvAttr = geometry.getAttribute('iUv') as THREE.InstancedBufferAttribute;
  opacityAttr = geometry.getAttribute('iOpacity') as THREE.InstancedBufferAttribute;
  if (ensureAtlas() && material) material.uniforms.atlas!.value = texture;
};

const detach = (mesh: THREE.Mesh): void => {
  if (activeMesh === mesh) {
    activeMesh = null;
    posAttr = null; sizeAttr = null; uvAttr = null; opacityAttr = null;
  }
};

/**
 * 挂载时在 effect 中 acquire/创建网格并挂到分组下，卸载时 detach、释放几何与图集引用。
 * 在 effect 内成对执行，StrictMode 的双重挂载也能保持引用计数平衡。
 */
export const LabelBatchMesh = memo(() => {
  const group = useRef<THREE.Group>(null);
  useEffect(() => {
    const host = group.current;
    acquireLabelAtlas();
    const mesh = createMesh();
    host?.add(mesh);
    attach(mesh);
    return () => {
      detach(mesh);
      host?.remove(mesh);
      mesh.geometry.dispose();
      releaseLabelAtlas();
    };
  }, []);
  return <group ref={group} />;
});
LabelBatchMesh.displayName = 'LabelBatchMesh';