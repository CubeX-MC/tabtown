import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import {
  computeMetabolicSnapshot, computeSelfRestoreTimestamp, createSigner, enforceArtifactCaps, generateSecretKeyHex, issueCoreClaim,
  mutateArtifactIfAllowed, publicKeyFromSecret, SELF_RESTORE_FLOOR_AGE_MS, transferArtifactIfAllowed, validateAndCreateArtifact,
  type SemanticArtifact, type WitnessReceipt,
} from '../packages/core/src/index';
import { createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import { createLoopbackBus } from '../packages/daemon/src/adapters/transport';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';
import { isLocalCaller } from '../packages/daemon/src/mcp/server';
import { createBudgetGate } from '../packages/daemon/src/sandbox/budgetGate';
import { composeArtifacts, toStateRecord } from '../src/state/artifactSync';
import { composeNotes } from '../src/state/overlays';
import { isSemanticArtifact } from '../src/net/validator';

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 28, 12);
const peer = (c: string) => c.repeat(64);
const [A, B, C] = [peer('a'), peer('b'), peer('c')];

const make = (patch: Partial<Parameters<typeof validateAndCreateArtifact>[0]> = {}): SemanticArtifact => {
  const res = validateAndCreateArtifact({
    artifactId: 'x1', name: '匣子', parentKind: 'chunk_ground', parentId: '0_0', pos: { x: 0, y: 0, z: 0 }, creatorPeerId: A,
    stateText: '合上', accessRule: 'public', portable: true, now: NOW, ...patch,
  }, []);
  if (!res.ok) throw new Error(res.error);
  return res.artifact;
};

describe('体检 1：core 不依赖浏览器', () => {
  test('core 与 daemon 源码不引用浏览器全局', () => {
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true })
      .flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
    const offenders = [...walk('packages/core/src'), ...walk('packages/daemon/src')].filter((file) => {
      const code = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      return /\b(window|document|localStorage|indexedDB|navigator)\s*[.[]|new\s+RTCPeerConnection/.test(code);
    });
    expect(offenders).toEqual([]);
  });
});

describe('体检 4：预算闸门', () => {
  test('写错类型的上限直接拒绝，不当作无限', () => {
    expect(() => createBudgetGate({ maxDailyClaimsIssued: 'lots' as unknown as number })).toThrow('invalid_budget');
  });

  test('重启 Daemon 不清零当日额度，超限返回结构化错误且不广播', async () => {
    const storage = createMemoryStorage();
    const secretKeyHex = generateSecretKeyHex();
    const bus = createLoopbackBus();
    const other = publicKeyFromSecret(generateSecretKeyHex());
    const sent: unknown[] = [];
    const start = async () => {
      const transport = bus.connect(publicKeyFromSecret(secretKeyHex));
      return createDaemonCitizen({
        secretKeyHex, storage, budget: { maxDailyClaimsIssued: 1 }, now: () => NOW,
        transport: { ...transport, send: (to, env) => { sent.push(env); transport.send(to, env); } },
      });
    };
    const issue = (c: Awaited<ReturnType<typeof start>>) => c.callTool('issue_claim', {
      beneficiaryPeerId: other, serviceKind: 'proxy_inference', priorityWeight: 1, description: 'x', transferable: false, burnOnRedeem: true,
    });
    expect((await issue(await start())).ok).toBe(true);
    expect(await issue(await start())).toEqual({ ok: false, error: 'budget_exceeded:maxDailyClaimsIssued' });
    expect(sent).toHaveLength(1);
  });

  test('本机 MCP 拒绝网页跨站请求', () => {
    expect(isLocalCaller(undefined, 'application/json')).toBe(true);
    expect(isLocalCaller('http://localhost:5173', 'application/json; charset=utf-8')).toBe(true);
    expect(isLocalCaller('https://evil.example', 'application/json')).toBe(false);
    expect(isLocalCaller(undefined, 'text/plain')).toBe(false);
  });
});

