import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_RELAYS } from '../packages/core/src/net/relays';
import {
  STARTUP_DEFAULTS,
  STARTUP_LOADER_KEYS,
  createStartupDefaults,
  loadStartupData,
  notifyStartupDegraded,
  runStartupLoad,
  type StartupData,
  type StartupLoaders,
} from '../src/app/startupLoad';
import { loadDelegation } from '../src/app/delegation';
import { createExchange, loadExchange, type ExchangeDeps } from '../src/app/exchange';
import { createMaterials, loadMaterials, parseMaterials, START_BLOCKS } from '../src/app/materials';
import { loadMutes } from '../src/app/social';
import { loadRelayConfig } from '../src/net/relays';
import { loadReputation } from '../src/app/mutualAid';
import { loadOwnDevices } from '../src/app/ownDevices';
import { loadSovereignIdentity, readStoredSovereignPeerId, saveSovereignIdentity, type SovereignIdentity } from '../src/crypto/sovereign';
import { loadPlayerState, playerStateKey, savePlayerStateNow, type PersistedPlayerStateV1 } from '../src/state/playerPersistence';
import { kvGet, kvSet } from '../src/crypto/idb';
import { readRoomStorage, writeRoomStorage } from '../src/state/roomStorage';
import { saveRelayConfig } from '../src/net/relays';
import {
  STARTUP_WRITE_GATE_KEYS,
  closeStartupWrites,
  isStartupWriteClosed,
  resetStartupWriteGates,
} from '../src/crypto/writeGate';
import type { ReputationState } from '../src/net/reputation';
import type { PeerId } from '../src/types/protocol';
import { newSigner } from './helpers';

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

const PEER = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);
const NOW = 1_800_000_000_000;
const SOVEREIGN: SovereignIdentity = { peerId: OTHER, secretKeyHex: 'c'.repeat(64), createdAt: NOW };

beforeEach(() => { resetStartupWriteGates(); });
afterEach(() => {
  resetStartupWriteGates();
  vi.unstubAllGlobals();
});

/** 每个字段都有独特值，便于确认失败时只有目标字段回退、其他字段原样保留。 */
const makeValues = (): StartupData => ({
  relays: { ...DEFAULT_RELAYS, nostr: ['wss://relay.example'], turnEndpoint: 'https://turn.example/token' },
  mutes: { ids: [OTHER], names: { [OTHER]: 'Muted Neighbor' } },
  reputation: { vouches: [] } as unknown as Partial<ReputationState>,
  isSeeding: true,
  delegation: { mode: 'fifo', isPublishing: true, follows: [], credits: [] },
  devices: { isEnabled: true, preferences: { [`mute:${OTHER}`]: [1, NOW] } },
  materials: { blocks: 512, day: '2027-01-01', visited: ['0_0'] },
  claims: { holdings: [], issued: [], given: [] },
  sovereign: SOVEREIGN,
  sovereignKeyPeerId: OTHER,
  playerState: {
    schemaVersion: 1, room: 'town', actorId: PEER, savedAt: NOW,
  } as unknown as PersistedPlayerStateV1,
});

const makeLoaders = (values: StartupData): StartupLoaders => ({
  relays: async () => values.relays,
  mutes: async () => values.mutes,
  reputation: async () => values.reputation,
  isSeeding: async () => values.isSeeding,
  delegation: async () => values.delegation,
  devices: async () => values.devices,
  materials: async () => values.materials,
  claims: async () => values.claims,
  sovereign: async () => values.sovereign,
  sovereignKeyPeerId: async () => values.sovereignKeyPeerId,
  playerState: async () => values.playerState,
});

