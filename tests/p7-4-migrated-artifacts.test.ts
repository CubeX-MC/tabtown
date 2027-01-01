import { afterEach, describe, expect, test } from 'vitest';
import { createSigner, generateSecretKeyHex, type EnvelopeSigner, type SemanticArtifact } from '../packages/core/src/index';
import { createYjsWorld } from '../src/state/yjsWorld';

const OWNER = createSigner(generateSecretKeyHex());
const MOVER = createSigner(generateSecretKeyHex());
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const worlds: Array<ReturnType<typeof createYjsWorld>> = [];
afterEach(async () => {
  while (worlds.length) await worlds.pop()!.close();
});

const chair: SemanticArtifact = {
  artifactId: 'chair', name: 'chair', parentKind: 'chunk_ground', parentId: '0_0', homeChunk: '0_0', pos: { x: 1, y: 0, z: 1 },
  creatorPeerId: OWNER.peerId, holderPeerId: OWNER.peerId, stateText: 'idle', accessRule: 'public', portable: true,
  createdAt: 100, lastMutatedAt: 100, lastWitnessedAt: 100, recentWitnesses: [], historyTail: [],
};
const hauledWorld = async () => {
  const world = createYjsWorld({ signer: OWNER, links: () => [], send: () => {}, onChange: () => {}, roomId: `p74-${crypto.randomUUID().slice(0, 8)}` });
  worlds.push(world);
  world.setWindow(['0_0', '1_0']);
  await wait(60);
  const find = (chunk: string) => world.view(chunk as never).artifacts.find((a) => a.artifactId === 'chair');
  const edit = (over: Partial<SemanticArtifact>, as: EnvelopeSigner, chunk = '1_0') => {
    const now = Math.max(Date.now(), (find(chunk)?.lastMutatedAt ?? 0) + 1);
    expect(world.putArtifact(chunk as never, { ...find(chunk)!, lastMutatedAt: now, ...over }, as)).toBe(true);
    world.flushView();
  };
  expect(world.putArtifact('0_0', chair, OWNER)).toBe(true);
  world.flushView();
  expect(world.migrateArtifact('1_0', { ...find('0_0')!, parentId: '1_0', pos: { x: 70, y: 0, z: 0 }, lastMutatedAt: 200 }, MOVER)).toBe(true);
  world.flushView();
  return { world, find, edit };
};

describe('P7.4 furniture hauled into the next chunk stays editable', () => {
  test('the mover can touch it again without making it vanish', async () => {
    const { find, edit } = await hauledWorld();
    edit({ pos: { x: 72, y: 0, z: 0 } }, MOVER);
    expect(find('1_0')).toMatchObject({ pos: { x: 72 } });
    edit({ pos: { x: 74, y: 0, z: 0 } }, MOVER);
    expect(find('1_0')).toMatchObject({ pos: { x: 74 }, creatorPeerId: OWNER.peerId });
    expect(find('1_0')?.dismantled).not.toBe(true);
  });

  test('the creator can still move and dismantle it', async () => {
    const { find, edit } = await hauledWorld();
    edit({ pos: { x: 75, y: 0, z: 0 } }, OWNER);
    expect(find('1_0')).toMatchObject({ pos: { x: 75 } });
    edit({ dismantled: true }, OWNER);
    expect(find('1_0')?.dismantled).toBe(true);
  });

  test('a dismantle is final even when the mover writes later without knowing it', async () => {
    const { find, edit, world } = await hauledWorld();
    const stale = find('1_0')!;
    edit({ dismantled: true }, OWNER);
    world.putArtifact('1_0', { ...stale, pos: { x: 90, y: 0, z: 0 }, lastMutatedAt: Date.now() + 50 }, MOVER);
    world.flushView();
    expect(find('1_0')?.dismantled).toBe(true);
  });

  test('hauling it home again leaves exactly one live copy', async () => {
    const { find, edit, world } = await hauledWorld();
    edit({ pos: { x: 72, y: 0, z: 0 } }, MOVER);
    expect(world.migrateArtifact('0_0', { ...find('1_0')!, parentId: '0_0', pos: { x: 3, y: 0, z: 3 }, lastMutatedAt: Date.now() + 5 }, MOVER)).toBe(true);
    world.flushView();
    expect(world.allArtifacts().filter((a) => a.artifactId === 'chair' && !a.dismantled)).toHaveLength(1);
    expect(find('0_0')).toMatchObject({ pos: { x: 3 } });
    edit({ pos: { x: 4, y: 0, z: 4 } }, OWNER, '0_0');
    expect(find('0_0')).toMatchObject({ pos: { x: 4 } });
  });
});