describe('体检 5：语义物件', () => {
  test('别人不能从持有人身上拿走物件', () => {
    const carried = make({ parentKind: 'actor_inventory', parentId: A });
    expect(transferArtifactIfAllowed(carried, 'actor_inventory', B, undefined, 0, [], NOW, B)).toEqual({ ok: false, error: 'access_denied:public' });
    expect(transferArtifactIfAllowed(carried, 'actor_inventory', B, undefined, 0, [], NOW, A).ok).toBe(true);
    const locked = make({ accessRule: 'holder_only' });
    expect(transferArtifactIfAllowed(locked, 'actor_inventory', B, undefined, 0, [], NOW, B).ok).toBe(false);
  });

  test('他人改写落成独立状态记录，原件保持创建者签名且可重新合成', () => {
    const original = make();
    const res = mutateArtifactIfAllowed(original, { actorPeerId: B, actionVerb: '打开', newStateText: '敞着', distanceM: 0, now: NOW + 10_000 });
    if (!res.ok) throw new Error(res.error);
    const [seen] = composeArtifacts([{ ...original, id: 'x1' }], [toStateRecord(res.artifact, B)]);
    expect(seen).toMatchObject({ stateText: '敞着', creatorPeerId: A, name: '匣子' });
    expect(seen!.historyTail).toHaveLength(1);
  });

  test('读取端拒绝没有权限的状态记录：holder_only 与无券的 claim_gated', () => {
    for (const accessRule of ['holder_only', 'claim_gated'] as const) {
      const original = make({ accessRule, gateIssuerPeerId: A });
      const forged = toStateRecord({ ...original, stateText: '撬开', lastMutatedAt: NOW + 1 }, B);
      expect(composeArtifacts([{ ...original, id: 'x1' }], [forged])[0]!.stateText).toBe('合上');
    }
  });

  test('claim_gated 状态记录带着完整有效的函才生效', () => {
    const gate = createSigner(generateSecretKeyHex());
    const original = make({ accessRule: 'claim_gated', creatorPeerId: gate.peerId, gateIssuerPeerId: gate.peerId });
    const claim = issueCoreClaim(gate, {
      claimId: 'k', issuerName: 'g', beneficiaryPeerId: B, serviceKind: 'key', priorityWeight: 1, description: '', transferable: false, burnOnRedeem: false, issuedAt: NOW,
    });
    const next = { ...original, stateText: '开了', lastMutatedAt: NOW + 1 };
    const record = { ...toStateRecord(next, B), attachedClaim: { ...claim, terms: { ...claim.terms, kind: 'custom_pact' as const, amount: 1 } } };
    // 条款被补过字段，签名不再成立
    expect(composeArtifacts([{ ...original, id: 'x1' }], [record])[0]!.stateText).toBe('合上');
    expect(composeArtifacts([{ ...original, id: 'x1' }], [{ ...record, attachedClaim: claim as never }])[0]!.stateText).toBe('开了');
  });

  test('绕过创建校验塞进来的物件，读取时仍受挂载上限约束', () => {
    const many = Array.from({ length: 140 }, (_, i) => ({ ...make(), artifactId: `g${i}`, createdAt: i }));
    expect(enforceArtifactCaps(many)).toHaveLength(128);
    const onProp = many.map((a) => ({ ...a, parentKind: 'prop' as const, parentId: 'p' }));
    expect(enforceArtifactCaps(onProp)).toHaveLength(6);
  });

  test('超长历史条目不被接收', () => {
    const bad = { ...make(), historyTail: [{ ts: 1, actorPeerId: B, verb: 'v', statePreview: 'x'.repeat(10_000) }] };
    expect(isSemanticArtifact(bad)).toBe(false);
  });
});

describe('体检 6：代谢防自刷与抗女巫', () => {
  const stranger = { weightOf: () => 0 };

  test('自铭记上限 48h', () => {
    expect(NOW - computeSelfRestoreTimestamp(NOW - 100 * HOUR, NOW, true)).toBe(SELF_RESTORE_FLOOR_AGE_MS);
  });

  test('改过代码的作者写“刚刚铭记”，读取时仍停在 48h', () => {
    const now = Date.now();
    const note = { id: 'n', title: 't', body: '', authorPeerId: A, authorName: 'a', authorKind: 'human' as const, createdAt: now - 100 * HOUR, tags: [] };
    const record = { id: 'n:a', targetId: 'n', targetKind: 'note' as const, witnessPeerId: A, createdAt: now };
    const at = composeNotes([note], [record])[0]!.lastWitnessedAt!;
    expect(Date.now() - at).toBeGreaterThanOrEqual(SELF_RESTORE_FLOOR_AGE_MS); // 读表要在合成之后，否则差一毫秒
  });

  test('5 个未知小号互刷仍为 faint', () => {
    const receipts: WitnessReceipt[] = ['1', '2', '3', '4', '5'].map((c) => ({ witnessPeerId: peer(c), kind: 'ritual', ts: NOW }));
    const snap = computeMetabolicSnapshot(receipts, stranger, NOW, NOW - 3 * HOUR, A);
    expect(snap).toMatchObject({ tier: 'faint', localVitality: 0.3 });
  });

  test('同一见证者反复刷只计一次', () => {
    const receipts: WitnessReceipt[] = Array.from({ length: 10 }, (_, i) => ({ witnessPeerId: C, kind: 'ritual' as const, ts: NOW - i }));
    expect(computeMetabolicSnapshot(receipts, { weightOf: () => 1 }, NOW, 0, A).localVitality).toBe(3);
  });

  test('Daemon 重启不重置新人宽限期', async () => {
    let t = NOW;
    const storage = createMemoryStorage();
    const secretKeyHex = generateSecretKeyHex();
    const start = () => createDaemonCitizen({ secretKeyHex, storage, now: () => t, transport: createLoopbackBus().connect(publicKeyFromSecret(secretKeyHex)) });
    const graceOf = async () => ((await start()).readResource('town://self') as { metabolism: { inGracePeriod: boolean } }).metabolism.inGracePeriod;
    expect(await graceOf()).toBe(true);
    await vi.waitFor(async () => expect(await storage.get('state:firstSeen')).toBeTruthy());
    t += 3 * HOUR;
    expect(await graceOf()).toBe(false);
  });
});
