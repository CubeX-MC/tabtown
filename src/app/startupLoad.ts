/**
 * P3-10：启动阶段的本地读取容错。
 *
 * 只有身份创建/接管与标签页租约属于关键步骤（由 App 的 critical 回调负责，失败照常中止启动）；
 * 其余本地设置/存档读取互不拖累：任意一项失败或同步抛出时退回安全默认值，
 * 汇总 failures 并标记 degraded，由启动流程在 HUD 挂载后提示一次。
 * 本模块不依赖 React，也不直接触碰浏览器存储；所有读取通过注入的 loader 完成。
 */
import { DEFAULT_RELAYS, type RelayConfig } from '../../packages/core/src/net/relays';
import { closeStartupWrites } from '../crypto/writeGate';
import type { SovereignIdentity } from '../crypto/sovereign';
import type { ReputationState } from '../net/reputation';
import type { PersistedPlayerStateV1 } from '../state/playerPersistence';
import type { PeerId } from '../types/protocol';
import type { StoredDelegation } from './delegation';
import type { StoredDevices } from './ownDevices';
import type { StoredMutes } from './social';

export const STARTUP_LOADER_KEYS = [
  'relays',
  'mutes',
  'reputation',
  'isSeeding',
  'delegation',
  'devices',
  'materials',
  'claims',
  'sovereign',
  'sovereignKeyPeerId',
  'playerState',
] as const;

export type StartupLoaderKey = (typeof STARTUP_LOADER_KEYS)[number];

/** 启动时预载的全部本地数据；字段与 createTownClient(initialIdentity, relays, stored) 对齐。 */
export interface StartupData {
  relays: RelayConfig;
  mutes: StoredMutes;
  reputation: Partial<ReputationState>;
  isSeeding: boolean;
  delegation: StoredDelegation;
  devices: StoredDevices;
  /** createMaterials 接受 undefined 并回退到初始建材 */
  materials: unknown;
  /** createExchange 接受 undefined 并回退到空账簿 */
  claims: unknown;
  sovereign: SovereignIdentity | null;
  sovereignKeyPeerId: PeerId | null;
  playerState: PersistedPlayerStateV1 | null;
}

/** 每个字段都必须独立读取；失败时各自回落，不影响其他字段。 */
export interface StartupLoaders {
  relays: () => Promise<RelayConfig>;
  mutes: () => Promise<StoredMutes>;
  reputation: () => Promise<Partial<ReputationState>>;
  isSeeding: () => Promise<unknown>;
  delegation: () => Promise<StoredDelegation>;
  devices: () => Promise<StoredDevices>;
  materials: () => Promise<unknown>;
  claims: () => Promise<unknown>;
  sovereign: () => Promise<SovereignIdentity | null>;
  sovereignKeyPeerId: () => Promise<PeerId | null>;
  playerState: () => Promise<PersistedPlayerStateV1 | null>;
}