describe('P3-10 启动本地读取容错: defaults and failure isolation', () => {
  it('exposes fresh safe defaults matching every store module default', async () => {
    const roomId = `p6-4-defaults-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    expect(STARTUP_DEFAULTS).toEqual({
      relays: DEFAULT_RELAYS,
      mutes: { ids: [], names: {} },
      reputation: {},
      isSeeding: false,
      delegation: { mode: 'mutual', isPublishing: false, follows: [], credits: [] },
      devices: { isEnabled: false, preferences: {} },
      materials: undefined,
      claims: undefined,
      sovereign: null,
      sovereignKeyPeerId: null,
      playerState: null,
    });
    // 与各模块在空存储下的返回值一致：以后模块默认值变了，这里会提醒同步。
    expect(await loadRelayConfig()).toEqual(STARTUP_DEFAULTS.relays);
    expect(await loadMutes()).toEqual(STARTUP_DEFAULTS.mutes);
    expect(await loadReputation(roomId)).toEqual(STARTUP_DEFAULTS.reputation);
    expect(await loadDelegation()).toEqual(STARTUP_DEFAULTS.delegation);
    expect(await loadOwnDevices()).toEqual(STARTUP_DEFAULTS.devices);
    expect(await loadMaterials(roomId)).toBe(STARTUP_DEFAULTS.materials);
    expect(await loadExchange(roomId)).toBe(STARTUP_DEFAULTS.claims);
    expect(await loadSovereignIdentity()).toBe(STARTUP_DEFAULTS.sovereign);
    expect(await readStoredSovereignPeerId()).toBe(STARTUP_DEFAULTS.sovereignKeyPeerId);
    expect(await loadPlayerState(roomId, PEER)).toBe(STARTUP_DEFAULTS.playerState);
    // 每次回退都应是新建对象，避免运行期改动污染 STARTUP_DEFAULTS。
    const a = createStartupDefaults();
    const b = createStartupDefaults();
    expect(a).not.toBe(b);
    expect(a.mutes).not.toBe(b.mutes);
    expect(a.delegation).not.toBe(b.delegation);
    expect(a.devices).not.toBe(b.devices);
    expect(a.relays).toBe(DEFAULT_RELAYS);
  });

  it('uses undefined materials/claims defaults accepted by createMaterials and createExchange', () => {
    expect(parseMaterials(STARTUP_DEFAULTS.materials, NOW)).toEqual({
      blocks: START_BLOCKS, day: new Date(NOW).toLocaleDateString('sv'), visited: [],
    });
    const materials = createMaterials(STARTUP_DEFAULTS.materials, () => NOW, 'p6-4-consumer');
    expect(materials.blocks()).toBe(START_BLOCKS);
    const signer = newSigner();
    const deps: ExchangeDeps = {
      signer,
      transport: () => ({ links: () => [], send: () => {}, broadcast: () => {} }) as never,
      materials,
      displayName: () => 'Tester',
      isHidden: () => false,
      serve: () => false,
      expect: () => {},
      publishDispute: async () => {},
      roomId: 'p6-4-consumer',
    };
    const exchange = createExchange(STARTUP_DEFAULTS.claims, deps);
    expect(typeof exchange.issue).toBe('function');
    expect(typeof exchange.redeem).toBe('function');
  });

  it.each([...STARTUP_LOADER_KEYS])('isolates a failing %s loader and keeps every other loader value', async (key) => {
    const values = makeValues();
    const failure = new Error(`${key} read failed`);
    const loaders = {
      ...makeLoaders(values),
      [key]: () => Promise.reject(failure),
    } as StartupLoaders;
    const result = await loadStartupData(loaders);

    expect(result.degraded).toBe(true);
    expect(result.failures).toEqual([{ key, error: failure }]);
    expect(result.data[key]).toEqual(STARTUP_DEFAULTS[key]);
    for (const other of STARTUP_LOADER_KEYS) {
      if (other === key) continue;
      expect(result.data[other]).toBe(values[other]);
    }
  });

  it('collapses multiple failures into one summary and a single toast call', async () => {
    const values = makeValues();
    const errors = {
      relays: new Error('relays failed'),
      mutes: new Error('mutes failed'),
      devices: new Error('devices failed'),
      playerState: new Error('player state failed'),
    };
    const loaders: StartupLoaders = {
      ...makeLoaders(values),
      relays: () => Promise.reject(errors.relays),
      mutes: () => Promise.reject(errors.mutes),
      devices: () => Promise.reject(errors.devices),
      playerState: () => Promise.reject(errors.playerState),
    };
    const result = await loadStartupData(loaders);

    expect(result.degraded).toBe(true);
    expect(result.failures).toEqual([
      { key: 'relays', error: errors.relays },
      { key: 'mutes', error: errors.mutes },
      { key: 'devices', error: errors.devices },
      { key: 'playerState', error: errors.playerState },
    ]);
    expect(result.data.relays).toBe(DEFAULT_RELAYS);
    expect(result.data.mutes).toEqual({ ids: [], names: {} });
    expect(result.data.devices).toEqual({ isEnabled: false, preferences: {} });
    expect(result.data.playerState).toBeNull();
    // 没有失败的其他读取原样保留。
    expect(result.data.reputation).toBe(values.reputation);
    expect(result.data.isSeeding).toBe(true);
    expect(result.data.delegation).toBe(values.delegation);
    expect(result.data.materials).toBe(values.materials);
    expect(result.data.claims).toBe(values.claims);
    expect(result.data.sovereign).toBe(SOVEREIGN);
    expect(result.data.sovereignKeyPeerId).toBe(OTHER);

    const notify = vi.fn();
    expect(notifyStartupDegraded(result, notify, 'degraded summary')).toBe(true);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith('degraded summary');
    expect(result.failures).toHaveLength(4);
  });

  it('stays silent when all loaders succeed', async () => {
    const values = makeValues();
    const result = await loadStartupData(makeLoaders(values));
    expect(result.degraded).toBe(false);
    expect(result.failures).toEqual([]);
    expect(result.data).toEqual(values);
    const notify = vi.fn();
    expect(notifyStartupDegraded(result, notify, 'should not appear')).toBe(false);
    expect(notify).not.toHaveBeenCalled();
  });

  it('catches a loader that throws synchronously instead of rejecting startup', async () => {
    const values = makeValues();
    const syncError = new Error('sync storage failure');
    const loaders: StartupLoaders = {
      ...makeLoaders(values),
      delegation: () => { throw syncError; },
    };
    const result = await loadStartupData(loaders);
    expect(result.degraded).toBe(true);
    expect(result.failures).toEqual([{ key: 'delegation', error: syncError }]);
    expect(result.data.delegation).toEqual({
      mode: 'mutual', isPublishing: false, follows: [], credits: [],
    });
    expect(result.data.delegation).not.toBe(values.delegation);
    // 同步抛出的 loader 也不会拖累其他字段或后续读取。
    expect(result.data.materials).toBe(values.materials);
    expect(result.data.playerState).toBe(values.playerState);
  });

  it('normalizes resolved undefined so required stores never receive undefined', async () => {
    const undefinedLoader = async () => undefined;
    const loaders = {
      relays: undefinedLoader,
      mutes: undefinedLoader,
      reputation: undefinedLoader,
      isSeeding: undefinedLoader,
      delegation: undefinedLoader,
      devices: undefinedLoader,
      materials: undefinedLoader,
      claims: undefinedLoader,
      sovereign: undefinedLoader,
      sovereignKeyPeerId: undefinedLoader,
      playerState: undefinedLoader,
    } as unknown as StartupLoaders;
    const result = await loadStartupData(loaders);
    expect(result.degraded).toBe(false);
    expect(result.data.relays).toEqual(DEFAULT_RELAYS);
    expect(result.data.mutes).toEqual({ ids: [], names: {} });
    expect(result.data.reputation).toEqual({});
    expect(result.data.isSeeding).toBe(false);
    expect(result.data.delegation).toEqual({
      mode: 'mutual', isPublishing: false, follows: [], credits: [],
    });
    expect(result.data.devices).toEqual({ isEnabled: false, preferences: {} });
    expect(result.data.sovereign).toBeNull();
    expect(result.data.sovereignKeyPeerId).toBeNull();
    expect(result.data.playerState).toBeNull();
    // 这两项“未保存过”本来就用 undefined 表示，交给 createMaterials/createExchange 兜底。
    expect(result.data.materials).toBeUndefined();
    expect(result.data.claims).toBeUndefined();
  });

  it('opens an in-memory write-disabled gate for every failed store so fallback defaults never overwrite real data', async () => {
    const roomId = `p6-4-gate-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const relaySentinel = { ...DEFAULT_RELAYS, nostr: ['wss://sentinel.example'] };
    const materialSentinel = { blocks: 777, day: '2026-01-01', visited: ['0_0'] };
    const actorKey = playerStateKey(roomId, PEER);
    const snapshotSentinel = {
      schemaVersion: 1, room: roomId, actorId: PEER, savedAt: 111,
    } as unknown as PersistedPlayerStateV1;
    await kvSet('relay-config', relaySentinel);
    await writeRoomStorage('materials', roomId, materialSentinel);
    await kvSet(actorKey, snapshotSentinel);
    const local = new Map<string, string>([[actorKey, JSON.stringify(snapshotSentinel)]]);
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => local.get(key) ?? null,
      setItem: (key: string, value: string) => { local.set(key, value); },
      removeItem: (key: string) => { local.delete(key); },
    });

    const values = makeValues();
    const result = await loadStartupData({
      ...makeLoaders(values),
      relays: () => Promise.reject(new Error('relay read failed')),
      materials: () => Promise.reject(new Error('materials read failed')),
      playerState: () => Promise.reject(new Error('player snapshot read failed')),
    });
    expect(result.failures.map((failure) => failure.key)).toEqual(['relays', 'materials', 'playerState']);
    expect([...STARTUP_WRITE_GATE_KEYS]).toEqual([...STARTUP_LOADER_KEYS]);
    for (const key of ['relays', 'materials', 'playerState'] as const) expect(isStartupWriteClosed(key), key).toBe(true);
    for (const key of ['mutes', 'reputation', 'isSeeding', 'delegation', 'devices', 'claims', 'sovereign', 'sovereignKeyPeerId'] as const) {
      expect(isStartupWriteClosed(key), key).toBe(false);
    }

    // 失败项：写回被拦截，原存储中的哨兵值保持不变。
    const nextRelays = { ...DEFAULT_RELAYS, nostr: ['wss://new.example'] };
    await saveRelayConfig(nextRelays);
    expect(await kvGet('relay-config')).toEqual(relaySentinel);
    const materials = createMaterials(undefined, () => NOW, roomId);
    expect(materials.blocks()).toBe(START_BLOCKS);
    expect(materials.settle(-10)).toBe(true); // in-memory refund still works this session
    expect(materials.blocks()).toBe(START_BLOCKS + 10);
    expect(await readRoomStorage('materials', roomId)).toEqual(materialSentinel);
    await savePlayerStateNow({ ...snapshotSentinel, savedAt: 999 } as PersistedPlayerStateV1);
    expect(await kvGet(actorKey)).toEqual(snapshotSentinel);
    expect(local.get(actorKey)).toBe(JSON.stringify(snapshotSentinel));

    // 未失败项仍可正常持久化。
    await saveSovereignIdentity(SOVEREIGN);
    expect(await kvGet('sovereign-citizen-key')).toEqual(SOVEREIGN);

    // 共享同一密钥行的 peerId 读取失败也会保护 sovereign 写回路径。
    resetStartupWriteGates();
    closeStartupWrites(['sovereignKeyPeerId']);
    await saveSovereignIdentity(null);
    expect(await kvGet('sovereign-citizen-key')).toEqual(SOVEREIGN);

    // 门控只存在于内存：重置（等价于刷新页面开新会话）后写入恢复。
    resetStartupWriteGates();
    await saveRelayConfig(nextRelays);
    expect((await kvGet<typeof relaySentinel>('relay-config'))?.nostr).toEqual(['wss://new.example']);

    // 每个失败域都在其唯一写回入口接上了门控（漏一处就会覆盖真实旧档）。
    for (const [file, needle] of [
      ['src/net/relays.ts', "isStartupWriteClosed('relays')"],
      ['src/app/social.ts', "isStartupWriteClosed('mutes')"],
      ['src/app/mutualAid.ts', "isStartupWriteClosed('reputation')"],
      ['src/app/townClient.ts', "isStartupWriteClosed('isSeeding')"],
      ['src/app/delegation.ts', "isStartupWriteClosed('delegation')"],
      ['src/app/ownDevices.ts', "isStartupWriteClosed('devices')"],
      ['src/app/materials.ts', "isStartupWriteClosed('materials')"],
      ['src/app/exchange.ts', "isStartupWriteClosed('claims')"],
      ['src/crypto/sovereign.ts', 'isSovereignWriteClosed()'],
      ['src/state/playerPersistence.ts', "isStartupWriteClosed('playerState')"],
    ] as const) {
      expect(read(file), file).toContain(needle);
    }
  });
});

