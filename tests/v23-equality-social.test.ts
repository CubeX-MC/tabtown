import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  createSigner,
  evaluateConstraint,
  generateSecretKeyHex,
  issueCoreClaim,
  MAX_CONSTRAINT_TTL_MS,
  publicKeyFromSecret,
  validateAndCreateArtifact,
  validateConstraint,
} from '../packages/core/src/index';
import { createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import { createLoopbackBus } from '../packages/daemon/src/adapters/transport';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';
import { createAgentController, type AgentDeps } from '../src/agent/agentController';
import { applyAffordance, buildAffordances, createMind, decide, shouldAttend } from '../src/agent/engines/fsmEngine';
import { buildPrompt, parseAffordanceOutput } from '../src/agent/prompt';
import type { FromWorker, ToWorker } from '../src/agent/types';
import { actorIdFor, isLinkPayload, isSemanticArtifact } from '../src/net/validator';
import { actors, createActor } from '../src/state/actors';
import { useTownStore } from '../src/state/useTownStore';
import { perception } from './helpers';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  actors.clear();
});

describe('AI-to-AI 互识与平权建造', () => {
  test('AI 间对话附带 replyTo、问候范围 6m 与 120s 冷却、旁听不插话', () => {
    const rng = () => 0;
    expect(shouldAttend({ id: '1', fromId: 'x', fromName: '乙', fromKind: 'agent', text: '嗨', isAddressed: false }, () => 0.8)).toBe(false);
    expect(shouldAttend({ id: '1', fromId: 'x', fromName: '乙', fromKind: 'agent', text: '嗨', isAddressed: false }, () => 0.9)).toBe(false);

    const aiLine = { id: 'ai-msg-1', fromId: 'bot2', fromName: '阿北', fromKind: 'agent' as const, text: '你好呀', isAddressed: true };
    const reply = decide(perception({ heard: [aiLine] }), createMind(0), 10_000, rng);
    expect(reply.actions[0]).toMatchObject({ type: 'say', toId: 'bot2', replyTo: 'ai-msg-1' });

    const farNeighbor = { id: 'bot3', name: '小溪', kind: 'agent' as const, dist: 11.5, pos: { x: 11, y: 0, z: 6 } };
    expect(decide(perception({ nearby: [farNeighbor] }), createMind(0), 10_000, rng).speech).toBeNull();
    const close = { ...farNeighbor, dist: 6 };
    const greet1 = decide(perception({ nearby: [close] }), createMind(0), 10_000, rng);
    expect(greet1.speech?.kind).toBe('greet');
    expect(decide(perception({ nearby: [close] }), greet1.mind, 129_999, rng).speech).toBeNull();
    expect(decide(perception({ nearby: [close] }), greet1.mind, 130_000, rng).speech?.kind).toBe('greet');

    const prompt = buildPrompt(perception(), [], { kind: 'greet', toName: '小溪', prompt: '', actionIndex: 0 });
    expect(prompt[1]!.content).toContain('@小溪');
  });

  test('浏览器 AI Affordance 开放 build_blueprint / create_artifact / place_voxel 并兼容 0-5 索引', () => {
    const me = perception({ citizenKind: 'sovereign_citizen' });
    const opts = buildAffordances(me, createMind(0), 10_000, () => 0);
    const kinds = opts.map((o) => o.kind);
    expect(kinds).toContain('build_blueprint');
    expect(kinds).toContain('create_artifact');
    expect(kinds).toContain('place_voxel');
    expect(parseAffordanceOutput('{"choiceIndex":5,"speech":"搭一块"}', 5)).toEqual({ choiceIndex: 5, speech: '搭一块' });
    expect(parseAffordanceOutput('5', 5)).toEqual({ choiceIndex: 5, speech: '' });

    const m = createMind(0);
    const bpAct = applyAffordance(me, m, { index: 0, kind: 'build_blueprint', label: 'bp', blueprintId: 'pavilion' }, '茶亭', 10_000, () => 0);
    expect(bpAct.actions[0]).toMatchObject({ type: 'build_blueprint', blueprintId: 'pavilion', label: '茶亭' });
    const artAct = applyAffordance(me, m, { index: 0, kind: 'create_artifact', label: 'art' }, '心愿石', 10_000, () => 0);
    expect(artAct.actions[0]).toMatchObject({ type: 'create_artifact', name: '心愿石', accessRule: 'public' });
    const voxAct = applyAffordance(me, m, { index: 0, kind: 'place_voxel', label: 'v', voxelPos: { x: 2, y: 0, z: 3, material: 4 } }, '', 10_000, () => 0);
    expect(voxAct.actions[0]).toMatchObject({ type: 'place_voxel', x: 2, y: 0, z: 3, material: 4 });
  });

  test('控制器取消 AGENT_BUILD_SHARE=2 限制，群呼与问候自动 @ 对方，并分派平权建造动作', () => {
    class FakeWorker {
      static last: FakeWorker;
      onmessage: ((e: { data: FromWorker }) => void) | null = null;
      terminate = vi.fn();
      constructor() { FakeWorker.last = this; }
      postMessage(_m: ToWorker) {}
    }
    vi.useFakeTimers();
    vi.stubGlobal('Worker', FakeWorker);
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
    vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
    actors.clear();
    useTownStore.setState({
      engine: { tier: 2, state: 'ready', progress: 1, message: '' },
      casting: { role: 'resident', name: '', persona: '', look: null },
      props: [],
    });
    const self = createActor({ id: actorIdFor(A, 'self'), ownerPeerId: A, kind: 'human', name: '小王', avatarSeed: 1, pos: { x: 0, y: 0, z: 8 } }, true);
    actors.set(self.id, self);
    const place = vi.fn(() => null);
    const speakAs = vi.fn();
    const createArtifactAs = vi.fn();
    const buildBlueprintAs = vi.fn();
    const placeVoxelAs = vi.fn();
    const deps = {
      peerId: A,
      sovereignPeerId: 'c'.repeat(64),
      self,
      zone: { online: () => 1, isLeading: () => false, clock: { seconds: () => 0, weather: () => 'sunny' } },
      builder: { place, post: vi.fn(), usedQuota: vi.fn(() => 4), nudge: vi.fn(() => true) },
      keeper: { restoreProp: vi.fn(() => null) },
      chunk: () => '0_0',
      persona: () => 'x',
      speakAs,
      createArtifactAs,
      buildBlueprintAs,
      placeVoxelAs,
      onProxyReply: vi.fn(),
      onProxyFailed: vi.fn(),
      onSnapshot: vi.fn(),
      onPostcard: vi.fn(),
      broadcast: vi.fn(),
      isHidden: () => false,
      syncActorIds: vi.fn(),
      onBeat: vi.fn(),
    };
    const ctrl = createAgentController(deps as unknown as AgentDeps);
    vi.advanceTimersByTime(6_500);
    const resident = [...actors.values()].find((a) => a.kind === 'agent' && a.isLocal)!;
    resident.pos = { ...self.pos };
    FakeWorker.last.onmessage!({
      data: {
        type: 'actions',
        agentId: resident.id,
        actions: [
          { type: 'build', prefabId: 'bench' },
          { type: 'say', text: '早上好呀', toId: self.id, topic: '问候' },
          { type: 'create_artifact', name: '石碑', stateText: '刻字', accessRule: 'public' },
          { type: 'build_blueprint', blueprintId: 'hut', x: 5, z: 5 },
          { type: 'place_voxel', x: 1, y: 0, z: 2, material: 3 },
        ],
      },
    });
    // usedQuota() === 4 仍放行（不再被 AGENT_BUILD_SHARE = 2 拦死）
    expect(place).toHaveBeenCalled();
    expect(speakAs).toHaveBeenCalledWith(resident, '@小王 早上好呀', undefined, self.id);
    expect(createArtifactAs).toHaveBeenCalledTimes(1);
    expect(buildBlueprintAs).toHaveBeenCalledTimes(1);
    expect(placeVoxelAs).toHaveBeenCalledWith(resident, 1, 0, 2, 3);
    // 群呼命中 isAddressed
    ctrl.hear({ type: 'chat', actorId: self.id, channel: 'proximity', text: 'hello everyone', pos: { x: resident.pos.x + 12, y: 0, z: resident.pos.z } }, 'g1', A, 1);
    ctrl.close();
  });
});

