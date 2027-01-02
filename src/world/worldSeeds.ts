import { createWorldSeeds } from '../../packages/core/src/seeds/worldSeeds';
import { buildingRegistry } from './townBuildings';

export const { generateSeedWorldArtifacts, generateAllSeedArtifacts } = createWorldSeeds(buildingRegistry);
export { naturalWonderBaseEntry, naturalWonderLandmarks } from '../../packages/core/src/seeds/naturalLandmarks';
