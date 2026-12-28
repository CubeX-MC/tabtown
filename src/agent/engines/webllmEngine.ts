import { getGpu } from '../gpu';
import { DEFAULT_SOURCE, mirrored, mirroredLib } from '../modelSource';
import type { ChatMessage, TextEngine } from '../types';

/** Tier 1：纯浏览器 WebGPU 推理。仅在用户主动启用后才加载库与权重。 */

export interface GpuSupport {
  isSupported: boolean;
  hasF16: boolean;
  reason: string;
}

const MIN_BUFFER_BYTES = 128 * 1024 * 1024;

export const detectGpu = async (): Promise<GpuSupport> => {
  const gpu = getGpu();
  const no = (reason: string): GpuSupport => ({ isSupported: false, hasF16: false, reason });
  if (!gpu) return no('这个浏览器不支持 WebGPU');
  const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' }).catch(() => null);
  if (!adapter) return no('没有找到可用的显卡');
  if (adapter.limits.maxStorageBufferBindingSize < MIN_BUFFER_BYTES) return no('显卡可用缓冲区太小');
  return { isSupported: true, hasF16: adapter.features.has('shader-f16'), reason: '' };
};

/** 不支持半精度着色器的显卡改用 f32 版本权重 */
export const resolveModelId = (modelId: string, hasF16: boolean): string =>
  hasF16 ? modelId : modelId.replace('q4f16_1', 'q4f32_1');

/** Qwen3 默认先输出长段思考，会耗尽短回复的额度 */
const thinkingOff = (modelId: string) =>
  modelId.startsWith('Qwen3') ? { extra_body: { enable_thinking: false } } : {};

export const createWebllmEngine = async (
  modelId: string,
  onProgress: (progress: number, text: string) => void,
  source: string = DEFAULT_SOURCE,
): Promise<TextEngine> => {
  const support = await detectGpu();
  if (!support.isSupported) throw new Error(support.reason);
  onProgress(0, '正在载入推理引擎');
  const { CreateMLCEngine, prebuiltAppConfig } = await import('@mlc-ai/web-llm');
  const engine = await CreateMLCEngine(resolveModelId(modelId, support.hasF16), {
    initProgressCallback: ({ progress, text }) => onProgress(progress, text),
    appConfig: {
      ...prebuiltAppConfig,
      model_list: prebuiltAppConfig.model_list.map((m) => ({ ...m, model: mirrored(m.model, source), model_lib: mirroredLib(m.model_lib, source) })),
    },
  });
  return {
    generate: async (messages: ChatMessage[], maxTokens: number) => {
      const res = await engine.chat.completions.create({ messages, max_tokens: maxTokens, temperature: 0.8, ...thinkingOff(modelId) });
      return res.choices[0]?.message.content ?? '';
    },
    usesGpu: true,
    dispose: () => engine.unload(),
  };
};
