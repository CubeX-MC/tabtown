import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { executeWorldCommand, type WorldActorContext, type WorldCommandSnapshot } from '../packages/core/src/protocol/commands';
import { emptyInventory } from '../packages/core/src/protocol/items';
import type { SemanticArtifact } from '../packages/core/src/protocol/v2_1';
import type { AgentDeps } from '../src/agent/agentController';
import type { FromWorker, ToWorker } from '../src/agent/types';
import { actorIdFor } from '../src/net/validator';
import { actors, createActor } from '../src/state/actors';
import { useTownStore } from '../src/state/useTownStore';

const A = 'a'.repeat(64);
const OWNER = 'c'.repeat(64);
const SETTLED_MS = 6_100;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const signboard = (over: Partial<SemanticArtifact> = {}): SemanticArtifact => ({
  artifactId: 'sign_1',
  name: '欢迎牌',
  parentKind: 'chunk_ground',
  parentId: '0_0',
  pos: { x: 0, y: 0, z: 0 },
  creatorPeerId: OWNER,
  holderPeerId: OWNER,
  stateText: '欢迎来到 TabTown',
  accessRule: 'public',
  portable: false,
  createdAt: 1,
  lastMutatedAt: 1,
  lastWitnessedAt: 1,
  recentWitnesses: [],
  historyTail: [],
  traits: ['signboard'],
  ...over,
});

describe('#67 browser resident keeps success receipts (read-only actions included)', () => {
  test('core read_sign succeeds without a write and still returns the message text as its receipt', () => {
    const snapshot: WorldCommandSnapshot = { artifacts: [signboard()] };
    const ctx: WorldActorContext = {
      actorPeerId: OWNER,
      actorName: '甲',
      pos: { x: 0, z: 0 },
      inventory: emptyInventory(),
      now: 1_000_000,
    };
    const outcome = executeWorldCommand(snapshot, ctx, {
      type: 'artifact_action',
      artifactId: 'sign_1',
      action: 'read_sign',
    });
    expect(outcome.ok).toBe(true);
    expect(outcome.applied).toBe(false);
    expect(outcome.artifact?.artifactId).toBe('sign_1');
    expect(outcome.receipt).toBe('Read the message: "欢迎来到 TabTown"');
  });

  test('controller turns a successful action receipt into OK lastActionResult and the matching activity', async () => {
    const survivalAs = vi.fn(() => ({ receipt: 'Read the message: "欢迎来到 TabTown"' }));
    const x = await setupController(survivalAs);
    try {
      x.worker.posted.length = 0;
      x.act(x.resident.id, { type: 'artifact_action', artifactId: 'sign_1', action: 'read_sign', x: x.resident.pos.x, z: x.resident.pos.z });
      expect(survivalAs).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(1_000);
      expect(x.perceptions().at(-1)?.lastActionResult).toBe('OK: read_sign sign_1 Read the message: "欢迎来到 TabTown"');
      expect(x.deps.onActivity).toHaveBeenLastCalledWith(x.resident, 'reading');
    } finally {
      x.c.close();
    }
  });

  test('receipt details are bounded, empty receipts stay plain OK, and errors stay FAILED', async () => {
    const survivalAs = vi.fn();
    const x = await setupController(survivalAs);
    try {
      const act = (filename: string) => {
        x.worker.posted.length = 0;
        x.act(x.resident.id, { type: 'artifact_action', artifactId: filename, action: 'read_sign', x: x.resident.pos.x, z: x.resident.pos.z });
        vi.advanceTimersByTime(1_000);
        return x.perceptions().at(-1)?.lastActionResult;
      };

      survivalAs.mockReturnValueOnce({ receipt: 'x'.repeat(400) });
      const bounded = act('sign_long');
      expect(bounded).toHaveLength(256);
      expect(bounded?.startsWith('OK: read_sign sign_long ')).toBe(true);

      survivalAs.mockReturnValueOnce({ receipt: '   ' });
      expect(act('sign_blank')).toBe('OK: read_sign sign_blank');

      survivalAs.mockReturnValueOnce(null);
      expect(act('sign_plain')).toBe('OK: read_sign sign_plain');

      survivalAs.mockReturnValueOnce('sign_missing');
      expect(act('sign_missing')).toBe('FAILED: read_sign sign_missing sign_missing');
    } finally {
      x.c.close();
    }
  });
});

