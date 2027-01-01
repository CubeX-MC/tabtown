import { describe, expect, test } from 'vitest';
import { generateSeedSmallvilleArtifacts } from '../packages/core/src/index';
import { SYSTEM_PEER } from '../packages/core/src/protocol/world';
import { artifactTitle, humanArtifactState, mutateHint, propDisplayLabel } from '../src/app/artifactCopy';
import { pianoPhrase } from '../src/ui/PianoKeys';

describe('semantic artifact human copy', () => {
  const seeds = generateSeedSmallvilleArtifacts('0_0');
  const piano = seeds.find((a) => a.catalogId === 'upright_piano')!;
  const cafe = seeds.find((a) => a.catalogId === 'cafe_counter')!;

  test('idle and default states read as a scene, not the raw protocol word', () => {
    expect(humanArtifactState(piano)).toContain('安静');
    expect(humanArtifactState(cafe)).toContain('糕点');
    expect(artifactTitle(piano)).toBe('街角立式钢琴');
    expect(artifactTitle({ name: 'Bench' })).toBe('长椅');
    expect(humanArtifactState({ name: 'Bench', stateText: 'Bench', lastMutatedAt: 0 })).toContain('安静');
  });

  test('localizes only stock prop labels without changing authored names or wire data', () => {
    const bench = { id: 'world_0_0_bench_1', creatorPeerId: SYSTEM_PEER, label: 'Bench' };
    expect(propDisplayLabel(bench)).toBe('长椅');
    expect(propDisplayLabel({ ...bench, id: 'world_0_0_lamp_12', label: 'Lamp' })).toBe('路灯');
    expect(propDisplayLabel({ ...bench, creatorPeerId: 'a'.repeat(64) })).toBe('Bench');
    expect(propDisplayLabel({ ...bench, id: 'user-prop' })).toBe('Bench');
    expect(propDisplayLabel({ ...bench, label: 'Conservatory' })).toBe('Conservatory');
    expect(bench.label).toBe('Bench');
  });

  test('a played phrase stays short enough for agents and readable for people', () => {
    const phrase = pianoPhrase(['C4', 'E4', 'G4', 'C5']);
    expect(phrase.length).toBeLessThanOrEqual(120);
    expect(humanArtifactState({ ...piano, stateText: phrase })).toContain('C4 E4 G4 C5');
  });

  test('mutate errors become a human hint', () => {
    expect(mutateHint('too_far')).toContain('走近');
    expect(mutateHint('mutate_cooldown')).toContain('稍等');
  });
});
