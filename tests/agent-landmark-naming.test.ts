import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { AgentDeps } from '../src/agent/agentController';
import type { FromWorker, ToWorker } from '../src/agent/types';
import type { SemanticLandmark } from '../packages/core/src/protocol/landmarks';
import type { PlacedProp } from '../src/types/protocol';
import { actorIdFor } from '../src/net/validator';
import { actors, createActor } from '../src/state/actors';
import { useTownStore } from '../src/state/useTownStore';
import { wait } from './helpers';

const A = 'a'.repeat(64);
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('agent worker natural wonder naming', () => {
  const out: FromWorker[] = [];
  const scope = { postMessage: (m: FromWorker) => void out.push(m), onmessage: null as unknown as (e: { data: ToWorker }) => void };
  Object.assign(globalThis, { self: scope });
  const send = (data: ToWorker) => scope.onmessage({ data });
  const reports = () => out.filter((m) => m.type === 'engine').map((m) => m.report);
  beforeEach(async () => {
    out.length = 0;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    if (!scope.onmessage) await import('../src/agent/agent.worker');
  });

  test('runs one low-priority reflection naming call, cleans the reply, and reports failures', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('{}'))
      .mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ message: { content: '「星语古树」。' } }] })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ message: { content: '   ' } }] })));
    vi.stubGlobal('fetch', fetchMock);
    send({ type: 'engine', config: { tier: 3, backend: 'bridge', baseUrl: 'http://localhost:1/v1', model: 'm' } });
    await vi.waitFor(() => expect(reports().at(-1)).toMatchObject({ tier: 3, state: 'ready' }));
    send({ type: 'highlight', agentId: 'w-name', event: { kind: 'encounter', chunk: '0_0', pos: { x: 0, y: 0, z: 0 }, rawSummary: 'discovery' } });
    send({ type: 'name_landmark', agentId: 'w-name', landmark: { id: 'nat_w1', kind: 'elder', x: 3, z: 4, dist: 5 } });
    await vi.waitFor(() => expect(out.find((m) => m.type === 'landmark_named')).toMatchObject({
      agentId: 'w-name', landmarkId: 'nat_w1', name: '星语古树',
    }));
    send({ type: 'name_landmark', agentId: 'w-name', landmark: { id: 'nat_w2', kind: 'pond', x: 6, z: 8, dist: 9 } });
    await vi.waitFor(() => expect(out.find((m) => m.type === 'landmark_name_failed')).toMatchObject({
      agentId: 'w-name', landmarkId: 'nat_w2',
    }));
    expect(fetchMock).toHaveBeenCalledTimes(3);
    send({ type: 'name_landmark', agentId: 'missing-agent', landmark: { id: 'nat_w3', kind: 'pond', x: 1, z: 1, dist: 2 } });
    await wait(10);
    expect(out.filter((m) => m.type === 'landmark_named' || m.type === 'landmark_name_failed')).toHaveLength(2);
    send({ type: 'engine', config: { tier: 0 } });
    await vi.waitFor(() => expect(reports().at(-1)).toMatchObject({ tier: 0, state: 'ready' }));
    send({ type: 'name_landmark', agentId: 'w-name', landmark: { id: 'nat_w4', kind: 'spire', x: 1, z: 1, dist: 2 } });
    await vi.waitFor(() => expect(out.find((m) => m.type === 'landmark_name_failed' && m.landmarkId === 'nat_w4')).toBeTruthy());
    send({ type: 'retire', agentId: 'w-name' });
  });
});

const SETTLED_MS = 6_100;
const makeWonder = (id: string, pos: { x: number; z: number }, patch: Partial<SemanticLandmark> = {}): SemanticLandmark => ({
  id, kind: 'elder', chunk: '0_0', pos: { x: pos.x, y: 0, z: pos.z }, source: 'natural',
  canonical_name: null, aliases: {}, named_by: null, named_at: null, status: 'active', updated_at: 0, ...patch,
});

