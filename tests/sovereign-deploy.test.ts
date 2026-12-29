import { beforeEach, describe, expect, test } from 'vitest';
import { loadSovereignIdentity, readStoredSovereignPeerId, saveSovereignIdentity, setSovereignDeployment } from '../src/crypto/sovereign';

describe('独立 AI 公民的启用与暂停', () => {
  beforeEach(async () => {
    await saveSovereignIdentity(null);
  });

  test('停用再启用，还是同一位公民', async () => {
    const first = await setSovereignDeployment(true);
    expect(await setSovereignDeployment(false)).toBeNull();
    const again = await setSovereignDeployment(true);
    expect(again).toEqual(first);
    expect(await loadSovereignIdentity()).toEqual(first);
  });

  test('停用期间刷新页面，公民不登场', async () => {
    await setSovereignDeployment(true);
    await setSovereignDeployment(false);
    expect(await loadSovereignIdentity()).toBeNull();
    expect(await readStoredSovereignPeerId()).toMatch(/^[0-9a-f]{64}$/);
  });

  test('删除密钥后，再启用会换成新公民', async () => {
    const first = await setSovereignDeployment(true);
    await setSovereignDeployment(false);
    await saveSovereignIdentity(null);
    expect(await readStoredSovereignPeerId()).toBeNull();
    const next = await setSovereignDeployment(true);
    expect(next?.peerId).not.toBe(first?.peerId);
  });

  test('从没启用过就停用，不生成密钥', async () => {
    expect(await setSovereignDeployment(false)).toBeNull();
    expect(await loadSovereignIdentity()).toBeNull();
  });

  test('连着启用两次只生成一把密钥', async () => {
    const [a, b] = await Promise.all([setSovereignDeployment(true), setSovereignDeployment(true)]);
    expect(a?.peerId).toBe(b?.peerId);
    expect((await loadSovereignIdentity())?.peerId).toBe(a?.peerId);
  });
});
