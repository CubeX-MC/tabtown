import * as THREE from 'three';

/**
 * 角色 GLB 原本是一幅展示场景：咖啡桌、讲台、蛋糕等摆设与人物共用同一副骨架。
 * 它们没有拿在手里或穿在身上，跟着角色走动就像粘了多余部件，拆分角色时必须剔除。
 * 手持物与穿戴物（魔杖、烧瓶、画板、背包、工具袋……）绑定在手或躯干上，不在此列。
 */
export const SCENE_PROP_BONES = [
  'table', // INTJ 咖啡桌与小旗
  'lectern', // ENTP 讲台
  'sword', // ENFJ 立在身旁的剑
  'plate', // ESFJ 蛋糕、蜡烛与托盘
  'book', // ESFJ 食谱
  'umbrella', // ESFJ 悬在背后的伞
  'cicada', 'hawkmoth', 'drone', // INFP 身边的飞虫
] as const;

/** 节点名形如 `table_649`、`1.cicada_576`；GLTFLoader 会去掉其中的点号（`1cicada_576`） */
const SCENE_PROP_PATTERN = new RegExp(`^(?:\\d\\.?)?(?:${SCENE_PROP_BONES.join('|')})_\\d+$`, 'i');

const collectPropBones = (template: THREE.Object3D): Set<THREE.Object3D> => {
  const bones = new Set<THREE.Object3D>();
  template.traverse((obj) => {
    if (obj instanceof THREE.Bone && SCENE_PROP_PATTERN.test(obj.name)) obj.traverse((child) => bones.add(child));
  });
  return bones;
};

/** 网格的每个有效权重都落在摆设骨骼上，才算摆设 */
const isBoundOnlyTo = (mesh: THREE.SkinnedMesh, bones: Set<THREE.Object3D>): boolean => {
  const skinIndex = mesh.geometry.getAttribute('skinIndex');
  const skinWeight = mesh.geometry.getAttribute('skinWeight');
  if (!skinIndex || !skinWeight) return false;
  for (let i = 0; i < skinIndex.count; i += 1) {
    for (let c = 0; c < skinIndex.itemSize; c += 1) {
      if (skinWeight.getComponent(i, c) <= 0) continue;
      if (!bones.has(mesh.skeleton.bones[skinIndex.getComponent(i, c)]!)) return false;
    }
  }
  return skinIndex.count > 0;
};

/** 从角色模板中移除场景摆设网格，返回移除数量。须在测量包围盒、烘焙远景与合并网格之前调用。 */
export const stripSceneProps = (template: THREE.Object3D): number => {
  const bones = collectPropBones(template);
  if (!bones.size) return 0;
  const props: THREE.SkinnedMesh[] = [];
  template.traverse((obj) => {
    if (obj instanceof THREE.SkinnedMesh && isBoundOnlyTo(obj, bones)) props.push(obj);
  });
  for (const mesh of props) {
    mesh.removeFromParent();
    mesh.geometry.dispose();
  }
  return props.length;
};