describe('SemanticArtifact 通用约束原语与 MCP place_voxel', () => {
  test('validateConstraint / evaluateConstraint 覆盖限期、保释金、越界与非法参数拦截', () => {
    const now = Date.UTC(2026, 11, 28, 12, 0, 0);
    const bailKey = generateSecretKeyHex();
    const bailSigner = createSigner(bailKey, () => now);
    const bailClaim = issueCoreClaim(bailSigner, {
      claimId: 'bail-1',
      issuerName: 'Court',
      beneficiaryPeerId: B,
      serviceKind: 'bail',
      priorityWeight: 1,
      description: 'Bail release',
      transferable: false,
      burnOnRedeem: true,
      issuedAt: now,
      expiresAt: now + 60_000,
    });

    expect(validateConstraint(undefined, now)).toEqual({ ok: true });
    expect(validateConstraint({ kind: 'none' }, now)).toEqual({ ok: true });
    expect(validateConstraint({ kind: 'bad' as never }, now)).toEqual({ ok: false, error: 'invalid_constraint_kind' });
    expect(validateConstraint({ kind: 'tether', targetPeerId: 'bad' }, now)).toEqual({ ok: false, error: 'invalid_constraint_target' });
    expect(validateConstraint({ kind: 'tether', bailIssuerPeerId: 'bad' }, now)).toEqual({ ok: false, error: 'invalid_bail_issuer' });
    expect(validateConstraint({ kind: 'tether', radiusM: 99 }, now)).toEqual({ ok: false, error: 'invalid_constraint_radius' });
    expect(validateConstraint({ kind: 'zone_lock', expiresAt: now + MAX_CONSTRAINT_TTL_MS + 1 }, now)).toEqual({ ok: false, error: 'constraint_ttl_exceeded' });

    const valid = validateConstraint({ kind: 'tether', targetPeerId: B, radiusM: 3, bailIssuerPeerId: bailSigner.peerId }, now);
    expect(valid.ok).toBe(true);
    const c = valid.ok ? valid.constraint! : undefined;

    expect(evaluateConstraint(undefined, { x: 0, y: 0, z: 0 }, undefined, now).status).toBe('inactive');
    expect(evaluateConstraint(c, { x: 2, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, now).status).toBe('compliant');
    expect(evaluateConstraint(c, { x: 6, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, now).status).toBe('violated');
    expect(evaluateConstraint(c, { x: 6, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, now, bailClaim).status).toBe('bailed');
    expect(evaluateConstraint(c, { x: 6, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, c!.expiresAt! + 1).status).toBe('expired');

    const zone = validateConstraint({ kind: 'zone_lock', anchorPos: { x: 0, y: 0, z: 0 }, radiusM: 5, expiresAt: now + 60_000 }, now);
    expect(zone.ok).toBe(true);
    if (zone.ok) {
      expect(evaluateConstraint(zone.constraint, { x: 8, y: 0, z: 0 }, undefined, now).status).toBe('violated');
      const created = validateAndCreateArtifact({
        artifactId: 'cuff-1',
        name: '禁足令',
        parentKind: 'chunk_ground',
        parentId: '0_0',
        pos: { x: 0, y: 0, z: 0 },
        creatorPeerId: bailSigner.peerId,
        stateText: '临时限制 5m',
        accessRule: 'holder_only',
        constraint: zone.constraint,
        now,
      }, []);
      expect(created.ok).toBe(true);
      if (created.ok) {
        expect(isSemanticArtifact(created.artifact)).toBe(true);
        const { recentWitnesses: _rw, historyTail: _ht, ...wire } = created.artifact;
        expect(isLinkPayload({ type: 'artifact_create', chunk: '0_0', artifact: wire }, bailSigner.peerId)).toBe(true);
      }
    }
  });

  test('Daemon MCP 支持 place_voxel 放置/拆除退材及 create_artifact constraint', async () => {
    const bus = createLoopbackBus();
    const skA = generateSecretKeyHex();
    const skB = generateSecretKeyHex();
    const a = await createDaemonCitizen({ secretKeyHex: skA, displayName: 'MasonA', chunks: ['0_0'], storage: createMemoryStorage(), transport: bus.connect(publicKeyFromSecret(skA)) });
    const b = await createDaemonCitizen({ secretKeyHex: skB, displayName: 'PeerB', chunks: ['0_0'], storage: createMemoryStorage(), transport: bus.connect(publicKeyFromSecret(skB)) });
    await a.start();
    await b.start();

    expect((await a.callTool('place_voxel', { x: 20, y: 0, z: 0, material: 1 })).error).toBe('invalid_voxel_args');
    const placed = await a.callTool('place_voxel', { x: 3, y: 0, z: 4, material: 5 });
    expect(placed.ok).toBe(true);
    const matAfterPlace = (placed.data as { materials: number }).materials;
    const broke = await a.callTool('place_voxel', { x: 3, y: 0, z: 4, material: 0 });
    expect(broke.ok).toBe(true);
    expect((broke.data as { materials: number }).materials).toBe(matAfterPlace + 1);

    const art = await a.callTool('create_artifact', {
      name: '手铐协议演示',
      parentKind: 'chunk_ground',
      parentId: '0_0',
      pos: { x: 0, y: 0, z: 8 },
      stateText: '羁绊 3m',
      accessRule: 'holder_only',
      constraint: { kind: 'tether', targetPeerId: b.peerId, radiusM: 3 },
    });
    expect(art.ok).toBe(true);
    await vi.waitFor(() => {
      const list = b.readResource('town://artifacts') as { artifactId: string; constraint?: { kind: string } }[];
      expect(list.some((x) => x.constraint?.kind === 'tether')).toBe(true);
    });

    await a.stop();
    await b.stop();
  });
});
