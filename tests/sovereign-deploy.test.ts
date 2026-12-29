import { beforeEach, describe, expect, test } from 'vitest';
import { loadSovereignIdentity, saveSovereignIdentity, setSovereignDeployment } from '../src/crypto/sovereign';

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