describe('P3-10 启动本地读取容错: critical steps stay fatal', () => {
  it('propagates identity failure and never runs optional loaders', async () => {
    const identityError = new Error('identity creation failed');
    const critical = vi.fn(async (): Promise<{ peerId: PeerId }> => { throw identityError; });
    const loadersFor = vi.fn((_critical: { peerId: PeerId }) => makeLoaders(makeValues()));
    await expect(runStartupLoad(critical, loadersFor)).rejects.toBe(identityError);
    expect(critical).toHaveBeenCalledTimes(1);
    expect(loadersFor).not.toHaveBeenCalled();
  });

  it('passes the resolved critical context to optional loaders and still degrades independently', async () => {
    const criticalValue = { identity: { peerId: PEER }, roomId: 'room-1' };
    const values = makeValues();
    const mutesError = new Error('mutes failed');
    const loadersFor = vi.fn((_critical: typeof criticalValue) => ({
      ...makeLoaders(values),
      mutes: () => Promise.reject(mutesError),
    }));
    const result = await runStartupLoad(async () => criticalValue, loadersFor);
    expect(loadersFor).toHaveBeenCalledWith(criticalValue);
    expect(result.critical).toBe(criticalValue);
    expect(result.degraded).toBe(true);
    expect(result.failures).toEqual([{ key: 'mutes', error: mutesError }]);
    expect(result.data.mutes).toEqual({ ids: [], names: {} });
    expect(result.data.relays).toBe(values.relays);
    expect(result.data.delegation).toBe(values.delegation);
  });
});

