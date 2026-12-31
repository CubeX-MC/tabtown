import { describe, expect, test, vi } from 'vitest';
import { createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import { createLoopbackBus } from '../packages/daemon/src/adapters/transport';
import { createDaemonCitizen, type DaemonOptions } from '../packages/daemon/src/daemon';

let clock = 1_800_000_000_000;
const now = () => clock;

const reply = async () => '{"say":"早","episode":"在路边想事情","importance":4,"addSteps":["去看看"]}';

const spawn = async (bus: ReturnType<typeof createLoopbackBus>, over: Partial<DaemonOptions> = {}) => {
  const storage = over.storage ?? createMemoryStorage();
  const key = await storage.get<string>('identity:secretKeyHex');
  const { createSigner, generateSecretKeyHex } = await import('../packages/core/src/index');
  const secretKeyHex = key ?? generateSecretKeyHex();
  const citizen = await createDaemonCitizen({
    secretKeyHex, storage, transport: bus.connect(createSigner(secretKeyHex).peerId), now, nativeStepMs: 0, ...over,
  });
  await citizen.start();
  return citizen;
};

const natives = (c: Awaited<ReturnType<typeof spawn>>) => c.readResource('town://natives') as {
  natives: { nativeId: string; stateVersion: number; lastExecutorPeerId?: string; chunk: string }[];
  rental: { ticks: number; redeemed: number; lastError?: string };
};

const stepUntil = async (c: Awaited<ReturnType<typeof spawn>>, done: () => boolean) => {
  for (let i = 0; i < 20 && !done(); i += 1) {
    clock += 16_000;
    await c.stepNatives();
  }
  expect(done()).toBe(true);
};

const birth = async (founder: Awaited<ReturnType<typeof spawn>>) => {
  const res = await founder.callTool('create_native', { name: '石榴', temperament: '爱记事', coreValues: ['守信'], goal: '认识邻居', ticks: 5 });
  expect(res.ok).toBe(true);
  return (res.data as { nativeId: string }).nativeId;
};

describe('daemon compute rental', () => {
  test('a global_market daemon serves a native in a far chunk and is rewarded', async () => {
    const bus = createLoopbackBus();
    const founder = await spawn(bus, { chunks: ['5_-3'] });
    const nativeId = await birth(founder);

    const generate = vi.fn(reply);
    const renter = await spawn(bus, { chunks: ['0_0'], generate, rental: { scope: 'global_market' } });
    expect(natives(renter).natives).toHaveLength(0);
    clock += 61_000;
    await founder.stepNatives(); // beacon, then the renter pulls the chunk document
    expect(natives(renter).natives.map((n) => n.chunk)).toEqual(['5_-3']);

    await stepUntil(renter, () => natives(renter).rental.ticks === 1);
    const seen = natives(founder).natives.find((n) => n.nativeId === nativeId)!;
    expect(seen.stateVersion).toBe(1);
    expect(seen.lastExecutorPeerId).toBe(renter.peerId);
    await vi.waitFor(() => expect(natives(renter).rental.redeemed).toBe(1));
    const claims = renter.readResource('town://claims') as { held: { terms: { issuerPeerId: string; serviceKind: string } }[] };
    expect(claims.held.map((c) => [c.terms.issuerPeerId, c.terms.serviceKind])).toContainEqual([founder.peerId, 'proxy_inference']);
    await founder.stop();
    await renter.stop();
  });

  test('budget.json stops inference before anything is signed', async () => {
    const bus = createLoopbackBus();
    const generate = vi.fn(reply);
    const solo = await spawn(bus, { generate, budget: { maxHourlyNativeTicks: 1 } });
    await birth(solo);
    await stepUntil(solo, () => natives(solo).rental.ticks === 1);
    for (let i = 0; i < 5; i += 1) {
      clock += 40_000;
      await solo.stepNatives();
    }
    expect(generate).toHaveBeenCalledTimes(1);
    expect(natives(solo).rental.lastError).toBe('budget_exceeded:maxHourlyNativeTicks');
    await solo.stop();
  });

  test('a daemon without a model never takes work', async () => {
    const bus = createLoopbackBus();
    const idle = await spawn(bus);
    await birth(idle);
    clock += 60_000;
    expect(await idle.stepNatives()).toBeNull();
    expect(natives(idle).natives[0]!.stateVersion).toBe(0);
    await idle.stop();
  });

  test('workspaces survive a daemon restart', async () => {
    const bus = createLoopbackBus();
    const storage = createMemoryStorage();
    const first = await spawn(bus, { storage, generate: reply });
    const nativeId = await birth(first);
    await stepUntil(first, () => natives(first).rental.ticks === 1);
    await first.stop();
    const again = await spawn(bus, { storage });
    expect(natives(again).natives.map((n) => [n.nativeId, n.stateVersion])).toEqual([[nativeId, 1]]);
    await again.stop();
  });
});

describe('daemon resonance birth', () => {
  const trio = async () => {
    const bus = createLoopbackBus();
    const [a, b, c] = [await spawn(bus), await spawn(bus), await spawn(bus)];
    await a.callTool('move_to', { x: 18, z: 18 });
    const built = await a.callTool('build_blueprint', { blueprintId: 'native_cradle', x: 20, z: 20 });
    const cradlePropId = (built.data as { propId: string }).propId;
    for (const citizen of [a, b, c]) await citizen.callTool('move_to', { x: 21, z: 20 });
    return { a, b, c, cradlePropId };
  };
  const lightCradle = async (trioCitizens: Awaited<ReturnType<typeof spawn>>[], cradlePropId: string) => {
    for (const citizen of trioCitizens) await citizen.callTool('join_ritual', { blueprintPropId: cradlePropId });
    clock += 1_800;
    for (const citizen of trioCitizens) await citizen.callTool('join_ritual', { blueprintPropId: cradlePropId });
    clock += 1_800;
    for (const citizen of trioCitizens) await citizen.callTool('join_ritual', { blueprintPropId: cradlePropId });
    clock += 1_800;
    for (const citizen of trioCitizens) await citizen.callTool('join_ritual', { blueprintPropId: cradlePropId });
  };
  const invites = (d: Awaited<ReturnType<typeof spawn>>) =>
    (d.readResource('town://natives') as { invites: { nativeId: string }[] }).invites;
  const draft = { name: '石榴', temperament: '爱记事', coreValues: ['守信'], goal: '认识邻居' };

  test('three daemons light a cradle, one invites and two cosign', async () => {
    const { a, b, c, cradlePropId } = await trio();
    expect((await a.callTool('gather_native', { ...draft, cradlePropId })).error).toBe('not_in_lit_cradle');
    await lightCradle([a, b, c], cradlePropId);
    const started = await a.callTool('gather_native', { ...draft, cradlePropId });
    expect(started.ok).toBe(true);
    const { nativeId } = started.data as { nativeId: string };
    await vi.waitFor(() => expect(invites(b)).toHaveLength(1));
    expect((await b.callTool('cosign_native', { nativeId })).ok).toBe(true);
    expect(natives(a).natives).toHaveLength(0);
    await vi.waitFor(() => expect(invites(c)).toHaveLength(1));
    expect((await c.callTool('cosign_native', { nativeId })).ok).toBe(true);
    for (const citizen of [a, b, c]) await vi.waitFor(() => expect(natives(citizen).natives.map((n) => n.nativeId)).toEqual([nativeId]));
  });

  test('leaving the circle or answering twice is refused', async () => {
    const { a, b, c, cradlePropId } = await trio();
    await lightCradle([a, b, c], cradlePropId);
    const { nativeId } = (await a.callTool('gather_native', { ...draft, cradlePropId })).data as { nativeId: string };
    await vi.waitFor(() => expect(invites(b)).toHaveLength(1));
    await b.callTool('move_to', { x: 60, z: 60 });
    expect((await b.callTool('cosign_native', { nativeId })).error).toBe('not_in_lit_cradle');
    await b.callTool('move_to', { x: 21, z: 20 });
    expect((await b.callTool('cosign_native', { nativeId })).ok).toBe(true);
    expect((await b.callTool('cosign_native', { nativeId })).error).toBe('no_such_invite');
  });
});
