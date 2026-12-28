import type { ChatMessage, TextEngine } from '../types';
import { t } from '../../i18n';

/**
 * 外部大脑桥接（Tier 3）：支持任意 OpenAI 兼容接口（默认本机 Ollama，也可配置局域网工作站或云端 API 网关）。
 * 支持可选 apiKey（仅存本机）、流式 SSE 响应与非流式回退、tools / response_format json_schema 结构化输出。
 */

const REQUEST_TIMEOUT_MS = 30_000;
const PROBE_TIMEOUT_MS = 4_000;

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

interface CompletionResponse {
  choices?: { message?: { content?: unknown; tool_calls?: { function?: { name?: string; arguments?: string } }[] } }[];
}

/** 解析 SSE text/event-stream，拼接 delta.content 或 tool_calls */
const readSseStream = async (res: Response): Promise<string> => {
  const reader = res.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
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
        if (data === '[DONE]') return content;
        try {
          const chunk = JSON.parse(data) as {
            choices?: { delta?: { content?: string; tool_calls?: { function?: { arguments?: string } }[] } }[];
          };
          const delta = chunk.choices?.[0]?.delta;
          if (typeof delta?.content === 'string') content += delta.content;
          else if (typeof delta?.tool_calls?.[0]?.function?.arguments === 'string') content += delta.tool_calls[0].function.arguments;
        } catch { /* ignore partial keepalive */ }
      }
    }
  } finally {
    reader.releaseLock();
  }
  return content;
};

export const createBridgeEngine = async (rawUrl: string, model: string, apiKey?: string): Promise<TextEngine> => {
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

  /** 新模型默认先长段思考，会耗尽短回复额度；若服务拒绝该参数则自动退回 */
  let thinking: Record<string, unknown> = { reasoning_effort: 'none' };
  let supportsStream = true;

  return {
    generate: async (messages, maxTokens, options) => {
      const structured: Record<string, unknown> = {};
      if (options?.tools?.length) structured.tools = options.tools;
      else if (options?.jsonSchema) {
        structured.response_format = {
          type: 'json_schema',
          json_schema: { name: 'tabtown_action', strict: false, schema: options.jsonSchema },
        };
      }
      const useStream = supportsStream && !options?.tools?.length && !options?.jsonSchema;
      let res = await post(messages, maxTokens, { ...thinking, ...structured }, useStream);
      if (res.status === 400 && ('reasoning_effort' in thinking || 'response_format' in structured)) {
        const retryExtra = 'response_format' in structured ? {} : { ...structured };
        const retry = await post(messages, maxTokens, retryExtra, useStream);
        if (retry.ok) {
          thinking = {};
          res = retry;
        } else {
          res = retry;
        }
      }
      if (!res.ok && useStream && [400, 415, 422, 501].includes(res.status)) {
        supportsStream = false;
        res = await post(messages, maxTokens, { ...thinking, ...structured }, false);
      }
      if (!res.ok) throw new Error(t('模型服务返回 {0}', res.status));
      const ctype = res.headers?.get('content-type') ?? '';
      if (useStream && ctype.includes('text/event-stream')) {
        return readSseStream(res);
      }
      const body = (await res.json()) as CompletionResponse;
      const message = body.choices?.[0]?.message;
      if (typeof message?.content === 'string') return message.content;
      const callArgs = message?.tool_calls?.[0]?.function?.arguments;
      if (typeof callArgs === 'string') return callArgs;
      throw new Error(t('模型服务返回了无法识别的内容'));
    },
    usesGpu: false,
    supportsStructured: true,
    dispose: async () => undefined,
  };
};
