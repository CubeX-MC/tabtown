import { describe, expect, test } from 'vitest';
import {
  countItemInInventory,
  createSigner,
  generateSecretKeyHex,
  inventoryFromPackSlots,
  type ActorInventory,
} from '../packages/core/src/index';
import { createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import { createLoopbackBus } from '../packages/daemon/src/adapters/transport';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';

const stored = async (storage: ReturnType<typeof createMemoryStorage>) =>
  (await storage.get<{ inventory: ActorInventory }>('state:citizen'))!.inventory;
const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('#52 daemon persists the backpack snapshot after object/station writes (before stop)', () => {
  test('bake_bread and station_take output are visible in storage while running', async () => {
    const secretKeyHex = generateSecretKeyHex();
    const signer = createSigner(secretKeyHex);
    const storage = createMemoryStorage();
    await storage.set('state:citizen', {
      inventory: inventoryFromPackSlots([{ slotIndex: 0, itemId: 'flour', qty: 1 }]),
      pos: { x: 0, y: 0, z: 0 },
      chunkKey: '0_0',
    });
    const daemon = await createDaemonCitizen({
      secretKeyHex, displayName: 'Baker', chunks: ['0_0'], storage,
      transport: createLoopbackBus().connect(signer.peerId), nativeStepMs: 0, antiEntropyMs: 0,
    });
    await daemon.start();
    try {
      const created = await daemon.callTool('create_artifact', {
        name: 'Oven', parentKind: 'chunk_ground', parentId: '0_0', stateText: 'idle', accessRule: 'public', catalogId: 'cooking_stove',
      });
      const artifactId = (created.data as { artifactId: string }).artifactId;
      expect(countItemInInventory(await stored(storage), 'flour')).toBe(1);

      // A failed action must not touch the stored snapshot.
      expect((await daemon.callTool('artifact_action', { artifactId, action: 'store_item' })).ok).toBe(false);

      expect((await daemon.callTool('artifact_action', { artifactId, action: 'bake_bread' })).ok).toBe(true);
      await settle(600);
      expect(countItemInInventory(await stored(storage), 'flour')).toBe(0);

      const taken = await daemon.callTool('artifact_action', { artifactId, action: 'station_take', slot: 'output' });
      expect(taken.ok).toBe(true);
      await settle(600);
      expect(countItemInInventory(daemon.readResource('town://inventory') as ActorInventory, 'bread')).toBe(1);
      expect(countItemInInventory(await stored(storage), 'bread')).toBe(1);
    } finally {
      await daemon.stop();
    }
  });
});
