import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { extractThinking } from '../../../packages/core/src/thinking';
import { DEFAULT_SOURCE } from '../modelSource';
import type { ChatMessage, GenerationResult, TextEngine } from '../types';
import { t } from '../../i18n';
import type { EnginePhase } from '../types';

/** 兼容回退：Transformers.js v4 + ONNX/WASM，没有 WebGPU 也能运行，不占用显卡。 */

interface ProgressInfo {
  status: string;
  file?: string;
  loaded?: number;
  total?: number;
}

export const readGenerated = (output: unknown): string => {
  const first = (output as { generated_text?: unknown }[] | null)?.[0]?.generated_text;
  if (typeof first === 'string') return first;
  const last = Array.isArray(first) ? (first.at(-1) as { content?: unknown } | undefined) : undefined;
  if (typeof last?.content !== 'string') throw new Error(t('模型返回了无法识别的内容'));
  return last.content;
};

/** 运行时文件由本站提供，不依赖第三方 CDN */
export const loadTransformers = async () => {
  const library = await import('@huggingface/transformers');
  const { wasm } = library.env.backends.onnx;
  if (!wasm) throw new Error(t('浏览器无法启动兼容推理引擎'));
  wasm.wasmPaths = { wasm: new URL(ortWasmUrl, self.location.href).href };
  return library;
};

/** 权重可能与计算图分开存放（.onnx_data） */
const isWeightFile = (file: string) => /\.onnx(_data(_\d+)?)?$/.test(file);

export const createTransformersEngine = async (
  modelId: string,
  onProgress: (progress: number, text: string, phase?: EnginePhase) => void,
  source: string = DEFAULT_SOURCE,
): Promise<TextEngine> => {
  onProgress(0, t('正在载入推理引擎'), 'connect');
  const { env, pipeline } = await loadTransformers();
  env.remoteHost = `${source}/`;
  const generator = await pipeline('text-generation', modelId, {
    device: 'wasm',
    dtype: 'q4',
    progress_callback: (info: unknown) => {
      const { status, file, loaded, total } = info as ProgressInfo;
      if (status === 'progress' && file && isWeightFile(file) && loaded && total) {
        onProgress(loaded / total, t('正在下载 {0} / {1} MB', Math.round(loaded / 1e6), Math.round(total / 1e6)), 'download');
      } else if (status === 'done' || status === 'ready') {
        // P1-15: weights are on disk; session creation/compile is the only heavy loading phase.
        onProgress(0.98, t('正在编译模型…'), 'compile');
      }
    },
  });
  const generateResult = async (messages: ChatMessage[], maxTokens: number): Promise<GenerationResult> =>
    extractThinking(readGenerated(await generator(messages, {
      max_new_tokens: maxTokens, do_sample: true, temperature: 0.8, tokenizer_encode_kwargs: { enable_thinking: false },
    })));
  return {
    usesGpu: false,
    generate: async (messages: ChatMessage[], maxTokens: number) => (await generateResult(messages, maxTokens)).answer,
    generateResult,
    dispose: async () => void (await generator.dispose()),
  };
};
