import { describe, expect, test } from 'vitest';
import { buildingsOfChunk, districtsOfChunk, seedBuildingArtifacts } from '../src/world/townBuildings';

describe('程序化具名建筑与语义物件种子', () => {
  test('镇中心具名建筑与区域标签稳定缓存并绑定 SemanticArtifact', () => {
    const townBlds = buildingsOfChunk('0_0');
    expect(townBlds.length).toBeGreaterThanOrEqual(5);
    expect(townBlds).toBe(buildingsOfChunk('0_0'));
    expect(townBlds.some((b) => b.role === 'library' && b.artifacts.length >= 2)).toBe(true);
    expect(districtsOfChunk('0_0').length).toBeGreaterThan(2);
    expect(districtsOfChunk('1_0')).toHaveLength(1);
    expect(Array.isArray(buildingsOfChunk('2_1'))).toBe(true);

    const seeded = seedBuildingArtifacts('0_0', new Set());
    expect(seeded.length).toBeGreaterThanOrEqual(6);
    expect(seedBuildingArtifacts('0_0', new Set(seeded.map((s) => s.artifactId)))).toHaveLength(0);
  });
});
