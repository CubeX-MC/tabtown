import {
  createOpenAiChatClient,
  normalizeOpenAiBaseUrl,
  THINKING_MIN_TOKENS,
} from '../../../packages/core/src/llm/openaiClient';
import type { ChatMessage, GenerationResult, TextEngine } from '../types';
import { t } from '../../i18n';

/**
 * 外部大脑桥接（Tier 3）：支持任意 OpenAI 兼容接口（默认本机 Ollama，也可配置局域网工作站或云端 API 网关）。
 * 底层请求/SSE/CoT 分离与自动扩容逻辑已统一复用 `packages/core/src/llm/openaiClient.ts`。
 */

const REQUEST_TIMEOUT_MS = 30_000;
const PROBE_TIMEOUT_MS = 4_000;
/** 思考模型（DeepSeek / Qwen3 / Ollama 等）开启 CoT 时避免被短气泡 max_tokens 截断为空答复 */
export const BRIDGE_THINKING_MIN_TOKENS = THINKING_MIN_TOKENS;

/** 校验 OpenAI 兼容接口地址：仅接受 http:// 或 https://（不再强制仅限回环） */
export const normalizeBridgeUrl = (raw: string): string => {
  try {
    return normalizeOpenAiBaseUrl(raw);
  } catch (err) {
    if (err instanceof Error && err.message.includes('http://')) {
      throw new Error(t('只能连接 http:// 或 https:// 地址'));
    }
    throw new Error(t('地址格式不正确，例如 http://localhost:11434/v1'));
  }
};

export const isRemoteBridgeUrl = (raw: string): boolean => {
  try {
    const { hostname } = new URL(raw.trim());
    return !['localhost', '127.0.0.1', '[::1]'].includes(hostname);
  } catch {
    return false;
  }
};

export interface BridgeEngineOptions {
  enableThinking?: boolean;
}

export interface BridgeProbeResult {
  ok: boolean;
  latencyMs: number;
  models: string[];
  error?: string;
}

/** Lightweight one-click connection probe returning latency & discovered models. */
export const testBridgeConnection = async (rawUrl: string, apiKey?: string): Promise<BridgeProbeResult> => {
  const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
  try {
    const baseUrl = normalizeBridgeUrl(rawUrl);
    const authHeaders: Record<string, string> = apiKey?.trim() ? { authorization: `Bearer ${apiKey.trim()}` } : {};
    const res = await fetch(`${baseUrl}/models`, {
      headers: authHeaders,
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    const latencyMs = Math.max(1, Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - started));
    if (!res.ok) return { ok: false, latencyMs, models: [], error: t('模型服务返回 {0}', res.status) };
    const body = (await res.json().catch(() => ({}))) as { data?: { id?: unknown }[] };
    const models = Array.isArray(body.data)
      ? body.data.map((m) => (typeof m?.id === 'string' ? m.id : '')).filter(Boolean).slice(0, 12)
      : [];
    return { ok: true, latencyMs, models };
  } catch (err) {
    const latencyMs = Math.max(1, Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - started));
    return {
      ok: false,
      latencyMs,
      models: [],
      error: err instanceof Error ? err.message : t('连不上模型服务'),
    };
  }
};

export const createBridgeEngine = async (
  rawUrl: string,
  model: string,
  apiKey?: string,
  bridgeOptions?: BridgeEngineOptions,
): Promise<TextEngine> => {
  const baseUrl = normalizeBridgeUrl(rawUrl);
  const authHeaders: Record<string, string> = apiKey?.trim() ? { authorization: `Bearer ${apiKey.trim()}` } : {};
  const probe = await fetch(`${baseUrl}/models`, {
    headers: authHeaders,
    signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
  }).catch(() => null);
  if (!probe?.ok) {
    throw new Error(t('连不上模型服务。请确认地址、密钥及跨域设置（Ollama 需设置 OLLAMA_ORIGINS）'));
  }

  const client = createOpenAiChatClient({
    baseUrl,
    model,
    apiKey,
    timeoutMs: REQUEST_TIMEOUT_MS,
    temperature: 0.8,
    enableThinking: bridgeOptions?.enableThinking,
    defaultDisableThinking: true,
    stream: true,
    onHttpError: (status) => new Error(t('模型服务返回 {0}', status)),
    onUnrecognized: () => new Error(t('模型服务返回了无法识别的内容')),
  });

  const generateResult = async (
    messages: ChatMessage[],
    maxTokens: number,
    options?: { jsonSchema?: Record<string, unknown>; tools?: unknown[] },
  ): Promise<GenerationResult> => client.request(messages, maxTokens, options);

  return {
    generate: async (messages, maxTokens, options) => (await generateResult(messages, maxTokens, options)).answer,
    generateResult,
    usesGpu: false,
    supportsStructured: true,
    dispose: async () => undefined,
  };
};
