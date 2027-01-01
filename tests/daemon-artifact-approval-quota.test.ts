import { describe, expect, test } from 'vitest';
import {
  createSigner, generateSecretKeyHex, generateSeedSmallvilleArtifacts,
  TAP_TOOLS, UNTRUSTED_FENCE_END, UNTRUSTED_FENCE_START,
} from '../packages/core/src/index';
import { createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import { createLoopbackBus } from '../packages/daemon/src/adapters/transport';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';
import { handleMcpRequest } from '../packages/daemon/src/mcp/server';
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

test('sign actions advertise text requirements and preserve a bounded, fenced read receipt without spending quota', async () => {
  const board = generateSeedSmallvilleArtifacts('0_0').find(a => a.catalogId === 'public_chalkboard')!;
  const storage = createMemoryStorage();
  await storage.set('state:citizen', { pos: board.pos });
  const secretKeyHex = generateSecretKeyHex();
  const citizen = await createDaemonCitizen({
    secretKeyHex, displayName: 'Reader', storage, transport: createLoopbackBus().connect(createSigner(secretKeyHex).peerId),
    budget: { maxHourlyArtifactMutations: 1 }, nativeStepMs: 0, antiEntropyMs: 0,
  });
  await citizen.start();
  try {
    const schema = TAP_TOOLS.find(t => t.name === 'artifact_action')!.inputSchema;
    expect(schema).toMatchObject({
      required: ['artifactId', 'action'],
      if: { properties: { action: { const: 'leave_message' } } },
      then: { required: ['speech'] },
    });
    const menu = citizen.readResource('town://affordances') as Array<{ kind: string; tool: string; args: Record<string, unknown> }>;
    const option = menu.find(o => o.kind === 'leave_message')!;
    expect(option).toMatchObject({ tool: 'artifact_action', requiresSpeech: true, args: { action: 'leave_message' } });
    expect(await citizen.callTool(option.tool, { ...option.args, speech: '   ' })).toMatchObject({ error: 'missing_message' });
    expect((await citizen.callTool(option.tool, { ...option.args, speech: 'Meet at noon' })).ok).toBe(true);
    expect(citizen.mind.activity?.code).toBe('working');
    const inventory = JSON.stringify(citizen.readResource('town://inventory'));
    const args = { artifactId: option.args.artifactId, action: 'read_sign' };
    const reply = await handleMcpRequest(citizen, {
      jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'artifact_action', arguments: args },
    }) as { result: { content: { text: string }[]; structuredContent: unknown } };
    const result = JSON.parse(reply.result.content[0]!.text);
    expect(reply.result.structuredContent).toEqual(result);
    expect(result).toMatchObject({ ok: true, data: { action: 'read_sign', changed: false, artifact: { artifactId: args.artifactId } } });
    for (const value of [result.data.receipt, result.data.artifact.production.message, result.data.artifact.historyTail.at(-1).statePreview]) {
      expect(value.startsWith(UNTRUSTED_FENCE_START)).toBe(true);
      expect(value).toContain('Meet at noon');
      expect(value.endsWith(UNTRUSTED_FENCE_END)).toBe(true);
    }
    const read = await handleMcpRequest(citizen, {
      jsonrpc: '2.0', id: 2, method: 'resources/read', params: { uri: 'town://artifacts' },
    }) as { result: { contents: { text: string }[] } };
    const sign = JSON.parse(read.result.contents[0]!.text).find((a: { artifactId: string }) => a.artifactId === args.artifactId);
    expect(sign.production.message).toBe(messageOf(citizen, String(args.artifactId)));
    expect(sign.historyTail.at(-1).statePreview).toContain(UNTRUSTED_FENCE_START);
    expect(citizen.mind.activity?.code).toBe('reading');
    expect(citizen.mind.lastActionResult).toContain('OK: read_sign');
    expect(citizen.mind.lastActionResult).toContain('Meet at noon');
    expect(citizen.budget.remaining().hourlyMutationsLeft).toBe(0);
    expect(JSON.stringify(citizen.readResource('town://inventory'))).toEqual(inventory);
  } finally {
    await citizen.stop();
  }
});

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
      const left = () => citizen.budget.remaining().hourlyMutationsLeft;
      const startLeft = left();
      expect(startLeft).toBe(1);
      const read = await citizen.callTool('artifact_action', { artifactId, action: 'read_sign' });
      expect(read.ok).toBe(true);
      const missing = await citizen.callTool('artifact_action', { artifactId, action: 'leave_message' });
      expect(missing.ok).toBe(false);
      expect(left()).toBe(startLeft);

      const first = await citizen.callTool('artifact_action', { artifactId, action: 'leave_message', speech: 'first' });
      expect(first.ok).toBe(true);
      expect(left()).toBe(0);
      const before = messageOf(citizen, artifactId);
      const second = await citizen.callTool('artifact_action', { artifactId, action: 'leave_message', speech: 'second' });
      expect(second).toMatchObject({ ok: false, error: 'budget_exceeded:maxHourlyArtifactMutations' });
      expect(messageOf(citizen, artifactId)).toBe(before);
      expect((await citizen.callTool('artifact_action', { artifactId, action: 'read_sign' })).ok).toBe(true);
    } finally {
      await citizen.stop();
    }
  });
});
