import { afterEach, describe, expect, test, vi } from 'vitest';
import type * as Y from 'yjs';

const h = vi.hoisted(() => ({
  instances: [] as Array<{ name: string; doc: Y.Doc; resolves: Array<() => void>; destroyed: boolean }>,
}));

vi.mock('y-indexeddb', () => ({
  IndexeddbPersistence: class {
    readonly entry: { name: string; doc: Y.Doc; resolves: Array<() => void>; destroyed: boolean };
    constructor(name: string, doc: Y.Doc) {
      this.entry = { name, doc, resolves: [], destroyed: false };
      h.instances.push(this.entry);
    }
    once(event: string, callback: () => void) {
      if (event === 'synced') queueMicrotask(callback);
    }
    destroy() {
      this.entry.destroyed = true;
      return new Promise<void>((resolve) => this.entry.resolves.push(resolve));
    }
  },
}));

const { createYjsWorld } = await import('../src/state/yjsWorld');
const { createSigner, generateSecretKeyHex } = await import('../packages/core/src/index');

const worldFor = (roomId: string) => createYjsWorld({
  signer: createSigner(generateSecretKeyHex()),
  links: () => [],
  send: () => {},
  onChange: () => {},
  roomId,
});

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  h.instances.length = 0;
  vi.restoreAllMocks();
});

describe('P0.5 yjsWorld per-chunk lifecycle lock', () => {
  test('waits for persistence.destroy() before doc.destroy(), and reopen waits for the previous close', async () => {
    const world = worldFor(`p0-close-${Date.now()}`);
    world.setWindow(['0_0']);
    await flush();
    const firstEntry = h.instances[0]!;
    const firstDoc = world.docOf('0_0')!;
    expect(firstDoc).toBe(firstEntry.doc);
    const originalDestroy = firstDoc.destroy.bind(firstDoc);
    const destroySpy = vi.spyOn(firstDoc, 'destroy').mockImplementation(() => originalDestroy());

    const closeResult = world.close();
    await flush();
    expect(firstEntry.destroyed).toBe(true);
    expect(destroySpy).not.toHaveBeenCalled();

    // Reopening while persistence.destroy() is still pending must not create a new doc yet.
    world.setWindow(['0_0']);
    await flush();
    expect(h.instances).toHaveLength(1);
    expect(world.docOf('0_0')).toBeUndefined();

    // Resolve the old destroy; the doc can now be destroyed and only then reopened.
    firstEntry.resolves.shift()!();
    await flush();
    expect(destroySpy).toHaveBeenCalledTimes(1);
    expect(h.instances).toHaveLength(2);
    const secondDoc = world.docOf('0_0');
    expect(secondDoc).toBeDefined();
    expect(secondDoc).not.toBe(firstDoc);
    expect(h.instances[1]!.name).toMatch(/^town-v1-room-.*-chunk-0_0$/);
    await closeResult;
    const secondClose = world.close();
    await flush();
    expect(h.instances[1]!.destroyed).toBe(true);
    h.instances[1]!.resolves.shift()!();
    await secondClose;
    await flush();
  });
});
