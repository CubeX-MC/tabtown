import { beforeEach, describe, expect, test, vi } from 'vitest';
import { kvDelete, kvGet, kvSet } from '../src/crypto/idb';
import { createIdentity, deserializeIdentity, loadOrCreateIdentity, parseIdentity, resetIdentityCacheForTests, sanitizeName, saveIdentity, serializeIdentity } from '../src/crypto/identity';
import { canonicalJson, isEnvelopeShape, isPeerId, publicKeyFromSecret, verifyEnvelope } from '../src/crypto/signing';
import { newSigner } from './helpers';

describe('签名', () => {
  test('规范化 JSON 与键顺序无关并忽略 undefined', () => {
    expect(canonicalJson({ b: 1, a: [{ d: null, c: '字' }], x: undefined })).toBe(canonicalJson({ a: [{ c: '字', d: null }], b: 1 }));
    expect(() => canonicalJson({ a: NaN })).toThrow();
    expect(canonicalJson(undefined)).toBe('null');
  });
  test('签名可验证，任何字段被改都会失败', () => {
    const env = newSigner().sign({ text: '你好' });
    expect(verifyEnvelope(env)).toBe(true);
    expect(verifyEnvelope({ ...env, payload: { text: '坏' } })).toBe(false);
    expect(verifyEnvelope({ ...env, seq: env.seq + 1 })).toBe(false);
    expect(verifyEnvelope({ ...env, timestamp: env.timestamp + 1 })).toBe(false);
    expect(verifyEnvelope({ ...env, senderPeerId: newSigner().peerId })).toBe(false);
    expect(verifyEnvelope({ ...env, signature: 'zz' })).toBe(false);
  });
  test('序号在时钟停滞或倒退时仍严格递增', () => {
    let t = 1000;
    const s = newSigner(() => t);
    const first = s.sign({}).seq; const second = s.sign({}).seq; t = 5;
    expect(second).toBe(first + 1);
    expect(s.sign({}).seq).toBe(first + 2);
  });
  test('信封形状校验', () => {
    const env = newSigner().sign({});
    expect(isEnvelopeShape(env)).toBe(true);
    for (const bad of [null, 'x', { ...env, seq: 1.5 }, { ...env, signature: 'ab' }, { ...env, payload: null }, { ...env, senderPeerId: 'X' }]) expect(isEnvelopeShape(bad)).toBe(false);
    expect(isPeerId('A'.repeat(64))).toBe(false);
  });
});

describe('身份', () => {
  beforeEach(async () => { resetIdentityCacheForTests(); vi.stubGlobal('navigator', {}); await kvDelete('identity'); });
  test('导出后导入得到同一身份，公钥由私钥推导', () => {
    const id = createIdentity();
    expect(deserializeIdentity(serializeIdentity(id))).toEqual(id);
    expect(parseIdentity({ ...id, peerId: 'f'.repeat(64) }).peerId).toBe(publicKeyFromSecret(id.secretKeyHex));
  });
  test('拒绝无效文件并给出中文提示', () => {
    expect(() => deserializeIdentity('{')).toThrow('有效的 JSON');
    expect(() => deserializeIdentity('{}')).toThrow('身份文件');
    expect(() => deserializeIdentity('{"format":"symbiotic-town-identity"}')).toThrow('私钥');
  });
  test('名字清洗：控制字符、空白与长度', () => {
    expect(sanitizeName(' a\u0000\n b\u202e ')).toBe('a b');
    expect(sanitizeName('   ')).toBe('无名旅人');
    expect(sanitizeName('长'.repeat(50))).toHaveLength(20);
  });
  test('首次创建并持久化，再次读取相同', async () => {
    const first = await loadOrCreateIdentity();
    expect((await loadOrCreateIdentity()).peerId).toBe(first.peerId);
  });
  test('存储损坏时重新生成', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await kvSet('identity', { secretKeyHex: 'bad' });
    expect(isPeerId((await loadOrCreateIdentity()).peerId)).toBe(true);
  });
  test('身份锁被占用时使用不落盘的临时身份', async () => {
    vi.stubGlobal('navigator', { locks: { request: async (_n: string, _o: unknown, cb: (l: null) => void) => cb(null) } });
    const guest = await loadOrCreateIdentity();
    expect(guest.ephemeral).toBe(true);
    await saveIdentity(guest);
    expect(await kvGet('identity')).toBeUndefined();
  });
});
