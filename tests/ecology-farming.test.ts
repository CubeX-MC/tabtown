import { describe, expect, test } from 'vitest';
import {
  applyCollectAnimal,
  applyFeedAnimal,
  applyHarvestPlot,
  applyHuntAnimal,
  canBreedPair,
  canHarvestPlot,
  composeAnimals,
  composeCropPlots,
  createOffspring,
  electChunkShepherd,
  evaluateCropStage,
  generateSeedAnimals,
  generateSeedCrops,
  isAnimalAdult,
  MAX_ANIMALS_PER_CHUNK,
  yieldReady,
  type AnimalRecord,
  type CropPlotRecord,
} from '../packages/core/src/index';
import { createMind, decide } from '../src/agent/engines/fsmEngine';
import { buildPrompt } from '../src/agent/prompt';
import { createSenses } from '../src/agent/senses';
import { createActor } from '../src/state/actors';
import { buildChronicleEntries } from '../src/state/chronicle';
import { useTownStore } from '../src/state/useTownStore';
import { createYjsWorld } from '../src/state/yjsWorld';
import { createSigner, generateSecretKeyHex } from '../src/crypto/signing';
import { isLinkPayload } from '../src/net/validator';
import { isPlantableGround } from '../src/world/layout';
import { liveAnimalPoses, poseOf, setWaypoint, stepPose, syncSeedPoses } from '../src/world/ecologyRuntime';
import { perception, wait } from './helpers';

const ME = 'a'.repeat(64);
const actor = `${ME.slice(0, 24)}:self`;

const plot = (patch: Partial<CropPlotRecord> = {}): CropPlotRecord => ({
  id: 'farm_0_0_wheat_1',
  chunkKey: '0_0',
  x: 8.6,
  z: 13.4,
  cropType: 'wheat',
  plantedAt: 0,
  plantedBy: ME,
  createdAt: 0,
  authorPeerId: ME,
  ...patch,
});

const beast = (patch: Partial<AnimalRecord> = {}): AnimalRecord => ({
  id: 'animal_0_0_sheep_1',
  chunkKey: '0_0',
  species: 'sheep',
  x: 20.4,
  z: 15.6,
  homeX: 20.4,
  homeZ: 15.6,
  hp: 40,
  maxHp: 40,
  bornAt: 0,
  adultAt: 0,
  woolReady: true,
  alive: true,
  createdAt: 0,
  authorPeerId: ME,
  ...patch,
});

