import { withResolvedPhysics } from '../../packages/core/src/protocol/physics';
import type { ChunkKey, SemanticArtifact } from '../types/protocol';
import { generateAllSeedArtifacts } from './worldSeeds';
import { BoundedLruCache, MAX_CHUNK_CACHE_ENTRIES } from './boundedCache';

/**
 * 区块虚拟种子是纯函数结果，但每次调用都会新建对象与时间戳；
 * 这里按区块缓存并补齐物理属性，供世界视图与同步层复用同一批对象。
 * 返回值是只读共享数据，调用方不得原地修改。
 */
const seedCache = new BoundedLruCache<ChunkKey, readonly SemanticArtifact[]>(MAX_CHUNK_CACHE_ENTRIES);
export const seedCacheSize = (): number => seedCache.size;

export const cachedSeedArtifacts = (chunk: ChunkKey): readonly SemanticArtifact[] => {
  const hit = seedCache.get(chunk);
  if (hit) return hit;
  const seeds = generateAllSeedArtifacts(chunk, new Set()).map((artifact) => {
    const withHome = artifact.homeChunk ? artifact : { ...artifact, homeChunk: chunk };
    return withHome.physics ? withHome : withResolvedPhysics(withHome);
  });
  seedCache.set(chunk, seeds);
  return seeds;
};

export const clearSeedArtifactCache = (): void => {
  seedCache.clear();
};
