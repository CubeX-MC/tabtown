import { describe, expect, test } from 'vitest';
import {
  resourceNodesForChunk, type ActorInventory, computeMicroBounds, evalMicroSdf, MICRO_PAINT_COLORS, MICRO_PRESETS, MICRO_SURFACE_FINISHES, summarizeMicroGeometry, validateMicroGeometry,
  type MicroGeometrySpec, type MicroPart, type MicroPrimKind,
} from '../packages/core/src/index';
import { createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import { createLoopbackBus } from '../packages/daemon/src/adapters/transport';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';
import { heightAt } from '../src/world/relief';
import { MICRO_FINISH_PARAMS } from '../src/world/MicroGeometryMesh';
import { isLinkPayload, isSemanticArtifact } from '../src/net/validator';
import { composeArtifacts, toStateRecord } from '../src/state/artifactSync';
import type { SemanticArtifact } from '../src/types/protocol';

const shape = (kind: MicroPrimKind = 'box', patch: Partial<MicroPart> = {}): MicroGeometrySpec => ({
  version: 1, parts: [{ kind, pos: [0, .5, 0], rot: [0, 0, 0], scale: [1, 1, 1], color: 0, finish: 0, ...patch }],
});

describe('v3.1 bounded primitive unions (cozy diorama)', () => {
  test('self-contained pure-color palette and eight textureless PBR finishes', () => {
    expect(MICRO_PAINT_COLORS).toHaveLength(32);
    expect(MICRO_SURFACE_FINISHES).toHaveLength(8);
    expect(Object.values(MICRO_FINISH_PARAMS).every((p) => !p.map)).toBe(true);
    expect(MICRO_FINISH_PARAMS[3]).toMatchObject({ transparent: true, opacity: 0.45 });
    expect(MICRO_FINISH_PARAMS[4]).toMatchObject({ emissiveIntensity: 0.95 });
    expect(MICRO_FINISH_PARAMS[6]).toMatchObject({ metalness: 0.65 });
  });

  test('finite triples, quantization, bounds and payload limits', () => {
    const spec = shape('box', { pos: [.81, .51234, 0], scale: [.01, 1, 1.6], rot: [0, 0, 0] });
    expect(validateMicroGeometry(spec)).toEqual({ ok: true, value: shape('box', { pos: [.75, .512, 0], scale: [.04, 1, 1.4] }) });
    const part = shape().parts[0]!;
    expect(validateMicroGeometry({ version: 1, parts: Array(12).fill(part) }).ok).toBe(true);
    for (const bad of [null, 1, {}, { version: 3, parts: [part] }, { version: 1, parts: [] }, { version: 1, parts: Array(13).fill(part) },
      { ...shape(), pad: '花'.repeat(510) }, shape('box', { pos: [.6, .5, 0] }), shape('box', { pos: [0, .1, 0] }),
      shape('box', { rot: [0, 0, .78] }), shape('box', { color: 32 }), shape('box', { color: 1.2 }), shape('box', { finish: -1 }),
      shape('box', { finish: 8 }), shape('box', { rot: [NaN, 0, 0] }), shape('box', { scale: [1, Infinity, 0] }),
      { version: 1, parts: [{ ...part, kind: 'mesh' }] }]) expect(validateMicroGeometry(bad).ok).toBe(false);
  });

  test('inverse XYZ, hollow openings and conservative extents', () => {
    for (const kind of ['box', 'sphere', 'cylinder'] as const) {
      expect(evalMicroSdf(shape(kind), [0, .5, 0])).toBeLessThan(0);
      expect(evalMicroSdf(shape(kind), [.5, .5, 0])).toBeCloseTo(0);
      expect(evalMicroSdf(shape(kind), [.6, .5, 0])).toBeGreaterThan(0);
    }
    expect(evalMicroSdf(shape('torus'), [.38, .5, 0])).toBeLessThan(0);
    expect(evalMicroSdf(shape('torus'), [.5, .5, 0])).toBeCloseTo(0);
    expect(evalMicroSdf(shape('torus'), [0, .5, 0])).toBeGreaterThan(0);
    expect(evalMicroSdf(shape('arch'), [0, .1, 0])).toBeGreaterThan(0);
    expect(evalMicroSdf(shape('wedge'), [0, .4, 0])).toBeLessThan(0);
    expect(evalMicroSdf(shape('capsule'), [0, 1, 0])).toBeCloseTo(0);
    expect(evalMicroSdf(shape('cone'), [.25, .5, 0])).toBeCloseTo(0);
    const rotated = shape('box', { scale: [.2, .4, 1], rot: [0, Math.PI / 2, 0] });
    expect(evalMicroSdf(rotated, [.4, .5, 0])).toBeLessThan(0);
    expect(evalMicroSdf(rotated, [0, .5, .1])).toBeCloseTo(0);
    expect(evalMicroSdf(rotated, [0, .5, .4])).toBeGreaterThan(0);
    const b = computeMicroBounds(rotated);
    expect(b.min[0]).toBeCloseTo(-.5);
    expect(b.size[2]).toBeCloseTo(.2);
    expect(b.approxVolume).toBeCloseTo(.08);
  });

  test('all four recipes are canonical, readable and bounded', () => {
    expect(Object.keys(MICRO_PRESETS)).toHaveLength(4);
    for (const spec of Object.values(MICRO_PRESETS)) {
      expect(validateMicroGeometry(spec)).toEqual({ ok: true, value: spec });
      expect(summarizeMicroGeometry(spec)).toContain(spec.parts[0]!.kind);
      expect(summarizeMicroGeometry(spec).length).toBeLessThanOrEqual(120);
    }
  });

  test('relief.ts heightAt(x, z) grounds artifacts finitely on cozy terrain', () => {
    for (const [x, z] of [[0, 0], [4.5, 6.5], [-10, 12], [20, -18], [15, 14]] as const) {
      expect(Number.isFinite(heightAt(x, z))).toBe(true);
    }
  });

  test('MCP creates, reshapes, fences summaries, rejects invalid records and replays signed state', async () => {
    const bot = await createDaemonCitizen({
      displayName: 'Sculptor', chunks: ['0_0'], nativeStepMs: 0,
      storage: createMemoryStorage(), transport: createLoopbackBus().connect('a'.repeat(64))
    });
    await bot.start();
    try {
      const draft = { name: 'Sculpture', stateText: 'clay', accessRule: 'public', parentKind: 'chunk_ground', parentId: '0_0', portable: true };
      const create = await bot.callTool('create_artifact', { ...draft, microPreset: 'stone_idol' });
      expect(create.ok).toBe(true);
      const { artifact: a } = create.data as { artifact: SemanticArtifact };
      expect(a.microGeo).toEqual(MICRO_PRESETS.stone_idol);
      expect(isSemanticArtifact(a)).toBe(true);
      expect(isSemanticArtifact({ ...a, pos: { x: 0, y: -3, z: 0 } })).toBe(true);
      const wire = { type: 'artifact_create', chunk: '0_0', artifact: a };
      expect(isLinkPayload(wire, bot.peerId)).toBe(true);
      expect(isLinkPayload({ ...wire, artifact: { ...a, microGeo: {} } }, bot.peerId)).toBe(false);
      expect(isLinkPayload({
        type: 'artifact_mutate', chunk: '0_0', artifactId: a.artifactId, actionVerb: 'edit',
        newStateText: '', microGeo: shape('box', { color: 32 })
      }, bot.peerId)).toBe(false);
      expect(isSemanticArtifact({ ...a, microGeo: 123 })).toBe(false);
      expect((await bot.callTool('create_artifact', { ...draft, microGeo: shape() })).ok).toBe(true);
      expect((await bot.callTool('create_artifact', { ...draft, microPreset: 'constructor' })).ok).toBe(false);
      expect((await bot.callTool('create_artifact', { ...draft, microGeo: {} })).ok).toBe(false);
      const action = { artifactId: a.artifactId, actionVerb: 'reshape', newStateText: 'done' };
      expect((await bot.callTool('mutate_artifact', { ...action, microGeo: null })).ok).toBe(false);
      const changed = await bot.callTool('mutate_artifact', { ...action, microGeo: MICRO_PRESETS.guild_banner });
      expect(changed.ok).toBe(true);
      const updated = (changed.data as { artifact: SemanticArtifact }).artifact;
      const record = toStateRecord(updated, bot.peerId);
      expect(composeArtifacts([{ ...a, id: a.artifactId }], [record])[0]?.microGeo).toEqual(MICRO_PRESETS.guild_banner);
      const list = bot.readResource('town://artifacts') as Record<string, unknown>[];
      expect(list.find((x) => x.artifactId === a.artifactId)).toMatchObject({ partCount: 3, microSummary: expect.stringContaining('cylinder'), microBounds: expect.any(Object) });
      expect(bot.readResource('town://spatial-context')).toMatchObject({ artifacts: expect.arrayContaining([expect.objectContaining({ partCount: 3 })]) });
    } finally { await bot.stop(); }
  });

  test('portable preset travels through backpack, crate, loot and ground without losing its id', async () => {
    const bot = await createDaemonCitizen({
      displayName: 'Collector', chunks: ['0_0'], nativeStepMs: 0,
      storage: createMemoryStorage(), transport: createLoopbackBus().connect('b'.repeat(64))
    });
    await bot.start();
    try {
      for (const n of resourceNodesForChunk('0_0').filter(n => n.itemId === 'timber').slice(0, 3)) {
        await bot.callTool('move_to', { x: n.pos.x, z: n.pos.z });
        await bot.callTool('gather_resource', { nodeId: n.nodeId });
      }
      const craft = await bot.callTool('craft_item', { itemId: 'crate' });
      expect(craft.ok).toBe(true);
      const box = await bot.callTool('container_deposit', { slotIndex: (craft.data as { slotIndex: number }).slotIndex });
      const containerId = (box.data as { container: { id: string } }).container.id;
      const made = await bot.callTool('create_artifact', {
        name: 'Lamp', stateText: 'on', parentKind: 'actor_inventory',
        parentId: bot.peerId, microPreset: 'desk_lantern', portable: true, accessRule: 'public'
      });
      const id = (made.data as { artifactId: string }).artifactId;
      const slot = () => (bot.readResource('town://inventory') as ActorInventory).slots.findIndex(s => s?.kind === 'artifact' && s.artifactId === id);
      expect((await bot.callTool('equip_slot', { slotIndex: slot() })).ok).toBe(true);
      const deposit = await bot.callTool('container_deposit', { containerId, slotIndex: slot() });
      expect(deposit.ok).toBe(true);
      expect(slot()).toBe(-1);
      const take = { containerId, slotIndex: (deposit.data as { slotIndex: number }).slotIndex };
      expect((await bot.callTool('container_withdraw', take)).ok).toBe(true);
      expect((await bot.callTool('container_deposit', { containerId, slotIndex: slot() })).ok).toBe(true);
      expect((await bot.callTool('pilfer', { targetKind: 'container', targetId: containerId, slotIndex: take.slotIndex })).ok).toBe(true);
      const drop = await bot.callTool('drop_item', { slotIndex: slot() });
      expect(drop.data).toMatchObject({ artifact: { artifactId: id, parentKind: 'chunk_ground', microGeo: MICRO_PRESETS.desk_lantern } });
      expect(slot()).toBe(-1);
    } finally { await bot.stop(); }
  });
});