describe('timestamp farming and animal ecology', () => {
  test('evaluateCropStage walks four stages, watering speeds growth, berry regrows, unripe harvest rejected', () => {
    const wheat = plot({ plantedAt: 0 });
    expect(evaluateCropStage(wheat, 0).stage).toBe(0);
    expect(evaluateCropStage(wheat, 70_000).stage).toBe(1);
    expect(evaluateCropStage(wheat, 120_000).stage).toBe(2);
    expect(evaluateCropStage(wheat, 180_000)).toMatchObject({ stage: 3, isRipe: true, progress01: 1 });
    const watered = plot({ plantedAt: 0, wateredAt: 0 });
    expect(evaluateCropStage(wheat, 112_500).isRipe).toBe(false);
    expect(evaluateCropStage(watered, 112_500).isRipe).toBe(true);
    expect(evaluateCropStage(watered, 10_000).isWatered).toBe(true);
    expect(evaluateCropStage(watered, 130_000).isWatered).toBe(false);
    const berry = plot({ id: 'farm_0_0_berry_1', cropType: 'berry', plantedAt: 0, lastHarvestedAt: 200_000 });
    expect(evaluateCropStage(berry, 200_000)).toMatchObject({ stage: 2, isRipe: false });
    expect(evaluateCropStage(berry, 320_000).isRipe).toBe(true);
    expect(canHarvestPlot(wheat, 10_000)).toEqual({ ok: false, error: 'unripe' });
    expect(canHarvestPlot(wheat, 180_000).ok).toBe(true);
    const harvested = applyHarvestPlot(wheat, 180_000, ME);
    expect(harvested.cleared).toBe(true);
    expect(applyHarvestPlot(berry, 320_000, ME).lastHarvestedAt).toBe(320_000);
  });

  test('feed love mode, two-adult birth, baby growth, cooldown, and carrying cap 14', () => {
    const a = beast({ id: 'animal_0_0_sheep_1', x: 20.4, z: 15.6 });
    const b = beast({ id: 'animal_0_0_sheep_2', x: 22.0, z: 16.8 });
    const fedA = applyFeedAnimal(a, 'wheat', 1_000, ME);
    const fedB = applyFeedAnimal(b, 'wheat', 1_000, ME);
    expect(fedA.ok && fedA.animal.loveUntil).toBe(46_000);
    expect(applyFeedAnimal(a, 'berry', 1_000, ME).ok).toBe(false);
    if (!fedA.ok || !fedB.ok) return;
    expect(canBreedPair(fedA.animal, fedB.animal, [fedA.animal, fedB.animal], 2_000)).toBe(true);
    const born = createOffspring(fedA.animal, fedB.animal, 2_000, ME);
    expect(born.baby.adultAt).toBe(2_000 + 240_000);
    expect(isAnimalAdult(born.baby, 2_000)).toBe(false);
    expect(isAnimalAdult(born.baby, born.baby.adultAt)).toBe(true);
    expect(born.parentA.lastBredAt).toBe(2_000);
    const cooled = applyFeedAnimal({ ...born.parentA, lastBredAt: 2_000 }, 'wheat', 10_000, ME);
    expect(cooled.ok && cooled.animal.loveUntil).toBeUndefined();
    const crowded = Array.from({ length: MAX_ANIMALS_PER_CHUNK }, (_, i) => beast({ id: `animal_0_0_sheep_${i + 3}`, bornAt: i }));
    expect(canBreedPair(fedA.animal, fedB.animal, [...crowded, fedA.animal, fedB.animal], 2_000)).toBe(false);
    expect(composeAnimals(crowded, '0_0').filter((x) => x.alive).length).toBeLessThanOrEqual(MAX_ANIMALS_PER_CHUNK);
    const babyFed = applyFeedAnimal({ ...born.baby, adultAt: 100_000, bornAt: 0 }, 'wheat', 20_000, ME);
    expect(babyFed.ok && babyFed.animal.adultAt).toBeLessThan(100_000);
  });

  test('electChunkShepherd is deterministic and fails over when a peer leaves', () => {
    const daemon = 'd'.repeat(64);
    const low = '1'.repeat(64);
    const high = 'f'.repeat(64);
    expect(electChunkShepherd([high, low])).toBe(low);
    expect(electChunkShepherd([{ peerId: high }, { peerId: daemon, isDaemon: true }, { peerId: low }])).toBe(daemon);
    expect(electChunkShepherd([{ peerId: high }, { peerId: low }])).toBe(low);
    expect(electChunkShepherd([high])).toBe(high);
    expect(electChunkShepherd([])).toBeNull();
  });

  test('collect cooldowns, hunt drops, and boar retaliation', () => {
    const sheep = beast({ lastYieldAt: 0, woolReady: false });
    expect(applyCollectAnimal(sheep, 10_000, ME).ok).toBe(false);
    const sheared = applyCollectAnimal(beast(), 1_000, ME);
    expect(sheared.ok && sheared.itemId).toBe('wool');
    expect(sheared.ok && sheared.qty).toBe(2);
    const chicken = beast({ id: 'c1', species: 'chicken', hp: 20, maxHp: 20, woolReady: undefined, lastFedAt: 1_000 });
    expect(yieldReady(chicken, 2_000)).toBe(true);
    const egg = applyCollectAnimal(chicken, 2_000, ME);
    expect(egg.ok && egg.itemId).toBe('egg');
    expect(applyCollectAnimal({ ...chicken, lastYieldAt: 2_000 }, 10_000, ME).ok).toBe(false);
    const hit = applyHuntAnimal(beast({ hp: 20 }), 3_000, ME);
    expect(hit.ok && hit.died).toBe(false);
    const kill = applyHuntAnimal(beast({ hp: 10, species: 'chicken', maxHp: 20 }), 3_000, ME);
    expect(kill.ok && kill.died && kill.drop?.itemId).toBe('raw_meat');
    const boar = applyHuntAnimal(beast({ species: 'boar', hp: 55, maxHp: 55 }), 3_000, ME);
    expect(boar.ok && boar.retaliation).toBe(8);
  });

  test('deterministic seeds avoid fountain and stay unique; validator accepts ecology payloads', () => {
    const seeds = generateSeedCrops('0_0');
    expect(seeds.map((s) => s.id)).toEqual([
      'farm_0_0_wheat_1', 'farm_0_0_wheat_2', 'farm_0_0_wheat_3', 'farm_0_0_wheat_4',
      'farm_0_0_herb_1', 'farm_0_0_herb_2', 'farm_0_0_berry_1', 'farm_0_0_berry_2',
    ]);
    for (const s of seeds) {
      expect(Math.hypot(s.x, s.z)).toBeGreaterThan(4.2);
      expect(isPlantableGround(s.x, s.z)).toBe(true);
    }
    expect(isPlantableGround(9.4, 16.2)).toBe(true);
    const fauna = generateSeedAnimals('0_0');
    expect(fauna.length).toBeGreaterThanOrEqual(6);
    expect(new Set(fauna.map((a) => a.id)).size).toBe(fauna.length);
    expect(composeCropPlots([], '0_0').length).toBe(8);
    expect(isLinkPayload({ type: 'plant_crop', actorId: actor, x: 8, z: 14, cropType: 'wheat', chunk: '0_0' }, ME)).toBe(true);
    expect(isLinkPayload({ type: 'harvest_crop', actorId: actor, plotId: 'farm_0_0_wheat_1', chunk: '0_0' }, ME)).toBe(true);
    expect(isLinkPayload({ type: 'feed_animal', actorId: actor, animalId: 'animal_0_0_sheep_1', itemId: 'wheat', chunk: '0_0' }, ME)).toBe(true);
    expect(isLinkPayload({ type: 'animal_waypoints', chunk: '0_0', ts: 1, shepherdPeerId: ME, points: [{ id: 'animal_0_0_sheep_1', x: 1, z: 2 }] }, ME)).toBe(true);
    expect(isLinkPayload({ type: 'animal_waypoints', chunk: '0_0', ts: 1, shepherdPeerId: 'b'.repeat(64), points: [] }, ME)).toBe(false);
    const live = fauna[0]!;
    syncSeedPoses(fauna);
    setWaypoint(live.id, live.x + 2, live.z);
    const stepped = stepPose(live.id, 0.2);
    expect(stepped && stepped.x).toBeGreaterThan(live.x);
    expect(poseOf(live).tx).toBe(live.x + 2);
  });

  test('agents harvest ripe crops and feed animals from perception', () => {
    const mind = createMind(0);
    const ripe = decide(perception({
      hunger: 70,
      crops: [{ id: 'farm_0_0_wheat_1', cropType: 'wheat', x: 8.6, z: 13.4, dist: 1.2, ripe: true, dry: false, progress01: 1 }],
    }), mind, 10_000, () => 0);
    expect(ripe.actions[0]).toMatchObject({ type: 'harvest_crop', plotId: 'farm_0_0_wheat_1' });
    const feed = decide(perception({
      hunger: 70,
      pack: ['wheat'],
      fauna: [{ id: 'animal_0_0_sheep_1', species: 'sheep', x: 20, z: 16, dist: 1.1, adult: true, love: false, yieldReady: false }],
    }), mind, 10_000, () => 0);
    expect(feed.actions[0]).toMatchObject({ type: 'feed_animal', itemId: 'wheat' });
  });

  test('covers ecology runtime, chronicle, senses, yjs caps, and remaining agent branches', async () => {
    expect(stepPose('missing', 0.2)).toBeUndefined();
    const fauna = generateSeedAnimals('0_0');
    syncSeedPoses(fauna);
    setWaypoint(fauna[0]!.id, fauna[0]!.x, fauna[0]!.z);
    expect(stepPose(fauna[0]!.id, 0.2)?.x).toBe(fauna[0]!.x);
    syncSeedPoses(fauna.map((a, i) => (i === 0 ? { ...a, alive: false } : a)));
    expect(liveAnimalPoses.has(fauna[0]!.id)).toBe(false);
    expect(isPlantableGround(0, 0)).toBe(false);

    const chronicle = buildChronicleEntries({
      artifacts: [], props: [], worldLog: [], incidents: [], ballots: [], checkpoints: [],
      crops: [
        { id: 'c0', cropType: 'wheat' },
        { id: 'c1', cropType: 'wheat', lastHarvestedAt: 5_000 },
        { id: 'c2', cropType: 'herb', lastHarvestedAt: 6_000 },
      ],
      animals: [
        { id: 'seed', species: 'sheep', bornAt: 1, chunkKey: '0_0', adultAt: 1 },
        { id: 'instant', species: 'sheep', bornAt: 5_000, chunkKey: '0_0', adultAt: 5_000 },
        { id: 'baby', species: 'sheep', bornAt: 8_000, chunkKey: '0_0', adultAt: 248_000 },
      ],
    });
    // P1-23: chronicle entries store kind+params and are localized via t() at display time.
    expect(chronicle.some((e) => e.kind === 'crop_harvest' && e.summary === '收获了小麦')).toBe(true);
    expect(chronicle.some((e) => e.kind === 'crop_harvest' && e.summary === '收获了药草')).toBe(true);
    expect(chronicle.some((e) => e.kind === 'animal_born' && e.summary.includes('绵羊'))).toBe(true);

    const now = Date.now();
    useTownStore.setState({
      crops: [
        { ...plot({ plantedAt: now - 10_000, wateredAt: now }), x: 1, z: 1 },
        { ...plot({ id: 'far', plantedAt: now - 10_000 }), x: 40, z: 40 },
      ],
      animals: [
        beast({ x: 2, z: 2, loveUntil: now + 10_000 }),
        beast({ id: 'dead', alive: false, x: 2, z: 2 }),
      ],
    });
    liveAnimalPoses.clear();
    syncSeedPoses(useTownStore.getState().animals);
    const actor = createActor({ id: `${ME.slice(0, 24)}:self`, ownerPeerId: ME, kind: 'agent', name: 'A', avatarSeed: 1, pos: { x: 1, y: 0, z: 1 } }, true);
    const senses = createSenses({ peerId: ME, zone: { clock: { seconds: () => 0, weather: () => 'sunny' } } as never, chunk: () => '0_0', isHidden: () => false, isHushed: () => false });
    const seen = senses.perceive({ actor, persona: 'p', home: { x: 0, z: 0 }, isMoving: false, activity: '' }, senses.survey());
    expect(seen.crops?.some((c) => c.id === 'farm_0_0_wheat_1')).toBe(true);
    expect(seen.fauna).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'animal_0_0_sheep_1', love: true })]));
    const prompt = buildPrompt(perception({
      crops: [{ id: 'c', cropType: 'wheat', x: 1, z: 1, dist: 1, ripe: true, dry: false, progress01: 1 }],
      fauna: [{ id: 'a', species: 'sheep', x: 1, z: 1, dist: 1, adult: false, love: true, yieldReady: true }],
    }), [], { kind: 'answer', toName: 'B', prompt: 'hi', actionIndex: 0 });
    expect(prompt[0]?.content).toContain('Crops:');
    expect(prompt[0]?.content).toContain('Animals:');

    const mind = createMind(0);
    expect(decide(perception({ hunger: 70, crops: [{ id: 'c', cropType: 'wheat', x: 9, z: 14, dist: 4, ripe: true, dry: false, progress01: 1 }] }), mind, 1, () => 0).actions[0]).toMatchObject({ type: 'goto' });
    expect(decide(perception({ hunger: 70, crops: [{ id: 'c', cropType: 'wheat', x: 9, z: 14, dist: 1, ripe: false, dry: true, progress01: 0.4 }] }), mind, 1, () => 0).actions[0]).toMatchObject({ type: 'water_crop' });
    expect(decide(perception({ hunger: 70, crops: [{ id: 'c', cropType: 'wheat', x: 9, z: 14, dist: 5, ripe: false, dry: true, progress01: 0.4 }] }), mind, 1, () => 0).actions[0]).toMatchObject({ type: 'goto' });
    expect(decide(perception({ hunger: 70, pack: ['herb_seed'] }), mind, 1, () => 0).actions[0]).toMatchObject({ type: 'plant_crop', cropType: 'herb' });
    expect(decide(perception({ hunger: 70, pack: ['berry'] }), mind, 1, () => 0).actions[0]).toMatchObject({ type: 'plant_crop', cropType: 'berry' });
    expect(decide(perception({ hunger: 70, pack: ['herb'], fauna: [{ id: 'ck', species: 'rabbit', x: 1, z: 1, dist: 4, adult: true, love: false, yieldReady: false }] }), mind, 1, () => 0).actions[0]).toMatchObject({ type: 'goto' });
    expect(decide(perception({ hunger: 70, pack: ['herb'], fauna: [{ id: 'rb', species: 'rabbit', x: 1, z: 1, dist: 1, adult: true, love: false, yieldReady: false }] }), mind, 1, () => 0).actions[0]).toMatchObject({ type: 'feed_animal', itemId: 'herb' });
    expect(decide(perception({ hunger: 70, fauna: [{ id: 'sh', species: 'sheep', x: 1, z: 1, dist: 1, adult: true, love: true, yieldReady: true }] }), mind, 1, () => 0).actions[0]).toMatchObject({ type: 'collect_animal' });
    expect(decide(perception({ hunger: 70, fauna: [{ id: 'sh', species: 'sheep', x: 1, z: 1, dist: 5, adult: true, love: true, yieldReady: true }] }), mind, 1, () => 0).actions[0]).toMatchObject({ type: 'goto' });
    expect(decide(perception({ hunger: 40, fauna: [{ id: 'bo', species: 'boar', x: 1, z: 1, dist: 1, adult: true, love: false, yieldReady: false }] }), mind, 1, () => 0).actions[0]).toMatchObject({ type: 'hunt_animal' });
    expect(decide(perception({ hunger: 40, fauna: [{ id: 'bo', species: 'boar', x: 1, z: 1, dist: 5, adult: true, love: false, yieldReady: false }] }), mind, 1, () => 0).actions[0]).toMatchObject({ type: 'goto' });
    expect(decide(perception({
      hunger: 60,
      pack: ['raw_meat', 'timber'],
      artifacts: [{ artifactId: 'stove', catalogId: 'cooking_stove', x: 8.8, z: -4.2, dist: 1, name: 'Stove', stateText: '', accessRule: 'public' }],
    }), mind, 1, () => 0).actions[0]).toMatchObject({ type: 'station_insert' });
    expect(decide(perception({
      hunger: 60,
      pack: ['raw_meat', 'timber'],
      artifacts: [{ artifactId: 'stove', catalogId: 'cooking_stove', x: 8.8, z: -4.2, dist: 5, name: 'Stove', stateText: '', accessRule: 'public' }],
    }), mind, 1, () => 0).actions[0]).toMatchObject({ type: 'goto' });
    expect(decide(perception({
      hunger: 75,
      pack: ['wool', 'wool'],
      artifacts: [{ artifactId: 'bench', catalogId: 'craft_workbench', x: 4, z: 4, dist: 1, name: 'Bench', stateText: '', accessRule: 'public' }],
    }), mind, 1, () => 0).actions[0]).toMatchObject({ type: 'craft_recipe', recipeId: 'cloth' });
    expect(decide(perception({
      hunger: 75,
      pack: ['herb', 'herb', 'herb'],
      artifacts: [{ artifactId: 'bench', catalogId: 'craft_workbench', x: 4, z: 4, dist: 5, name: 'Bench', stateText: '', accessRule: 'public' }],
    }), mind, 1, () => 0).actions[0]).toMatchObject({ type: 'goto' });

    expect(isLinkPayload({ type: 'animal_waypoints', chunk: '0_0', ts: 1, shepherdPeerId: ME, points: Array.from({ length: 15 }, (_, i) => ({ id: `a${i}`, x: 1, z: 2 })) }, ME)).toBe(false);
    expect(isLinkPayload({ type: 'plant_crop', actorId: actor.id, x: 8, z: 14, cropType: 'corn', chunk: '0_0' }, ME)).toBe(false);

    const signer = createSigner(generateSecretKeyHex());
    const world = createYjsWorld({ signer, links: () => [], send: () => {}, onChange: () => {} });
    expect(world.putAnimal('0_0', beast({ authorPeerId: signer.peerId }))).toBe(false);
    world.setWindow(['0_0']);
    await wait(60);
    const cropRec = plot({ authorPeerId: signer.peerId, plantedBy: signer.peerId, plantedAt: Date.now(), createdAt: Date.now() });
    expect(world.putCrop('0_0', cropRec)).toBe(true);
    await wait(60);
    expect(world.view('0_0').crops.some((c) => c.id === cropRec.id)).toBe(true);
    const extra = Array.from({ length: 8 }, (_, i) => beast({
      id: `animal_0_0_extra_${i}`,
      authorPeerId: signer.peerId,
      createdAt: Date.now(),
      bornAt: Date.now(),
      adultAt: Date.now(),
    }));
    for (const rec of extra) world.putAnimal('0_0', rec);
    await wait(120);
    const overflow = beast({ id: 'animal_0_0_overflow', authorPeerId: signer.peerId, createdAt: Date.now(), bornAt: Date.now(), adultAt: Date.now() });
    expect(world.view('0_0').animals.filter((a) => a.alive).length).toBe(MAX_ANIMALS_PER_CHUNK);
    expect(world.putAnimal('0_0', overflow)).toBe(false);
    expect(world.allCrops().length).toBeGreaterThan(0);
    expect(world.allAnimals().length).toBeGreaterThan(0);
  });
});