describe('agent controller natural wonder discovery wiring', () => {
  class FakeWorker {
    static last: FakeWorker;
    posted: ToWorker[] = [];
    onmessage: ((e: { data: FromWorker }) => void) | null = null;
    onerror: ((e: { message: string }) => void) | null = null;
    terminate = vi.fn();
    constructor() { FakeWorker.last = this; }
    postMessage(m: ToWorker) { this.posted.push(m); }
  }
  const setup = async () => {
    vi.useFakeTimers();
    vi.stubGlobal('Worker', FakeWorker);
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
    vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
    actors.clear();
    useTownStore.setState({ props: [], landmarks: [], engine: { tier: 2, state: 'ready', progress: 1, message: '' } });
    const { createAgentController } = await import('../src/agent/agentController');
    const self = createActor({ id: actorIdFor(A, 'self'), ownerPeerId: A, kind: 'human', name: '甲', avatarSeed: 1, pos: { x: 0, y: 0, z: 8 } }, true);
    actors.set(self.id, self);
    const landmarks: SemanticLandmark[] = [];
    const namePlaceAs = vi.fn();
    const deps = {
      peerId: A, sovereignPeerId: 'c'.repeat(64), self,
      zone: { online: () => 1, isLeading: () => false, clock: { seconds: () => 0, weather: () => 'sunny' } },
      builder: { place: vi.fn(), post: vi.fn(), usedQuota: vi.fn(() => 0), nudge: vi.fn(() => true) },
      chunk: vi.fn(() => '0_0'), persona: () => '人设', speakAs: vi.fn(), onActivity: vi.fn(),
      survivalAs: vi.fn(() => null as string | null), broadcast: vi.fn(), isHidden: () => false, syncActorIds: vi.fn(), onBeat: vi.fn(),
      onProxyReply: vi.fn(), onProxyFailed: vi.fn(), onSnapshot: vi.fn(), onPostcard: vi.fn(),
      keeper: { restoreProp: vi.fn(() => null as PlacedProp | null) },
      landmarks: () => landmarks,
      namePlaceAs,
    };
    const c = createAgentController(deps as unknown as AgentDeps);
    const resident = () => [...actors.values()].find((a) => a.kind === 'agent' && a.isLocal);
    return { c, deps, landmarks, namePlaceAs, resident, worker: FakeWorker.last };
  };

  test('enqueues a single naming call per sighted unnamed wonder and applies the resulting name', async () => {
    const x = await setup();
    vi.advanceTimersByTime(SETTLED_MS);
    const resident = x.resident()!;
    expect(resident).toBeDefined();
    const at = { x: resident.pos.x + 4, z: resident.pos.z };
    x.landmarks.push(
      makeWonder('nat_named', at, { canonical_name: '旧名' }),
      makeWonder('nat_dead', at, { status: 'destroyed' }),
      makeWonder('nat_far', { x: resident.pos.x + 200, z: resident.pos.z }),
      makeWonder('nat_built', at, { source: 'built' }),
      makeWonder('nat_sighted', at),
    );
    x.worker.posted.length = 0;
    const posts = () => x.worker.posted.filter((m) => m.type === 'name_landmark');
    vi.advanceTimersByTime(1_000);
    expect(posts()).toHaveLength(1);
    expect(posts()[0]).toMatchObject({ agentId: resident.id, landmark: { id: 'nat_sighted', kind: 'elder' } });
    vi.advanceTimersByTime(3_000);
    expect(posts()).toHaveLength(1);
    x.worker.onmessage!({ data: { type: 'landmark_named', agentId: resident.id, landmarkId: 'nat_sighted', name: '星语古树' } });
    expect(x.namePlaceAs).toHaveBeenCalledExactlyOnceWith(resident, 'nat_sighted', '星语古树');
    x.worker.onmessage!({ data: { type: 'landmark_name_failed', agentId: resident.id, landmarkId: 'nat_sighted' } });
    x.worker.onmessage!({ data: { type: 'landmark_named', agentId: 'gone', landmarkId: 'nat_sighted', name: '忽略' } });
    expect(x.namePlaceAs).toHaveBeenCalledTimes(1);
    x.c.close();
  });
});
