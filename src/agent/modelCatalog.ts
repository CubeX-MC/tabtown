import type { HardwareReport, HardwareTier } from './hardware';
import { t } from '../i18n';

/** 体积取自 Hugging Face 仓库文件清单（2026-12 查询）；显存占用取自 WebLLM 预置配置。 */
export interface ModelOption {
  id: string;
  label: string;
  tier: Exclude<HardwareTier, 0>;
  backend: 'webllm' | 'transformers';
  repo: string;
  downloadMB: number;
  vramMB: number;
  /** 不支持半精度着色器时改用的 f32 版本的显存占用 */
  vramF32MB?: number;
  quant: string;
}

const mlc = (
  name: string, label: string, tier: ModelOption['tier'], downloadMB: number, vramMB: number, vramF32MB: number,
): ModelOption => ({
  id: `${name}-q4f16_1-MLC`, label, tier, backend: 'webllm', repo: `mlc-ai/${name}-q4f16_1-MLC`, downloadMB, vramMB, vramF32MB, quant: '4-bit (q4f16)',
});

/** 只收录当前同体积里最强的一款，每档首项即推荐项；不再保留 2024 年的旧模型 */
export const MODELS: readonly ModelOption[] = [
  mlc('MiniCPM5-2B', 'MiniCPM5 2B', 1, 1_426, 1_586, 1_941),
  mlc('Qwen3.5-0.8B', t('Qwen3.5 0.8B（下载最小）'), 1, 447, 1_629, 1_894),
  {
    id: 'onnx-community/Qwen3.5-0.8B-Text-ONNX', label: t('Qwen3.5 0.8B（兼容版，用 CPU 运行，较慢）'), tier: 1, backend: 'transformers',
    repo: 'onnx-community/Qwen3.5-0.8B-Text-ONNX', downloadMB: 571, vramMB: 0, quant: '4-bit (ONNX q4)',
  },
  mlc('Qwen3.5-4B', 'Qwen3.5 4B', 2, 2_390, 3_868, 4_680),
  mlc('Qwen3.5-9B', 'Qwen3.5 9B', 3, 5_061, 6_433, 7_545),
];

export const formatSize = (mb: number): string => (mb >= 1_000 ? `${(mb / 1_000).toFixed(1)} GB` : `${mb} MB`);
export const vramOf = (model: ModelOption, hasF16: boolean): number => (hasF16 ? model.vramMB : (model.vramF32MB ?? model.vramMB));

export const canRun = (model: ModelOption, report: HardwareReport): boolean => model.backend === 'transformers' || report.hasWebGpu;

/** 推荐档位的首选模型；Tier 0 不推荐任何下载 */
export const recommendModel = (tier: HardwareTier, report: HardwareReport): ModelOption | null =>
  MODELS.find((m) => m.tier === tier && canRun(m, report)) ?? null;