/** 各可降级读取失败时的安全默认值（与各模块空存储时的结果一致）。 */
export const createStartupDefaults = (): StartupData => ({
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

/** 供比对的规范默认值；加载失败时始终返回新建的安全对象。 */
export const STARTUP_DEFAULTS: Readonly<StartupData> = createStartupDefaults();

export interface StartupFailure {
  key: StartupLoaderKey;
  error: unknown;
}

export interface StartupLoadResult {
  data: StartupData;
  failures: StartupFailure[];
  degraded: boolean;
}

export type StartupFailureSummary = Pick<StartupLoadResult, 'degraded' | 'failures'>;

export interface StartupWithCritical<TCritical> extends StartupLoadResult {
  critical: TCritical;
}

type LoaderOutcome =
  | { key: StartupLoaderKey; ok: true; value: unknown }
  | { key: StartupLoaderKey; ok: false; error: unknown };

const runLoader = async (key: StartupLoaderKey, loaders: StartupLoaders): Promise<LoaderOutcome> => {
  try {
    // 用 await 包住调用：同步 throw 与异步 reject 都会落入同一分支。
    const value: unknown = await (loaders[key] as () => Promise<unknown>)();
    return { key, ok: true, value };
  } catch (error) {
    return { key, ok: false, error };
  }
};

/**
 * 并行读取全部可降级的本地数据，逐个隔离失败。
 * 失败项的 data 字段为 STARTUP_DEFAULTS 对应的安全默认值；成功的值原样保留。
 */
export const loadStartupData = async (loaders: StartupLoaders): Promise<StartupLoadResult> => {
  const outcomes = await Promise.all(STARTUP_LOADER_KEYS.map((key) => runLoader(key, loaders)));
  const data = createStartupDefaults();
  const failures: StartupFailure[] = [];

  for (const outcome of outcomes) {
    if (!outcome.ok) {
      failures.push({ key: outcome.key, error: outcome.error });
      continue;
    }
    const value = outcome.value;
    switch (outcome.key) {
      case 'relays':
        // 成功读取的自定义配置原样保留；只有意外为空时才退回默认中继。
        data.relays = (value as RelayConfig | null | undefined) ?? DEFAULT_RELAYS;
        break;
      case 'mutes':
        data.mutes = (value as StoredMutes | null | undefined) ?? { ids: [], names: {} };
        break;
      case 'reputation':
        data.reputation = (value as Partial<ReputationState> | null | undefined) ?? {};
        break;
      case 'isSeeding':
        // 只有明确存了 true 才算自愿做种；undefined/false/异常值都按未开启处理。
        data.isSeeding = value === true;
        break;
      case 'delegation':
        data.delegation = (value as StoredDelegation | null | undefined) ?? {
          mode: 'mutual', isPublishing: false, follows: [], credits: [],
        };
        break;
      case 'devices':
        data.devices = (value as StoredDevices | null | undefined) ?? { isEnabled: false, preferences: {} };
        break;
      case 'materials':
        // undefined 是“本机还没有记录”的正常值，createMaterials 会回退到初始建材。
        data.materials = value;
        break;
      case 'claims':
        // undefined 是“本机还没有记录”的正常值，createExchange 会回退到空账簿。
        data.claims = value;
        break;
      case 'sovereign':
        data.sovereign = (value as SovereignIdentity | null | undefined) ?? null;
        break;
      case 'sovereignKeyPeerId':
        data.sovereignKeyPeerId = (value as PeerId | null | undefined) ?? null;
        break;
      case 'playerState':
        data.playerState = (value as PersistedPlayerStateV1 | null | undefined) ?? null;
        break;
    }
  }

  if (failures.length > 0) {
    // P3-10 闭环：失败项已在本次会话降级为默认值，禁止其写回路径覆盖原存储里可能仍然有效的旧档。
    closeStartupWrites(failures.map((failure) => failure.key));
  }
  return { data, failures, degraded: failures.length > 0 };
};

/**
 * 先执行关键启动步骤（身份创建/接管、标签页租约等），失败直接拒绝、不进入容错读取；
 * 成功后再用其结果构造 loader 并容错加载本地数据。
 */
export const runStartupLoad = async <TCritical>(
  critical: () => Promise<TCritical>,
  loadersFor: (critical: TCritical) => StartupLoaders,
): Promise<StartupWithCritical<TCritical>> => {
  const criticalValue = await critical();
  const optional = await loadStartupData(loadersFor(criticalValue));
  return { critical: criticalValue, ...optional };
};

/**
 * 降级提示只发一次（无论失败了几项）；message 由调用方用 t() 传入，
 * 让本模块保持无 React / 无 i18n 依赖。
 */
export const notifyStartupDegraded = (
  result: StartupFailureSummary,
  notify: (message: string) => void,
  message: string,
): boolean => {
  if (!result.degraded) return false;
  notify(message);
  return true;
};
