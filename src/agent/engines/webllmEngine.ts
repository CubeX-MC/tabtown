import { extractThinking } from '../../../packages/core/src/thinking';
import { getGpu } from '../gpu';
import { DEFAULT_SOURCE, mirrored, mirroredLib } from '../modelSource';
import type { ChatMessage, GenerationResult, TextEngine } from '../types';
import { t } from '../../i18n';
import type { EnginePhase } from '../types';
import { classifyLoadPhase } from '../loadPhase';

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
  if (!gpu) return no(t('这个浏览器不支持 WebGPU'));
  const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' }).catch(() => null);
  if (!adapter) return no(t('没有找到可用的显卡'));
  if (adapter.limits.maxStorageBufferBindingSize < MIN_BUFFER_BYTES) return no(t('显卡可用缓冲区太小'));
  return { isSupported: true, hasF16: adapter.features.has('shader-f16'), reason: '' };
};

/** 不支持半精度着色器的显卡改用 f32 版本权重 */
export const resolveModelId = (modelId: string, hasF16: boolean): string =>
  hasF16 ? modelId : modelId.replace('q4f16_1', 'q4f32_1');

/** 目录里的模型都会先输出长段思考，会耗尽短回复的额度，一律关闭 */
const THINKING_OFF = { extra_body: { enable_thinking: false } } as const;

export const createWebllmEngine = async (
  modelId: string,
  onProgress: (progress: number, text: string, phase?: EnginePhase) => void,
  source: string = DEFAULT_SOURCE,
): Promise<TextEngine> => {
  const support = await detectGpu();
  if (!support.isSupported) throw new Error(support.reason);
  onProgress(0, t('正在载入推理引擎'), 'connect');
  const { CreateMLCEngine, prebuiltAppConfig } = await import('@mlc-ai/web-llm');
  // Weight download + WebGPU shader compile happen inside CreateMLCEngine. P1-15: the worker only
  // holds the 30fps FrameGovernor during the compile phase, never while weights are downloading.
  const engine = await CreateMLCEngine(resolveModelId(modelId, support.hasF16), {
    initProgressCallback: ({ progress, text }) => onProgress(progress, text, classifyLoadPhase(text, progress)),
    appConfig: {
      ...prebuiltAppConfig,
      model_list: prebuiltAppConfig.model_list.map((m) => ({ ...m, model: mirrored(m.model, source), model_lib: mirroredLib(m.model_lib, source) })),
    },
  });
  const generateResult = async (messages: ChatMessage[], maxTokens: number): Promise<GenerationResult> => {
    const res = await engine.chat.completions.create({ messages, max_tokens: maxTokens, temperature: 0.8, ...THINKING_OFF });
    const msg = res.choices[0]?.message as { content?: string | null; reasoning_content?: string; reasoning?: string } | undefined;
    const reasoning = typeof msg?.reasoning_content === 'string' ? msg.reasoning_content : typeof msg?.reasoning === 'string' ? msg.reasoning : '';
    return extractThinking(msg?.content ?? '', reasoning);
  };
  return {
    generate: async (messages: ChatMessage[], maxTokens: number) => (await generateResult(messages, maxTokens)).answer,
    generateResult,
    usesGpu: true,
    dispose: () => engine.unload(),
  };
};
