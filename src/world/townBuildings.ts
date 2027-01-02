import { createBuildingRegistry, type DistrictLabel } from '../../packages/core/src/seeds/townBuildings';
import type { ChunkKey } from '../types/protocol';
import { t } from '../i18n';

/** 建筑角色与室内物件的生成在 `tabtown-core`；这里注入界面语言。 */
export * from '../../packages/core/src/seeds/townBuildings';
export const buildingRegistry = createBuildingRegistry(t);
export const { buildingsOfChunk, seedBuildingArtifacts } = buildingRegistry;

/** 区块内公共地标名（清晰的白边浮字） */
export const districtsOfChunk = (chunk: ChunkKey): DistrictLabel[] => {
  if (chunk === '0_0') {
    return [
      { name: t('中心广场'), x: 0, z: 2.2 },
      { name: t('东南草坪'), x: 19, z: 18 },
      { name: t('钟楼'), x: -8.5, z: 8.6 },
      { name: t('公告板'), x: 8.5, z: -7.2 },
      { name: t('传送门'), x: 0, z: -17.6 },
    ];
  }
  return [{ name: t('街区广场'), x: 0, z: 1.5 }];
};
