import type { ChatMessage, TextEngine } from '../types';
import { t } from '../../i18n';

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
    throw new Error(t('地址格式不正确，例如 http://localhost:11434/v1'));
  }
  if (!/^https?:$/.test(url.protocol) || !LOOPBACK.has(url.hostname)) {
    throw new Error(t('只能连接本机地址（localhost 或 127.0.0.1）'));
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
};

interface CompletionResponse {
  choices?: { message?: { content?: unknown } }[];
}

export const createBridgeEngine = async (rawUrl: string, model: string): Promise<TextEngine> => {
  const baseUrl = normalizeBridgeUrl(rawUrl);
  const probe = await fetch(`${baseUrl}/models`, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) }).catch(() => null);
  if (!probe?.ok) throw new Error(t('连不上本机模型服务。请确认它已启动，并允许本页面跨域访问（Ollama 需设置 OLLAMA_ORIGINS）'));
  const post = (messages: ChatMessage[], maxTokens: number, extra: object) => fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model, messages, max_tokens: maxTokens, temperature: 0.8, stream: false, ...extra }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  /** 新模型默认先长段思考，会耗尽短回复的额度；有的服务不认识这个参数，被拒后就不再附带 */
  let thinking: object = { reasoning_effort: 'none' };
  return {
    generate: async (messages: ChatMessage[], maxTokens: number) => {
      let res = await post(messages, maxTokens, thinking);
      if (res.status === 400 && 'reasoning_effort' in thinking) {
        const retry = await post(messages, maxTokens, {});
        if (retry.ok) thinking = {};
        res = retry;
      }
      if (!res.ok) throw new Error(t('本机模型返回 {0}', res.status));
      const content = ((await res.json()) as CompletionResponse).choices?.[0]?.message?.content;
      if (typeof content !== 'string') throw new Error(t('本机模型返回了无法识别的内容'));
      return content;
    },
    usesGpu: false,
    dispose: async () => undefined,
  };
};
