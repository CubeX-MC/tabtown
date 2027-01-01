import { describe, expect, test } from 'vitest';
import { TAP_TOOLS, createSigner, generateSecretKeyHex } from '../packages/core/src/index';
import { createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import { createLoopbackBus } from '../packages/daemon/src/adapters/transport';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';

type AffordanceMenuOption = {
  index: number;
  kind: string;
  label?: string;
  available?: boolean;
  tool?: string;
  args?: Record<string, unknown>;
  requiresSpeech?: boolean;
};

describe('#66 speech-required affordances keep requiresSpeech in town://affordances', () => {
  test('daemon signboard menu surfaces artifact_action leave_message with requiresSpeech:true', async () => {
    const secretKeyHex = generateSecretKeyHex();
    const signer = createSigner(secretKeyHex);
    const loopback = createLoopbackBus().connect(signer.peerId);
    // The loopback adapter is wrapped with the WebRTC kind so the real daemon path writes Yjs chunk docs.
    const transport = { ...loopback, kind: 'node-datachannel' } as unknown as typeof loopback;
    const citizen = await createDaemonCitizen({
      secretKeyHex,
      displayName: 'NoticeWriter',
      chunks: ['0_0'],
      storage: createMemoryStorage(),
      transport,
      nativeStepMs: 0,
      antiEntropyMs: 0,
    });
    await citizen.start();
    try {
      const created = await citizen.callTool('create_artifact', {
        name: 'Town Notice',
        parentKind: 'chunk_ground',
        parentId: '0_0',
        stateText: 'Welcome to TabTown',
        accessRule: 'public',
        traits: ['signboard'],
        pos: { x: 0, y: 0, z: 10 },
        interactionRadius: 4,
      });
      expect(created.ok).toBe(true);
      const artifact = (created.data as { artifact: { artifactId: string } }).artifact;
      const moved = await citizen.callTool('move_to', { x: 0, z: 11 });
      expect(moved.ok).toBe(true);

      const menu = citizen.readResource('town://affordances') as AffordanceMenuOption[];
      expect(menu.map((o) => o.kind)).toEqual(expect.arrayContaining(['read_sign', 'leave_message', 'leave']));
      const leaveMessage = menu.find((o) => o.kind === 'leave_message');
      expect(leaveMessage).toMatchObject({
        available: true,
        tool: 'artifact_action',
        args: { action: 'leave_message', artifactId: artifact.artifactId },
        requiresSpeech: true,
      });
      // Non-speech actions must not be stamped with requiresSpeech.
      const readSign = menu.find((o) => o.kind === 'read_sign');
      expect(readSign).toMatchObject({
        tool: 'artifact_action',
        args: { action: 'read_sign', artifactId: artifact.artifactId },
      });
      expect(readSign?.requiresSpeech).toBeUndefined();
    } finally {
      await citizen.stop();
    }
  }, 30_000);

  test('planning menu propagates requiresSpeech for other mapped tools (create_artifact)', async () => {
    const secretKeyHex = generateSecretKeyHex();
    const signer = createSigner(secretKeyHex);
    const loopback = createLoopbackBus().connect(signer.peerId);
    const transport = { ...loopback, kind: 'node-datachannel' } as unknown as typeof loopback;
    const citizen = await createDaemonCitizen({
      secretKeyHex,
      displayName: 'Planner',
      chunks: ['1_0'],
      storage: createMemoryStorage(),
      transport,
      nativeStepMs: 0,
      antiEntropyMs: 0,
    });
    await citizen.start();
    try {
      const moved = await citizen.callTool('move_to', { x: 32, z: 6 });
      expect(moved.ok).toBe(true);
      const menu = citizen.readResource('town://affordances') as AffordanceMenuOption[];
      const createArtifact = menu.find((o) => o.kind === 'create_artifact');
      expect(createArtifact, `menu kinds: ${menu.map((o) => o.kind).join(', ')}`).toBeDefined();
      expect(createArtifact).toMatchObject({ tool: 'create_artifact', requiresSpeech: true });
      // Non-speech mapped options are not stamped with requiresSpeech.
      const blueprint = menu.find((o) => o.kind === 'build_blueprint');
      expect(blueprint?.tool).toBe('build_blueprint');
      expect(blueprint?.requiresSpeech).toBeUndefined();
    } finally {
      await citizen.stop();
    }
  }, 30_000);

  test('TAP artifact_action description advertises the leave_message speech requirement without schema drift', () => {
    const artifactAction = TAP_TOOLS.find((tool) => tool.name === 'artifact_action');
    expect(artifactAction).toBeDefined();
    const description = artifactAction?.description ?? '';
    expect(description).toContain('leave_message');
    expect(description).toMatch(/leave_message[^.]*requires[^.]*speech/i);
    expect(description).toContain('speech field');
    // Existing catalog guidance and action schema stay intact.
    expect(description).toContain('bake_bread');
    expect(description).toContain('claim_gated');
    const schema = artifactAction?.inputSchema as {
      properties?: { action?: { enum?: string[] }; speech?: { type?: string; maxLength?: number } };
      required?: string[];
    };
    expect(schema.required).toEqual(expect.arrayContaining(['artifactId', 'action']));
    expect(schema.properties?.action?.enum).toEqual(expect.arrayContaining(['leave_message', 'read_sign', 'bake_bread']));
    expect(schema.properties?.speech).toMatchObject({ type: 'string', maxLength: 120 });
  });
});
