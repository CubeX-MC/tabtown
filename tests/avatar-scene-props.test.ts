import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { beforeAll, describe, expect, test } from 'vitest';
import { MBTI, type Mbti } from '../src/state/looks';
import { SCENE_PROP_BONES, stripSceneProps } from '../src/world/avatarSceneProps';
import { buildFarProxy, buildMbtiRig, finalizeTemplates } from '../src/world/mbtiAvatars';

const GLB_HEADER_BYTES = 12;
const CHUNK_HEADER_BYTES = 8;
/** 手持物与穿戴物离身体最远约为身高的 4%（ISTP 工具袋里的锤子）；场景摆设多在 10% 以上 */
const MAX_GAP_RATIO = 0.05;

/** Node 里无法解码贴图：去掉贴图引用后，用真实的 GLTFLoader 解析随包的 GLB */
const parseAvatarScene = async (): Promise<THREE.Group> => {
  const file = readFileSync(resolve(__dirname, '../public/models/mbti_16personalities_avatars.glb'));
  const jsonStart = GLB_HEADER_BYTES + CHUNK_HEADER_BYTES;
  const jsonEnd = jsonStart + file.readUInt32LE(GLB_HEADER_BYTES);
  const source = JSON.parse(file.toString('utf8', jsonStart, jsonEnd));
  const json = Buffer.from(JSON.stringify({
    ...source,
    images: undefined,
    textures: undefined,
    materials: source.materials.map((m: { name: string }) => ({ name: m.name })),
  }));
  const padded = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, ' ')]);
  const glb = Buffer.concat([file.subarray(0, jsonStart), padded, file.subarray(jsonEnd)]);
  glb.writeUInt32LE(glb.length, 8);
  glb.writeUInt32LE(padded.length, GLB_HEADER_BYTES);
  const bytes = new Uint8Array(glb).buffer;
  return (await new GLTFLoader().parseAsync(bytes, '')).scene;
};

const posedVertices = (mesh: THREE.Mesh): THREE.Vector3[] =>
  Array.from({ length: mesh.geometry.getAttribute('position').count }, (_, i) =>
    mesh.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(mesh.matrixWorld));

const meshesOf = (root: THREE.Object3D): THREE.Mesh[] => {
  const meshes: THREE.Mesh[] = [];
  root.traverse((obj) => { if (obj instanceof THREE.Mesh) meshes.push(obj); });
  return meshes;
};

/** 网格实际受力的骨骼名（去掉末尾序号） */
const boneNamesOf = (mesh: THREE.Mesh): Set<string> => {
  if (!(mesh instanceof THREE.SkinnedMesh)) return new Set();
  const index = mesh.geometry.getAttribute('skinIndex');
  const weight = mesh.geometry.getAttribute('skinWeight');
  const names = new Set<string>();
  for (let i = 0; i < index.count; i += 1) {
    for (let c = 0; c < 4; c += 1) {
      if (weight.getComponent(i, c) > 0) names.add(mesh.skeleton.bones[index.getComponent(i, c)]!.name.replace(/_\d+$/, ''));
    }
  }
  return names;
};

const allBoneNames = (root: THREE.Object3D): string[] => meshesOf(root).flatMap((mesh) => [...boneNamesOf(mesh)]);

