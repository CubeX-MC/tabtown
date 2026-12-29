import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { createMemoryKeeper } from '../src/app/memoryKeeper';
import { createActor } from '../src/state/actors';
import { HOUR_MS } from '../src/state/decay';
import { useTownStore } from '../src/state/useTownStore';
import type { YjsWorld } from '../src/state/yjsWorld';
import type { WitnessRecord } from '../src/types/protocol';
import { makeNote, makeProp } from './helpers';

const ME = 'a'.repeat(64);
const self = createActor({ id: `${ME}:self`, ownerPeerId: ME, kind: 'human', name: '甲', avatarSeed: 1, pos: { x: 0, y: 0, z: 0 } }, true);
const old = () => Date.now() - 60 * HOUR_MS;

/** 写进去的铭记会像真实世界那样回到物件上 */
const setup = () => {
  const witness = vi.fn((_chunk: string, record: WitnessRecord) => {
    useTownStore.setState((s) => ({ props: s.props.map((p) => (p.id === record.targetId ? { ...p, lastWitnessedAt: record.createdAt } : p)) }));
    return true;
  });
  return { witness, keeper: createMemoryKeeper({ world: { witness } as unknown as YjsWorld, peerId: ME, self, broadcast: vi.fn() }) };
};

describe('创建者照看自己的旧物', () => {
  beforeEach(() => useTownStore.setState({ props: [] }));

  test('反复铭记只写入一次', () => {
    const prop = { ...makeProp(ME), pos: { x: 0, y: 0, z: 0 }, createdAt: old() };
    useTownStore.setState({ props: [prop] });
    const { witness, keeper } = setup();

    const results = Array.from({ length: 20 }, () => keeper.restoreProp(self, prop.id));

    expect(witness).toHaveBeenCalledTimes(1);
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  test('自己的旧留言同样只写入一次', () => {
    const { witness, keeper } = setup();
    const note = { ...makeNote(ME), createdAt: old() };

    expect(keeper.restoreNote(note)).toBe(true);
    const saved = { ...note, lastWitnessedAt: witness.mock.calls[0]![1].createdAt };

    expect(keeper.restoreNote(saved)).toBe(false);
    expect(witness).toHaveBeenCalledTimes(1);
  });
});
