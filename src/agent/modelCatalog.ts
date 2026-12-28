import type { HardwareReport, HardwareTier } from './hardware';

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
  id: `${name}-q4f16_1-MLC`, label, tier, backend: 'webllm', repo: `mlc-ai/${name}-q4f16_1-MLC`, downloadMB, vramMB, vramF32MB, quant: '4-bit（q4f16）',
});

export const MODELS: readonly ModelOption[] = [
  mlc('Qwen2.5-1.5B-Instruct', 'Qwen2.5 1.5B', 1, 880, 1_630, 1_889),
  mlc('Qwen2.5-0.5B-Instruct', 'Qwen2.5 0.5B', 1, 290, 945, 1_060),
  {
    id: 'onnx-community/Qwen2.5-0.5B-Instruct', label: 'Qwen2.5 0.5B（兼容版，用 CPU 运行，较慢）', tier: 1, backend: 'transformers',
    repo: 'onnx-community/Qwen2.5-0.5B-Instruct', downloadMB: 512, vramMB: 0, quant: '8-bit（ONNX int8）',
  },
  mlc('Qwen3-4B', 'Qwen3 4B', 2, 2_279, 3_432, 4_328),
  mlc('Qwen2.5-3B-Instruct', 'Qwen2.5 3B', 2, 1_748, 2_505, 2_894),
  mlc('Qwen3-8B', 'Qwen3 8B', 3, 4_624, 5_696, 6_853),
  mlc('Qwen2.5-7B-Instruct', 'Qwen2.5 7B', 3, 4_296, 5_107, 5_900),
];

export const formatSize = (mb: number): string => (mb >= 1_000 ? `${(mb / 1_000).toFixed(1)} GB` : `${mb} MB`);
export const vramOf = (model: ModelOption, hasF16: boolean): number => (hasF16 ? model.vramMB : (model.vramF32MB ?? model.vramMB));

export const canRun = (model: ModelOption, report: HardwareReport): boolean => model.backend === 'transformers' || report.hasWebGpu;

/** 推荐档位的首选模型；Tier 0 不推荐任何下载 */
export const recommendModel = (tier: HardwareTier, report: HardwareReport): ModelOption | null =>
  MODELS.find((m) => m.tier === tier && canRun(m, report)) ?? null;
