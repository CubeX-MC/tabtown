import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  ARTIFACT_ACTION_IDS,
  TAP_TOOLS,
  TRAIT_ACTION_IDS,
  isLinkPayload,
} from '../packages/core/src/index';
import { chunkStatePath } from '../packages/daemon/src/adapters/chunkStore';
import { createHaulLease, evaluateHaulLease } from '../packages/core/src/protocol/haulLease';
import { kvDelete, kvSet } from '../src/crypto/idb';
import { DB_PREFIX, ROOM_DB_PREFIX, chunkDbName } from '../src/state/coldStore';
import { readRoomStorage, roomStorageKey } from '../src/state/roomStorage';
import { playerStateKey } from '../src/state/playerPersistence';

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

describe('P5 clean-break architecture guards', () => {
  test('storage uses v2 namespaces for browser IndexedDB, room KV, and daemon chunk files', async () => {
    expect(DB_PREFIX).toBe('town-v2-chunk-');
    expect(ROOM_DB_PREFIX).toBe('town-v2-room-');
    expect(chunkDbName('0_0')).toBe('town-v2-chunk-0_0');
    expect(chunkDbName('0_0', 'qa-room')).toBe('town-v2-room-qa-room-chunk-0_0');
    expect(roomStorageKey('claims', 'qa-room')).toBe('v2:qa-room:claims');
    expect(roomStorageKey('claims', undefined)).toBe('v2:town:claims');
    expect(playerStateKey('qa-room', 'actor-1')).toBe('tabtown-player-v2:qa-room:actor-1');
    const chunkPath = chunkStatePath('/data-root', 'qa-room', '0_0');
    expect(chunkPath).toContain('chunks-v2');
    expect(chunkPath).toContain('qa-room');
    expect(chunkPath.endsWith('0_0.ydoc')).toBe(true);
    // Bare v1 keys are never consulted, even when the v2 key is absent.
    await kvSet('claims', { legacy: true });
    try {
      expect(await readRoomStorage('claims')).toBeUndefined();
      await kvSet(roomStorageKey('claims', 'town'), { v2: true });
      expect(await readRoomStorage('claims')).toEqual({ v2: true });
      expect(await readRoomStorage('claims', 'other-room')).toBeUndefined();
    } finally {
      await kvDelete('claims');
      await kvDelete(roomStorageKey('claims', 'town'));
    }
    const roomSrc = read('src/state/roomStorage.ts');
    expect(roomSrc).not.toContain('legacyRoomStorageKey');
    expect(roomSrc).not.toMatch(/DEFAULT_ROOM_ID/);
    expect(roomSrc).not.toMatch(/normalizeRoomId\(roomId\) ===/);
  });

  test('single render ownership: both legacy layers are gone and every layer dispatches through the classifier', () => {
    expect(existsSync(join(ROOT, 'src/world/ArtifactPropsLayer.tsx'))).toBe(true);
    expect(existsSync(join(ROOT, 'src/world/PlacedPropsLayer.tsx'))).toBe(false);
    expect(existsSync(join(ROOT, 'src/world/UnifiedPropsLayer.tsx'))).toBe(false);
    const canvas = read('src/world/TownCanvas.tsx');
    expect(canvas.match(/<ArtifactPropsLayer\b/g)).toHaveLength(1);
    expect(canvas).not.toMatch(/PlacedPropsLayer|UnifiedPropsLayer/);
    const props = read('src/world/ArtifactPropsLayer.tsx');
    const artifacts = read('src/world/ArtifactsLayer.tsx');
    const buildings = read('src/world/BuildingsLayer.tsx');
    for (const src of [props, artifacts, buildings]) {
      expect(src).toContain('classifyArtifactRenderer');
      expect(src).toContain('isLiveArtifact');
    }
    expect(props).not.toMatch(/UnifiedPropsLayer\.tsx|PlacedPropsLayer\.tsx/);
    const classifier = read('packages/core/src/protocol/artifactView.ts');
    expect(classifier).toContain("export const classifyArtifactRenderer");
    expect(classifier).toContain("'buildings'");
    expect(classifier).toContain("'props'");
    expect(classifier).toContain("'special'");
  });

  test('legacy Yjs props collection, migration, and daemon props map writers/readers are gone', () => {
    const yjs = read('src/state/yjsWorld.ts');
    expect(yjs).not.toMatch(/getMap[^\n]*\('props'\)|placeProp|removeProp|movePropTo|rawLegacyProps|migrateLegacyProp|composeProps/);
    expect(yjs).toContain('derivePlacedPropsFromArtifacts');
    const seeds = read('packages/core/src/protocol/townWorldSeeds.ts');
    expect(seeds).not.toMatch(/migrateLegacyProp|migratedPropIds|PlacedProp/);
    const daemon = read('packages/daemon/src/daemon.ts');
    expect(daemon).not.toMatch(/getMap[^\n]*\('props'\)|writeCollectionEntry\([^\n]*'props'|blueprint_placed|PropRecord|legacySeeds|traitNotFoundError/);
    // Old top-level tool names are rejected as unknown tools, never forwarded as compatibility aliases.
    expect(daemon).toContain("name !== 'artifact_action' && (isTraitActionId(name) || isArtifactActionId(name))");
    expect(daemon).toContain('derivedProps');
    expect(read('src/app/townClient.ts')).not.toMatch(/world\.removeProp\(|legacyProp\b/);
  });

  test('durability is ledger-only (no legacy absolute anchor fallback)', () => {
    const physics = read('packages/core/src/protocol/physics.ts');
    expect(physics).not.toMatch(/legacyDamageAnchor|legacy-dmg/);
    const sync = read('packages/core/src/protocol/artifactSync.ts');
    expect(sync).not.toMatch(/hasLedger|Legacy records without a ledger/);
    const daemon = read('packages/daemon/src/daemon.ts');
    expect(daemon).not.toMatch(/r\.physics \?\? cur\.physics/);
    expect(daemon).toContain('ledger-only durability');
  });

  test('haulLease is mandatory in protocol types, validator, and the lease evaluator', () => {
    const types = read('packages/core/src/protocol/types.ts');
    const physicsBlock = types.slice(types.indexOf('export type PhysicsPayload ='), types.indexOf('export type LinkPayload ='));
    expect(physicsBlock).not.toContain('haulLease?:');
    expect(physicsBlock.match(/haulLease: HaulLease/g)?.length).toBeGreaterThanOrEqual(5);
    const validator = read('packages/core/src/protocol/validator.ts');
    expect(validator).not.toMatch(/p\.haulLease === undefined/);
    const lease = read('packages/core/src/protocol/haulLease.ts');
    expect(lease).not.toMatch(/legacySession|legacy lease-less|leaseCompatible/);
    const A = 'a'.repeat(64);
    const valid = createHaulLease('haul-1', A, 10_000);
    for (const payload of [
      { type: 'start_haul', chunk: '0_0', artifactId: 'bench' },
      { type: 'assist_haul', chunk: '0_0', artifactId: 'bench' },
      { type: 'leave_haul', chunk: '0_0', artifactId: 'bench' },
      { type: 'finish_haul', chunk: '0_0', artifactId: 'bench', x: 0, z: 0, rot: 0 },
      { type: 'haul_pose', artifactId: 'bench', leaderId: A, helperIds: [], x: 0, z: 0, rot: 0, strain01: 0 },
    ]) {
      expect(isLinkPayload(payload, A), `${payload.type} without lease must be rejected`).toBe(false);
      expect(isLinkPayload({ ...payload, haulLease: valid }, A), `${payload.type} with lease must be accepted`).toBe(true);
    }
    const leaseLess = { leaderId: A } as unknown as { leaderId: string; haulLease: typeof valid };
    expect(evaluateHaulLease({ kind: 'haul_pose', sender: A, now: 10_000, session: leaseLess, lease: valid, announcedLeaderId: A })).toEqual({ ok: false, reason: 'lease_mismatch' });
    expect(evaluateHaulLease({ kind: 'finish_haul', sender: A, now: 10_000, session: leaseLess, lease: valid })).toEqual({ ok: false, reason: 'lease_mismatch' });
    expect(evaluateHaulLease({ kind: 'haul_pose', sender: A, now: 10_000, session: { leaderId: A, haulLease: valid }, announcedLeaderId: A })).toEqual({ ok: false, reason: 'lease_mismatch' });
    expect(evaluateHaulLease({ kind: 'haul_pose', sender: A, now: 10_000, session: { leaderId: A, haulLease: valid }, lease: valid, announcedLeaderId: A })).toEqual({ ok: true });
  });

  test('TAP/MCP exposes artifact_action as the only action entry point (old tool names removed)', () => {
    const names = TAP_TOOLS.map((tool) => tool.name);
    const oldNames = [...ARTIFACT_ACTION_IDS, ...TRAIT_ACTION_IDS];
    expect(oldNames.length).toBeGreaterThan(10);
    for (const old of oldNames) expect(names, `legacy top-level tool ${old}`).not.toContain(old);
    expect(names).toContain('artifact_action');
    const actionTool = TAP_TOOLS.find((tool) => tool.name === 'artifact_action')!;
    const schema = actionTool.inputSchema as { properties?: { action?: { enum?: string[] } }; required?: string[] };
    for (const action of oldNames) expect(schema.properties?.action?.enum, `artifact_action enum ${action}`).toContain(action);
    expect(schema.required).toEqual(expect.arrayContaining(['artifactId', 'action']));
    const affordances = read('packages/core/src/agent/affordances.ts');
    expect(affordances).not.toMatch(/tool: '(toggle_lamp|wish_fountain|play_piano|bake_bread|take_output|add_fuel|warm_up|station_insert|station_take|craft_recipe|gramophone_[a-z_]+|shelf_[a-z_]+|store_item|take_item|read_sign|leave_message)'/);
    expect(affordances).toMatch(/tool: 'artifact_action'/);
  });

  test('legacy cassette normalization and default-room bare-key fallback are removed', () => {
    const relic = read('packages/core/src/protocol/mediaRelic.ts');
    expect(relic).not.toContain('cassette');
    const items = read('packages/core/src/protocol/items.ts');
    expect(items).not.toContain('cassette');
    const stations = read('packages/core/src/protocol/stations.ts');
    expect(stations).not.toContain('cassette');
    expect(read('packages/core/src/protocol/validator.ts')).not.toContain('cassette');
  });
});
