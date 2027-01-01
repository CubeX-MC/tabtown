import { describe, expect, test } from 'vitest';
import { createSigner, generateSecretKeyHex } from '../packages/core/src/index';
import { createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import { createLoopbackBus } from '../packages/daemon/src/adapters/transport';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';
import type { BudgetConfig } from '../packages/daemon/src/sandbox/budgetGate';

const spawn = async (budget: Partial<BudgetConfig>, onApprovalNeeded?: (tool: string, summary: string) => boolean) => {
  const bus = createLoopbackBus();
  const secretKeyHex = generateSecretKeyHex();
  const signer = createSigner(secretKeyHex);
  const citizen = await createDaemonCitizen({
    secretKeyHex, displayName: 'Gate', chunks: ['0_0'], storage: createMemoryStorage(), transport: bus.connect(signer.peerId),
    nativeStepMs: 0, antiEntropyMs: 0, budget, ...(onApprovalNeeded ? { onApprovalNeeded } : {}),
  });
  await citizen.start();
  const created = await citizen.callTool('create_artifact', {
    name: 'Notice', parentKind: 'chunk_ground', parentId: '0_0', stateText: 'blank', accessRule: 'public',
    traits: ['signboard'], interactionRadius: 6,
  });
  expect(created.ok).toBe(true);
  const artifact = (created.data as { artifact: { artifactId: string; pos: { x: number; z: number } } }).artifact;
  await citizen.callTool('move_to', { x: artifact.pos.x, z: artifact.pos.z });
  return { citizen, artifactId: artifact.artifactId };
};

const messageOf = (citizen: { readResource: (u: string) => unknown }, id: string) =>
  (citizen.readResource('town://artifacts') as Array<{ artifactId: string; production?: { message?: string } }>)
    .find((a) => a.artifactId === id)?.production?.message;

describe('#53 artifact actions share approval and the hourly mutation quota across entry points', () => {
  test('artifact_action carries the approval gate and the removed top-level alias is rejected', async () => {
    const asked: string[] = [];
    const { citizen, artifactId } = await spawn({ requireHumanApprovalFor: ['leave_message'] }, (tool) => { asked.push(tool); return false; });
    try {
      const direct = await citizen.callTool('leave_message', { artifactId, speech: 'hi' });
      const generic = await citizen.callTool('artifact_action', { artifactId, action: 'leave_message', speech: 'hi' });
      // P5 clean break: legacy per-verb tool names no longer exist; only artifact_action reaches approval.
      expect(direct).toMatchObject({ ok: false, error: 'unknown_tool' });
      expect(generic).toMatchObject({ ok: false, error: 'human_approval_required:leave_message' });
      expect(asked).toEqual(['leave_message']); // one prompt per operation
      expect(messageOf(citizen, artifactId)).toBeUndefined();
    } finally {
      await citizen.stop();
    }
  });

  test('an approved generic call succeeds and prompts exactly once', async () => {
    const asked: string[] = [];
    const { citizen, artifactId } = await spawn({ requireHumanApprovalFor: ['leave_message'] }, (tool) => { asked.push(tool); return true; });
    try {
      const generic = await citizen.callTool('artifact_action', { artifactId, action: 'leave_message', speech: 'approved' });
      expect(generic.ok).toBe(true);
      expect(asked).toEqual(['leave_message']);
    } finally {
      await citizen.stop();
    }
  });

  test('successful writes consume the quota once; reads, failures and exhausted quota change nothing', async () => {
    const { citizen, artifactId } = await spawn({ maxHourlyArtifactMutations: 1 });
    try {
      // spawn 只调用了 create_artifact 与 move_to（都不消耗变更配额），所以初始还剩 1 次。
      const left = () => citizen.budget.remaining().hourlyMutationsLeft;
      expect(left()).toBe(1);
      const read = await citizen.callTool('artifact_action', { artifactId, action: 'read_sign' });
      expect(read.ok).toBe(true);
      expect(left()).toBe(1);
      const missing = await citizen.callTool('artifact_action', { artifactId, action: 'leave_message' });
      expect(missing).toMatchObject({ ok: false, error: 'missing_message' });
      expect(left()).toBe(1);

      const first = await citizen.callTool('artifact_action', { artifactId, action: 'leave_message', speech: 'first' });
      expect(first.ok).toBe(true);
      expect(left()).toBe(0);
      const before = messageOf(citizen, artifactId);
      const second = await citizen.callTool('artifact_action', { artifactId, action: 'leave_message', speech: 'second' });
      expect(second).toMatchObject({ ok: false, error: 'budget_exceeded:maxHourlyArtifactMutations' });
      expect(left()).toBe(0);
      expect(messageOf(citizen, artifactId)).toBe(before);
      expect((await citizen.callTool('artifact_action', { artifactId, action: 'read_sign' })).ok).toBe(true);
      expect(left()).toBe(0);
    } finally {
      await citizen.stop();
    }
  });
});