describe('P3-10 App boot wiring', () => {
  const app = read('src/App.tsx');
  const town = read('src/app/townClient.ts');

  it('uses the tolerant startup helper instead of one all-or-nothing Promise.all for local reads', () => {
    expect(app).toMatch(/import\s*\{[^}]*runStartupLoad[^}]*\}\s*from\s*'\.\/app\/startupLoad'/);
    expect(app).toMatch(/runStartupLoad\s*\(/);
    expect(app).not.toContain('Promise.all([');
    // 11 个本地读取仍全部接入（exchange 的读写入口叫 loadExchange，对应 claims 字段）。
    for (const loader of [
      'loadRelayConfig', 'loadMutes', 'loadReputation', 'kvGet<boolean>(SEEDING_KEY)', 'loadDelegation',
      'loadOwnDevices', 'loadMaterials', 'loadExchange', 'loadSovereignIdentity',
      'readStoredSovereignPeerId', 'loadPlayerState',
    ]) {
      expect(app).toContain(loader);
    }
    expect(app).toContain('loadPlayerState(roomId, identity.peerId)');
    expect(app).not.toContain('loadPlayerState(stored.roomId, peerId)');
    expect(town).toContain('loadPlayerState(stored.roomId, peerId)');
  });

  it('keeps identity, tab lease, cleanup and required render hooks intact', () => {
    expect(app).toContain('probeWebGL()');
    expect(app).toContain('<ErrorBoundary scope="canvas">');
    expect(app).toContain('<TownCanvas />');
    expect(app).toContain('<WebGLUnavailable');
    expect(app).toContain('if (!webglOk) return;');
    expect(app).toContain('cleanupLegacyV1Storage()');
    expect(app).toContain('loadOrCreateMasterIdentity()');
    expect(app).toContain('adoptDeviceCode(');
    expect(app).toContain('acquireTabLease(');
    expect(app).toContain('prepareLeaseReacquire');
    expect(app.indexOf('prepareLeaseReacquire')).toBeLessThan(app.indexOf('leaseRef.current?.takeOver()'));
    // 关键步骤在 runStartupLoad 的 critical 回调和 loader 构建之前：身份/租约失败时不会进入可选读取。
    const boot = app.slice(app.indexOf('runStartupLoad('));
    const firstLoader = boot.indexOf('relays: loadRelayConfig');
    expect(boot.indexOf('cleanupLegacyV1Storage()')).toBeGreaterThanOrEqual(0);
    expect(boot.indexOf('loadOrCreateMasterIdentity()')).toBeGreaterThanOrEqual(0);
    expect(boot.indexOf('acquireTabLease(')).toBeGreaterThanOrEqual(0);
    expect(boot.indexOf('cleanupLegacyV1Storage()')).toBeLessThan(firstLoader);
    expect(boot.indexOf('loadOrCreateMasterIdentity()')).toBeLessThan(firstLoader);
    expect(boot.indexOf('acquireTabLease(')).toBeLessThan(firstLoader);
    // App 不直接调用 loadPlayerState(stored.roomId, peerId)；该调用保留在 townClient 内。
    expect(town).toContain('loadPlayerState(stored.roomId, peerId)');
  });

  it('keeps custom ICE parsing tolerance and relay/turn resolution', () => {
    expect(app).toContain('parseCustomIceJson(loadCustomIceJson())');
    expect(app).toMatch(/try\s*\{\s*customIce = parseCustomIceJson\(loadCustomIceJson\(\)\);\s*\}\s*catch/);
    expect(app).toContain('resolveTurn(mergedRelays)');
    expect(app).toContain('createTownClient(identity, mergedRelays,');
  });

  it('shows one degraded notice after town/HUD are ready, with the required zh copy and no alert', () => {
    expect(app).toContain('notifyStartupDegraded(');
    expect(app).toContain("t('部分本地数据读取失败，已使用默认值；这些数据本次不会保存，刷新页面可以重试。')");
    expect(app).toContain('本次不会保存');
    expect(app).not.toContain('window.alert');
    // 提示由 town + startupNotice 的 effect 触发，确保 HUD 已挂载；同一份 notice 只提示一次。
    expect(app).toMatch(/useEffect\(\(\) => \{\s*if \(!town \|\| !startupNotice \|\| announcedStartupNotice\.current === startupNotice\) return;/);
    expect(app).toContain('}, [town, startupNotice]);');
    expect(app).toContain('announcedStartupNotice.current === startupNotice');
    expect(app.match(/notifyStartupDegraded\(/g)).toHaveLength(1);
    expect(app.match(/t\('部分本地数据读取失败，已使用默认值；这些数据本次不会保存，刷新页面可以重试。'\)/g)).toHaveLength(1);
    // 多失败只汇总成一份 notice（degraded + failures 数组），不是逐项弹 toast。
    expect(app).toContain('setStartupNotice(startup.degraded ? { degraded: true, failures: startup.failures } : null);');
    expect(app).toContain('durationMs: DEGRADED_STARTUP_TOAST_MS');
    expect(app).toContain('const DEGRADED_STARTUP_TOAST_MS = 6_000;');
  });
});
