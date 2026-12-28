import type { ChatMessage, TextEngine } from '../types';

/** Tier 2：可选的本机 OpenAI 兼容接口（Ollama、LM Studio、llama.cpp 等）。 */

const REQUEST_TIMEOUT_MS = 25_000;
const PROBE_TIMEOUT_MS = 4_000;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** 只允许回环地址：聊天内容绝不会被误发到外部服务器 */
export const normalizeBridgeUrl = (raw: string): string => {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error('地址格式不正确，例如 http://localhost:11434/v1');
  }
  if (!/^https?:$/.test(url.protocol) || !LOOPBACK.has(url.hostname)) {
    throw new Error('只能连接本机地址（localhost 或 127.0.0.1）');
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
};

interface CompletionResponse {
  choices?: { message?: { content?: unknown } }[];
}

export const createBridgeEngine = async (rawUrl: string, model: string): Promise<TextEngine> => {
  const baseUrl = normalizeBridgeUrl(rawUrl);
  const probe = await fetch(`${baseUrl}/models`, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) }).catch(() => null);
  if (!probe?.ok) throw new Error('连不上本机模型服务。请确认它已启动，并允许本页面跨域访问（Ollama 需设置 OLLAMA_ORIGINS）');
  return {
    generate: async (messages: ChatMessage[], maxTokens: number) => {
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model, messages, max_tokens: maxTokens, temperature: 0.8, stream: false }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`本机模型返回 ${res.status}`);
      const content = ((await res.json()) as CompletionResponse).choices?.[0]?.message?.content;
      if (typeof content !== 'string') throw new Error('本机模型返回了无法识别的内容');
      return content;
    },
    usesGpu: false,
    dispose: async () => undefined,
  };
};