describe('#67 browser adapter wiring', () => {
  const townClient = readFileSync(join(process.cwd(), 'src/app/townClient.ts'), 'utf8');

  test('resident survivalAs commits only applied writes and returns a receipt for successful reads', () => {
    const survivalStart = townClient.indexOf('survivalAs: (actor, action) => {');
    const start = townClient.indexOf('const outcome = executeWorldCommand(worldCommandSnapshot(), ctx, command, browserEntryFor(actor));', survivalStart);
    const end = townClient.indexOf('// Restore relic works for any local actor', start);
    expect(survivalStart).toBeGreaterThan(-1);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const block = townClient.slice(start, end);
    expect(block).toContain('if (outcome.applied && outcome.artifact) {');
    expect(block).not.toContain('if (!outcome.applied || !outcome.artifact) return null;');
    expect(block).toContain('const receipt = outcome.receipt?.trim();');
    expect(block).toContain('return receipt ? { receipt } : null;');
  });
});

class FakeWorker {
  static last: FakeWorker;
  posted: ToWorker[] = [];
  onmessage: ((e: { data: FromWorker }) => void) | null = null;
  onerror: ((e: { message: string }) => void) | null = null;
  terminate = vi.fn();
  constructor() {
    FakeWorker.last = this;
  }
  postMessage(message: ToWorker) {
    this.posted.push(message);
  }
}

const setupController = async (survivalAs: ReturnType<typeof vi.fn>) => {
  vi.useFakeTimers();
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
  vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
  actors.clear();
  useTownStore.setState({ props: [], engine: { tier: 2, state: 'ready', progress: 1, message: '' } });
  const { createAgentController } = await import('../src/agent/agentController');
  const self = createActor({ id: actorIdFor(A, 'self'), ownerPeerId: A, kind: 'human', name: '甲', avatarSeed: 1, pos: { x: 0, y: 0, z: 8 } }, true);
  actors.set(self.id, self);
  const deps = {
    peerId: A,
    sovereignPeerId: OWNER,
    self,
    zone: { online: () => 1, isLeading: () => false, clock: { seconds: () => 0, weather: () => 'sunny' } },
    builder: { place: vi.fn(), post: vi.fn(), usedQuota: vi.fn(() => 0), nudge: vi.fn(() => true) },
    chunk: vi.fn(() => '0_0'),
    persona: () => '人设',
    speakAs: vi.fn(),
    onActivity: vi.fn(),
    survivalAs,
    broadcast: vi.fn(),
    isHidden: () => false,
    syncActorIds: vi.fn(),
    onBeat: vi.fn(),
    onProxyReply: vi.fn(),
    onProxyFailed: vi.fn(),
    onSnapshot: vi.fn(),
    onPostcard: vi.fn(),
    keeper: { restoreProp: vi.fn(() => null) },
  };
  const c = createAgentController(deps as unknown as AgentDeps);
  vi.advanceTimersByTime(SETTLED_MS);
  const resident = [...actors.values()].find((a) => a.kind === 'agent' && a.isLocal)!;
  expect(resident).toBeDefined();
  const worker = FakeWorker.last;
  const act = (agentId: string, ...actions: Extract<FromWorker, { type: 'actions' }>['actions']) =>
    worker.onmessage!({ data: { type: 'actions', agentId, actions } });
  const perceptions = () =>
    worker.posted.flatMap((m) => (m.type === 'perceive' ? m.perceptions.filter((p) => p.agentId === resident.id) : []));
  return { c, deps, resident, worker, act, perceptions };
};
