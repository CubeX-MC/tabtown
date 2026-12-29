import { extractThinking } from '../../../packages/core/src/thinking';
import type { ChatMessage, GenerationResult, TextEngine } from '../types';
import { t } from '../../i18n';

/**
 * 外部大脑桥接（Tier 3）：支持任意 OpenAI 兼容接口（默认本机 Ollama，也可配置局域网工作站或云端 API 网关）。
 * 支持可选 apiKey（仅存本机）、流式 SSE 响应与非流式回退、tools / response_format json_schema 结构化输出、
 * 以及 CoT / reasoning_content 分离与思考模式 Token 预算保障。
 */

const REQUEST_TIMEOUT_MS = 30_000;
const PROBE_TIMEOUT_MS = 4_000;
/** 思考模型（DeepSeek / Qwen3 / Ollama 等）开启 CoT 时避免被短气泡 max_tokens 截断为空答复 */
export const BRIDGE_THINKING_MIN_TOKENS = 1024;

/** 校验 OpenAI 兼容接口地址：仅接受 http:// 或 https://（不再强制仅限回环） */
export const normalizeBridgeUrl = (raw: string): string => {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error(t('地址格式不正确，例如 http://localhost:11434/v1'));
  }
  if (!/^https?:$/.test(url.protocol) || !url.hostname) {
    throw new Error(t('只能连接 http:// 或 https:// 地址'));
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
};

export const isRemoteBridgeUrl = (raw: string): boolean => {
  try {
    const { hostname } = new URL(raw.trim());
    return !['localhost', '127.0.0.1', '[::1]'].includes(hostname);
  } catch {
    return false;
  }
};

interface CompletionMessage {
  content?: unknown;
  reasoning_content?: unknown;
  reasoning?: unknown;
  tool_calls?: { function?: { name?: string; arguments?: string } }[];
}

interface CompletionResponse {
  choices?: { message?: CompletionMessage }[];
}

const pickReasoning = (msg: { reasoning_content?: unknown; reasoning?: unknown } | undefined): string => {
  if (typeof msg?.reasoning_content === 'string' && msg.reasoning_content.trim()) return msg.reasoning_content;
  if (typeof msg?.reasoning === 'string' && msg.reasoning.trim()) return msg.reasoning;
  return '';
};

/** 解析 SSE text/event-stream，分别拼接 delta.content / tool_calls 与 delta.reasoning_content / reasoning */
const readSseStream = async (res: Response): Promise<GenerationResult> => {
  const reader = res.body?.getReader();
  if (!reader) return { answer: '', thought: null };
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  let reasoning = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const data = trimmed.slice(5).trim();
        if (data === '[DONE]') return extractThinking(content, reasoning);
        try {
          const chunk = JSON.parse(data) as {
            choices?: {
              delta?: {
                content?: string;
                reasoning_content?: string;
                reasoning?: string;
                tool_calls?: { function?: { arguments?: string } }[];
              };
            }[];
          };
          const delta = chunk.choices?.[0]?.delta;
          if (typeof delta?.reasoning_content === 'string') reasoning += delta.reasoning_content;
          else if (typeof delta?.reasoning === 'string') reasoning += delta.reasoning;
          if (typeof delta?.content === 'string') content += delta.content;
          else if (typeof delta?.tool_calls?.[0]?.function?.arguments === 'string') content += delta.tool_calls[0].function.arguments;
        } catch { /* ignore partial keepalive */ }
      }
    }
  } finally {
    reader.releaseLock();
  }
  return extractThinking(content, reasoning);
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

  const post = (messages: ChatMessage[], maxTokens: number, extra: Record<string, unknown>, stream: boolean) =>
    fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...authHeaders },
      body: JSON.stringify({ model, messages, max_tokens: maxTokens, temperature: 0.8, stream, ...extra }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

  /** 未显式开启思考模式时优先请求关闭 CoT，若服务拒绝或模型仍返回 CoT 则自动放宽额度 */
  let thinkingEnabled = bridgeOptions?.enableThinking === true;
  let thinking: Record<string, unknown> = thinkingEnabled ? {} : { reasoning_effort: 'none' };
  let supportsStream = true;

  const requestOnce = async (
    messages: ChatMessage[],
    maxTokens: number,
    options?: { jsonSchema?: Record<string, unknown>; tools?: unknown[] },
  ): Promise<GenerationResult> => {
    const structured: Record<string, unknown> = {};
    if (options?.tools?.length) structured.tools = options.tools;
    else if (options?.jsonSchema) {
      structured.response_format = {
        type: 'json_schema',
        json_schema: { name: 'tabtown_action', strict: false, schema: options.jsonSchema },
      };
    }
    const effectiveTokens = thinkingEnabled ? Math.max(maxTokens, BRIDGE_THINKING_MIN_TOKENS) : maxTokens;
    const useStream = supportsStream && !options?.tools?.length && !options?.jsonSchema;
    let res = await post(messages, effectiveTokens, { ...thinking, ...structured }, useStream);
    if (res.status === 400 && ('reasoning_effort' in thinking || 'response_format' in structured)) {
      const retryExtra = 'response_format' in structured ? {} : { ...structured };
      const retry = await post(messages, effectiveTokens, retryExtra, useStream);
      if (retry.ok) {
        thinking = {};
        res = retry;
      } else {
        res = retry;
      }
    }
    if (!res.ok && useStream && [400, 415, 422, 501].includes(res.status)) {
      supportsStream = false;
      res = await post(messages, effectiveTokens, { ...thinking, ...structured }, false);
    }
    if (!res.ok) throw new Error(t('模型服务返回 {0}', res.status));
    const ctype = res.headers?.get('content-type') ?? '';
    if (useStream && ctype.includes('text/event-stream')) {
      return readSseStream(res);
    }
    const body = (await res.json()) as CompletionResponse;
    const message = body.choices?.[0]?.message;
    const reasoning = pickReasoning(message);
    if (typeof message?.content === 'string') return extractThinking(message.content, reasoning);
    const callArgs = message?.tool_calls?.[0]?.function?.arguments;
    if (typeof callArgs === 'string') return extractThinking(callArgs, reasoning);
    if (reasoning) return extractThinking('', reasoning);
    throw new Error(t('模型服务返回了无法识别的内容'));
  };

  const generateResult = async (
    messages: ChatMessage[],
    maxTokens: number,
    options?: { jsonSchema?: Record<string, unknown>; tools?: unknown[] },
  ): Promise<GenerationResult> => {
    let result = await requestOnce(messages, maxTokens, options);
    if (result.thought) {
      thinkingEnabled = true;
      thinking = {};
      if (!result.answer && maxTokens < BRIDGE_THINKING_MIN_TOKENS) {
        result = await requestOnce(messages, BRIDGE_THINKING_MIN_TOKENS, options);
      }
    }
    return result;
  };

  return {
    generate: async (messages, maxTokens, options) => (await generateResult(messages, maxTokens, options)).answer,
    generateResult,
    usesGpu: false,
    supportsStructured: true,
    dispose: async () => undefined,
  };
};