describe('人物模型不带场景摆设', () => {
  let raw: THREE.Group;
  let templates: Map<Mbti, THREE.Object3D>;
  const rigs = new Map<Mbti, THREE.Group>();
  /** 剔除摆设、尚未合并网格的角色：合并后摆设会与同材质的衣服并成一个网格，量不出间距 */
  const unmerged = new Map<string, THREE.Object3D>();

  beforeAll(async () => {
    raw = await parseAvatarScene();
    templates = finalizeTemplates(await parseAvatarScene());
    for (const [type, template] of templates) {
      const { root } = buildMbtiRig(template);
      root.updateMatrixWorld(true);
      rigs.set(type, root);
    }
    const scene = await parseAvatarScene();
    scene.updateMatrixWorld(true);
    scene.traverse((obj) => {
      const type = /^(\w{4})_skeleton/.exec(obj.name)?.[1]?.toUpperCase();
      if (type) unmerged.set(type, obj);
    });
    unmerged.forEach((template) => stripSceneProps(template));
  }, 10_000);

  test('原始 GLB 确实含有每一种摆设，名单没有过期项', () => {
    const names = allBoneNames(raw);
    for (const prop of SCENE_PROP_BONES) expect(names.some((name) => name.replace(/^\d/, '') === prop), prop).toBe(true);
  });

  test('16 个角色齐全，且没有网格绑定到摆设骨骼', () => {
    expect([...templates.keys()].sort()).toEqual([...MBTI].sort());
    for (const [type, root] of rigs) {
      const left = allBoneNames(root).filter((name) => (SCENE_PROP_BONES as readonly string[]).includes(name.replace(/^\d/, '')));
      expect(left, type).toEqual([]);
    }
  });

  test.each([...MBTI])('%s 的每个网格都贴着身体', (type) => {
    const [body, ...others] = meshesOf(unmerged.get(type)!).map(posedVertices).sort((a, b) => b.length - a.length);
    const height = new THREE.Box3().setFromPoints([body!, ...others].flat()).getSize(new THREE.Vector3()).y;
    // 从最大的网格出发逐个吸附：剩下的就是没有接触到身体的碎片
    let attached = [...body!];
    let pending = others;
    for (;;) {
      const touching = pending.filter((part) => part.some((v) => attached.some((a) => a.distanceTo(v) < height * MAX_GAP_RATIO)));
      if (!touching.length) break;
      attached = attached.concat(...touching);
      pending = pending.filter((part) => !touching.includes(part));
    }
    expect(pending.length).toBe(0);
  });

  test.each([
    ['INTP', 'flask'], ['ENTJ', 'wand'], ['INFJ', 'wand'], ['ENTP', 'pen'], ['INFP', 'heracleum'], ['ENFP', 'backpack'],
    ['ISTJ', 'file'], ['ESTJ', 'ruler'], ['ISTP', 'drill'], ['ISTP', 'hammer'], ['ESTP', 'bag'], ['ISFP', 'pallete'],
    ['ESFP', 'maraca_l'], ['ESFJ', 'apron_1'], ['ENFJ', 'cape_1'], ['ISFJ', 'hat'],
  ] as const)('%s 保留自己的 %s', (type, accessory) => {
    expect(allBoneNames(rigs.get(type)!)).toContain(accessory);
  });

  test.each([...MBTI])('%s 的远景代理与近景姿势、朝向一致', (type) => {
    const near = new THREE.Box3().setFromPoints(meshesOf(rigs.get(type)!).flatMap(posedVertices));
    const proxy = buildFarProxy(templates.get(type)!)!;
    const far = new THREE.Box3().setFromBufferAttribute(proxy.getAttribute('position') as THREE.BufferAttribute);
    expect(far.min.distanceTo(near.min)).toBeLessThan(0.01);
    expect(far.max.distanceTo(near.max)).toBeLessThan(0.01);
    // 包围盒居中后前后对称，朝向要靠顶点重心分辨
    const centroidZ = (points: THREE.Vector3[]) => points.reduce((sum, v) => sum + v.z, 0) / points.length;
    const nearVertices = meshesOf(rigs.get(type)!).flatMap((mesh) => {
      const posed = posedVertices(mesh);
      const { index } = mesh.geometry;
      return index ? Array.from(index.array, (i) => posed[i]!) : posed;
    });
    const position = proxy.getAttribute('position');
    const farVertices = Array.from({ length: position.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(position, i));
    expect(centroidZ(farVertices)).toBeCloseTo(centroidZ(nearVertices), 2);
  });
});

describe('stripSceneProps', () => {
  const skinnedRig = (boneName: string) => {
    const root = new THREE.Group();
    const body = new THREE.Bone(); body.name = 'body_1_44';
    const prop = new THREE.Bone(); prop.name = boneName;
    root.add(body, prop);
    const skeleton = new THREE.Skeleton([body, prop]);
    const addMesh = (joints: number[]) => {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(joints.flatMap(() => [0, 0, 0]), 3));
      geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(joints.flatMap((joint) => [joint, 0, 0, 0]), 4));
      geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(joints.flatMap(() => [1, 0, 0, 0]), 4));
      const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshBasicMaterial());
      mesh.bind(skeleton);
      root.add(mesh);
      return mesh;
    };
    return { root, addMesh };
  };

  test('只移除完全绑定在摆设骨骼上的网格', () => {
    const { root, addMesh } = skinnedRig('table_649');
    const body = addMesh([0, 0, 0]);
    const mixed = addMesh([0, 1, 1]);
    const table = addMesh([1, 1, 1]);
    expect(stripSceneProps(root)).toBe(1);
    expect(body.parent).toBe(root);
    expect(mixed.parent).toBe(root);
    expect(table.parent).toBeNull();
  });

  test('没有摆设骨骼时原样返回，名字相近的配饰不受影响', () => {
    const { root, addMesh } = skinnedRig('bookmark_12');
    const mesh = addMesh([1, 1, 1]);
    expect(stripSceneProps(root)).toBe(0);
    expect(mesh.parent).toBe(root);
  });

  test('缺少蒙皮属性的网格不会被误删', () => {
    const { root, addMesh } = skinnedRig('lectern_219');
    const mesh = addMesh([1]);
    mesh.geometry.deleteAttribute('skinWeight');
    expect(stripSceneProps(root)).toBe(0);
  });
});
