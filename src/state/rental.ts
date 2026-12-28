/** 算力出租设置：只存本机，决定这台设备是否替世界原住民推理 */
import type { ComputeRentalConfig, RentalPricingMode, RentalScope } from '../../packages/core/src/protocol/v2_2';

const KEY = 'tabtown-rental';
const SCOPES: readonly RentalScope[] = ['local_chunk', 'global_market'];
const MODES: readonly RentalPricingMode[] = ['public_charity', 'witness_barter', 'claim_backed'];
export const MAX_TICKS_PER_HOUR = 120;

export const DEFAULT_RENTAL: ComputeRentalConfig = {
  enabled: false, scope: 'local_chunk', pricingMode: 'public_charity', maxTicksPerHour: 30, preferredNativeIds: [], minSponsorTrust: 0.5,
};

/** 本地存储可能被改过或来自旧版本，逐项校验 */
export const cleanRental = (raw: unknown): ComputeRentalConfig => {
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Partial<ComputeRentalConfig>;
  const ticks = Math.round(Number(r.maxTicksPerHour));
  return {
    ...DEFAULT_RENTAL,
    enabled: r.enabled === true,
    scope: SCOPES.find((s) => s === r.scope) ?? DEFAULT_RENTAL.scope,
    pricingMode: MODES.find((m) => m === r.pricingMode) ?? DEFAULT_RENTAL.pricingMode,
    maxTicksPerHour: ticks >= 1 ? Math.min(MAX_TICKS_PER_HOUR, ticks) : DEFAULT_RENTAL.maxTicksPerHour,
    preferredNativeIds: Array.isArray(r.preferredNativeIds) ? r.preferredNativeIds.filter((id) => typeof id === 'string' && id.startsWith('native:')).slice(0, 16) : [],
  };
};
export const loadRental = (): ComputeRentalConfig => {
  try {
    return cleanRental(JSON.parse(localStorage.getItem(KEY) ?? 'null'));
  } catch {
    return DEFAULT_RENTAL;
  }
};
export const saveRental = (config: ComputeRentalConfig): void => {
  try { localStorage.setItem(KEY, JSON.stringify(config)); } catch { /* 隐私模式下只在本次有效 */ }
};
