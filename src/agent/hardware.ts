import { getGpu, type GpuAdapterLike } from './gpu';
import { t } from '../i18n';

/**
 * 启动硬件体检。浏览器不提供显存容量，只能由适配器上限与微型基准估计，
 * 因此结论仅作推荐，用户可以随时改选。
 */
export type HardwareTier = 0 | 1 | 2 | 3;

export interface HardwareReport {
  hasWebGpu: boolean;
  hasF16: boolean;
  gpuName: string;
  isApple: boolean;
  maxBufferMB: number;
  /** navigator.deviceMemory；部分浏览器不提供 */
  memoryGB: number | null;
  isMobile: boolean;
  gflops: number;
  probeMs: number;
}

export interface TierAdvice {
  /** 设备本身达到的档位 */
  capability: HardwareTier;
  /** 保守降一档后的推荐 */
  recommended: HardwareTier;
  reason: string;
}

const BENCH_BUDGET_MS = 300;
const INVOCATIONS = 64 * 1024;
const LOOPS = 512;
const FLOPS_PER_LOOP = 16; // 两次 vec4 乘加
const MIN_BUFFER_MB = 256;
const MAINSTREAM_GFLOPS = 1_800;
const HEAVY_GFLOPS = 9_000;
const HEAVY_BUFFER_MB = 2_000;

const SHADER = `
@group(0) @binding(0) var<storage, read_write> data: array<vec4f>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  var a = vec4f(f32(id.x) * 0.001, 0.2, 0.3, 0.4);
  var b = vec4f(0.5, 0.6, 0.7, 0.8);
  for (var i = 0u; i < ${LOOPS}u; i++) { a = fma(a, vec4f(0.999), b); b = fma(b, vec4f(0.998), a * 0.0001); }
  data[id.x] = a + b;
}`;

/** 估算 GPU 吞吐：先试一次小任务，再按耗时放大，整体不超过预算 */
const benchmarkGpu = async (adapter: GpuAdapterLike): Promise<number> => {
  const device = await adapter.requestDevice();
  const deadline = performance.now() + BENCH_BUDGET_MS;
  const storage = 0x80;
  const buffer = device.createBuffer({ size: INVOCATIONS * 16, usage: storage });
  try {
    const module = device.createShaderModule({ code: SHADER });
    const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module } });
    const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer } }] });
    const run = async (passes: number) => {
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      for (let i = 0; i < passes; i += 1) pass.dispatchWorkgroups(INVOCATIONS / 64);
      pass.end();
      const start = performance.now();
      device.queue.submit([encoder.finish()]);
      await device.queue.onSubmittedWorkDone();
      return performance.now() - start;
    };
    await run(1); // 预热
    let best = 0;
    for (let passes = 2; performance.now() < deadline && passes <= 512; passes *= 4) {
      const ms = await run(passes);
      best = Math.max(best, (passes * INVOCATIONS * LOOPS * FLOPS_PER_LOOP) / (ms * 1e6));
      if (ms * 4 > deadline - performance.now()) break;
    }
    return Math.round(best);
  } finally {
    buffer.destroy();
    device.destroy();
  }
};

const isMobileDevice = (): boolean => {
  const nav = navigator as Navigator & { userAgentData?: { mobile?: boolean } };
  return nav.userAgentData?.mobile ?? /Android|iPhone|iPad|Mobile/i.test(nav.userAgent ?? '');
};

export const probeHardware = async (): Promise<HardwareReport> => {
  const start = performance.now();
  const isMobile = isMobileDevice();
  const adapter = await getGpu()?.requestAdapter({ powerPreference: 'high-performance' }).catch(() => null);
  const info = adapter?.info;
  const gflops = adapter && !isMobile
    ? await benchmarkGpu(adapter).catch((err: unknown) => {
        console.warn('[hardware] 基准测试失败，按最低性能估计', err);
        return 0;
      })
    : 0;
  return {
    hasWebGpu: !!adapter,
    hasF16: adapter?.features.has('shader-f16') ?? false,
    gpuName: [info?.vendor, info?.architecture, info?.description].filter(Boolean).join(' ') || t('未知显卡'),
    isApple: /apple/i.test(info?.vendor ?? ''),
    maxBufferMB: Math.round((adapter?.limits.maxBufferSize ?? 0) / 1_048_576),
    memoryGB: (navigator as { deviceMemory?: number }).deviceMemory ?? null,
    isMobile,
    gflops,
    probeMs: Math.round(performance.now() - start),
  };
};

const capabilityOf = (r: HardwareReport): HardwareTier => {
  if (r.isMobile || !r.hasWebGpu || r.maxBufferMB < MIN_BUFFER_MB) return 0;
  if (r.memoryGB !== null && r.memoryGB < 4) return 0;
  const hasRoom = r.memoryGB === null || r.memoryGB >= 8;
  if (hasRoom && r.gflops >= HEAVY_GFLOPS && r.maxBufferMB >= HEAVY_BUFFER_MB) return 3;
  if (hasRoom && (r.isApple || r.gflops >= MAINSTREAM_GFLOPS)) return 2;
  return 1;
};

/** 3D 渲染与推理共用一块 GPU，推荐一律比设备能力低一档，为画面留出余量 */
export const adviseTier = (report: HardwareReport): TierAdvice => {
  const capability = capabilityOf(report);
  const recommended = Math.max(0, capability - 1) as HardwareTier;
  if (report.isMobile) return { capability, recommended, reason: t('移动设备不建议运行本地模型，附近的居民会替你推理。') };
  if (capability === 0) return { capability, recommended, reason: t('没有检测到合适的 WebGPU 显卡，不接模型也能游玩。') };
  return {
    capability,
    recommended,
    reason: t('设备能力约为 Tier {0}。3D 画面与模型共用显卡，因此推荐降一档到 Tier {1}。', capability, recommended),
  };
};
