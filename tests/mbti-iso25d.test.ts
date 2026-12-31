import * as THREE from 'three';
import { describe, expect, test } from 'vitest';
import { lookSeed } from '../src/state/looks';
import { createActor } from '../src/state/actors';
import { useTownStore } from '../src/state/useTownStore';
import { cycleRenderView, toggleIso25d, toggleView } from '../src/world/controls/keyboard';
import { animateMbtiRig, buildMbtiRig, mbtiForSeed } from '../src/world/mbtiAvatars';
import { BUBBLE_STYLE, createTextSprite, NAME_STYLE, wrap } from '../src/world/textSprite';

const makeFakeTemplate = () => {
  const root = new THREE.Group();
  root.name = 'enfj skeleton_58';
  const body = new THREE.Group(); body.name = 'body 1_44';
  const head = new THREE.Group(); head.name = 'head_14';
  const armL = new THREE.Group(); armL.name = 'arm l 1_25';
  const armR = new THREE.Group(); armR.name = 'arm r 1_30';
  const legL = new THREE.Group(); legL.name = 'leg l 1_49';
  const legR = new THREE.Group(); legR.name = 'leg r 1_53';
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(2, 4, 2),
    new THREE.MeshBasicMaterial({ color: '#ff8844' }),
  );
  mesh.position.set(10, 4, -5);
  body.add(head, armL, armR);
  root.add(body, legL, legR, mesh);
  return root;
};

describe('MBTI GLB 角色模型与 2.5D 模式', () => {
  test('mbtiForSeed 支持显式 MBTI 种子与旧随机种子映射', () => {
    expect(mbtiForSeed(lookSeed('ENFJ', 0))).toBe('ENFJ');
    expect(mbtiForSeed(lookSeed('INTP', 42))).toBe('INTP');
    expect(mbtiForSeed(3)).toMatch(/^[EI][NS][FT][JP]$/);
    expect(mbtiForSeed(-5)).toMatch(/^[EI][NS][FT][JP]$/);
  });

  test('buildMbtiRig 升级材质为 PBR、归一化身高居中贴地、找到骨骼且不投影', () => {
    const rig = buildMbtiRig(makeFakeTemplate());
    expect(rig.bones.body).toBeDefined();
    expect(rig.bones.head).toBeDefined();
    expect(rig.bones.armL).toBeDefined();
    expect(rig.bones.armR).toBeDefined();
    expect(rig.bones.legL).toBeDefined();
    expect(rig.bones.legR).toBeDefined();

    let upgraded = false;
    rig.root.traverse((o) => {
      if (o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial) {
        upgraded = true;
        // 角色用接触阴影贴片，不进入真实阴影 pass（每角色 4–18 个蒙皮网格的重复绘制太贵）
        expect(o.castShadow).toBe(false);
        expect(o.receiveShadow).toBe(true);
      }
    });
    expect(upgraded).toBe(true);

    const box = new THREE.Box3().setFromObject(rig.root);
    expect(box.max.y - box.min.y).toBeCloseTo(1.72, 1);
    expect(Math.abs(box.min.y)).toBeLessThan(0.05);

    const actor = createActor({ id: 'a', ownerPeerId: '0'.repeat(64), kind: 'human', name: '甲', avatarSeed: 1, pos: { x: 0, y: 0, z: 0 } }, true);
    for (const anim of ['idle', 'walk', 'wave', 'clap', 'talk', 'think', 'sit'] as const) {
      actor.anim = anim;
      actor.pose = anim === 'walk' ? 'run' : anim === 'sit' ? 'sit' : 'none';
      animateMbtiRig(rig, actor, 1.2);
    }
    expect(rig.root.position.y).toBeLessThan(0);
    rig.dispose();
  });

  test('2.5D 等距箱庭模式切换与 V 循环兼容', () => {
    useTownStore.setState({ cameraMode: '2.5d', viewMode: 'iso25d', isFirstPerson: false });
    toggleView();
    expect(useTownStore.getState()).toMatchObject({ cameraMode: '3d', viewMode: 'visitor', isFirstPerson: false });
    toggleIso25d();
    expect(useTownStore.getState().viewMode).toBe('iso25d');
    toggleIso25d();
    expect(useTownStore.getState().viewMode).toBe('visitor');
  });

  test('cycleRenderView 单按钮循环切换 2.5D → 3D → 1P → 俯瞰 → 2.5D', () => {
    useTownStore.setState({ cameraMode: '2.5d', viewMode: 'iso25d', isFirstPerson: false });
    cycleRenderView();
    expect(useTownStore.getState()).toMatchObject({ cameraMode: '3d', viewMode: 'visitor', isFirstPerson: false });
    cycleRenderView();
    expect(useTownStore.getState()).toMatchObject({ cameraMode: '1p', viewMode: 'visitor', isFirstPerson: true });
    cycleRenderView();
    expect(useTownStore.getState()).toMatchObject({ cameraMode: 'overview', viewMode: 'observer', isFirstPerson: false });
    cycleRenderView();
    expect(useTownStore.getState()).toMatchObject({ cameraMode: '2.5d', viewMode: 'iso25d', isFirstPerson: false });
  });

  test('textSprite 支持窄 FOV 缩放、描边气泡与换行裁剪', () => {
    const noop = () => {};
    const fakeCtx = {
      font: '', fillStyle: '', strokeStyle: '', lineWidth: 1, textBaseline: '',
      shadowColor: '', shadowBlur: 0, shadowOffsetY: 0,
      measureText: (s: string) => ({ width: s.length * 10 }),
      scale: noop, save: noop, restore: noop, beginPath: noop, roundRect: noop,
      moveTo: noop, lineTo: noop, fill: noop, stroke: noop, arc: noop, fillText: noop,
    } as unknown as CanvasRenderingContext2D;
    const prevDoc = globalThis.document;
    globalThis.document = {
      createElement: () => ({ width: 0, height: 0, getContext: () => fakeCtx }),
    } as unknown as Document;
    try {
      expect(wrap(fakeCtx, 'hello world superlongwordhere', { maxWidth: 80, maxLines: 2 })).toHaveLength(2);
      const bubble = createTextSprite(BUBBLE_STYLE);
      bubble.set('你好世界，这是一条用于测试窄视角缩放的气泡');
      const w1 = bubble.sprite.scale.x;
      bubble.setScale(0.5);
      expect(bubble.sprite.scale.x).toBeCloseTo(w1 * 0.5, 4);
      bubble.setScale(0.5);
      bubble.setOpacity(0.6);
      bubble.set('');
      expect(bubble.sprite.visible).toBe(false);
      bubble.dispose();
      const plate = createTextSprite(NAME_STYLE);
      plate.set('林栖 · 临时居民', '#4f8a8b');
      expect(plate.sprite.visible).toBe(true);
      plate.dispose();
    } finally {
      globalThis.document = prevDoc;
    }
  });
});
