import { extractThinking, type ThinkingResult } from '../thinking.js';
import type { PromptMessage } from '../native/prompt.js';
import { extractFirstBalancedJson } from '../agent/toolParser.js';

/**
 * Pure OpenAI-compatible HTTP chat-completions client (zero DOM, zero Node-only imports).
 * Shared by both the browser bridge engine and the Node daemon/fleet runtime.
 * Handles reasoning_content/reasoning separation, `<think>` stripping, SSE streaming,
 * optional `response_format` / `tools`, and automatic `THINKING_MIN_TOKENS` retry when a
 * reasoning model (e.g. qwen3.5:4b, deepseek-r1) exhausts max_tokens before answering.
 */
export const THINKING_MIN_TOKENS = 1024;
export const DEFAULT_OPENAI_TIMEOUT_MS = 30_000;

export interface OpenAiChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface OpenAiRequestOptions {
  jsonSchema?: Record<string, unknown>;
  jsonObject?: boolean;
  schemaName?: string;
  tools?: unknown[];
  stream?: boolean;
  temperature?: number;
  signal?: AbortSignal;
}

export interface OpenAiClientOptions {
  baseUrl: string;
  model: string;
  apiKey?: string;
  timeoutMs?: number;
  temperature?: number;
  enableThinking?: boolean;
  defaultDisableThinking?: boolean;
  stream?: boolean;
  onHttpError?: (status: number) => Error;
  onUnrecognized?: () => Error;
}

interface CompletionMessage {
  content?: unknown;
  reasoning_content?: unknown;
  reasoning?: unknown;
  tool_calls?: { function?: { name?: string; arguments?: string } }[];
}

interface CompletionResponse {
  choices?: { message?: CompletionMessage }[];
}

export const normalizeOpenAiBaseUrl = (raw: string): string => {
  const url = new URL(raw.trim());
  if (!/^https?:$/.test(url.protocol) || !url.hostname) {
    throw new Error('Only http:// or https:// URLs are supported');
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
};

export const pickReasoningText = (msg: { reasoning_content?: unknown; reasoning?: unknown } | undefined): string => {
  if (typeof msg?.reasoning_content === 'string' && msg.reasoning_content.trim()) return msg.reasoning_content;
  if (typeof msg?.reasoning === 'string' && msg.reasoning.trim()) return msg.reasoning;
  return '';
};

/**
 * Some CoT models end up spending the whole budget in `reasoning_content` and
 * return an empty `content`, even though the final structured decision is the
 * trailing JSON object inside the reasoning. Recover only a complete trailing
 * action object, never arbitrary prose or mid-thought fragments.
 */
/** Nesting depth (string-aware) at every `{` in `text`; brackets inside JSON strings are ignored. */
const objectOpenDepths = (text: string): Map<number, number> => {
  const depths = new Map<number, number>();
  let depth = 0;
  let inString = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inString) {
      if (ch === '\\') i += 1;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') {
      depths.set(i, depth);
      depth += 1;
    } else if (ch === '[') depth += 1;
    else if ((ch === '}' || ch === ']') && depth > 0) depth -= 1;
  }
  return depths;
};

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

export const recoverTrailingActionFromThought = (thought: string): string => {
  const trimmed = thought.trim().replace(/```(?:json)?\s*$/i, '').trim();
  if (!trimmed.endsWith('}')) return '';
  // Only a complete TOP-LEVEL trailing object qualifies: an object nested in a still-open outer
  // object/array (truncated output) is an inner example, never the final choice.
  const topLevel = [...objectOpenDepths(trimmed)].filter(([, depth]) => depth === 0).map(([pos]) => pos);
  for (let i = topLevel.length - 1, guard = 0; i >= 0 && guard < 12; i -= 1, guard += 1) {
    const tail = trimmed.slice(topLevel[i]!).trim();
    const candidate = extractFirstBalancedJson(tail);
    if (!candidate || candidate !== tail) continue;
    try {
      const parsed = JSON.parse(candidate) as { choiceIndex?: unknown; tool?: unknown; args?: unknown; arguments?: unknown };
      const hasChoice = typeof parsed.choiceIndex === 'number' && Number.isInteger(parsed.choiceIndex);
      const hasTool = typeof parsed.tool === 'string' && parsed.tool.length > 0;
      const argsOk = (parsed.args === undefined || isPlainObject(parsed.args)) &&
        (parsed.arguments === undefined || isPlainObject(parsed.arguments));
      if ((hasChoice || hasTool) && argsOk) return candidate;
    } catch {
      /* try an earlier top-level object */
    }
  }
  return '';
};

const composeAbortSignal = (timeoutMs: number, external?: AbortSignal): AbortSignal => {
  const timer = AbortSignal.timeout(timeoutMs);
  if (!external) return timer;
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([timer, external]);
  return external;
};

/** Parses OpenAI SSE `text/event-stream`, splitting content/tool_calls from reasoning deltas. */
export const readOpenAiSseStream = async (res: Response): Promise<ThinkingResult> => {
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

export const createOpenAiChatClient = (opts: OpenAiClientOptions) => {
  const baseUrl = normalizeOpenAiBaseUrl(opts.baseUrl);
  const authHeaders: Record<string, string> = opts.apiKey?.trim() ? { authorization: `Bearer ${opts.apiKey.trim()}` } : {};
  const timeoutMs = opts.timeoutMs ?? DEFAULT_OPENAI_TIMEOUT_MS;
  const defaultTemp = opts.temperature ?? 0.8;
  const allowStreamDefault = opts.stream ?? false;
  const disableByDefault = opts.defaultDisableThinking ?? true;

  let thinkingEnabled = opts.enableThinking === true;
  let thinkingBody: Record<string, unknown> = thinkingEnabled || !disableByDefault ? {} : { reasoning_effort: 'none' };
  let supportsStream = allowStreamDefault;

  const post = (
    messages: readonly (OpenAiChatMessage | PromptMessage)[],
    maxTokens: number,
    extra: Record<string, unknown>,
    stream: boolean,
    temperature: number,
    signal?: AbortSignal,
  ) =>
    fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...authHeaders },
      body: JSON.stringify({ model: opts.model, messages, max_tokens: maxTokens, temperature, stream, ...extra }),
      signal: composeAbortSignal(timeoutMs, signal),
    });

  const requestOnce = async (
    messages: readonly (OpenAiChatMessage | PromptMessage)[],
    maxTokens: number,
    options?: OpenAiRequestOptions,
  ): Promise<ThinkingResult> => {
    const structured: Record<string, unknown> = {};
    if (options?.tools?.length) {
      structured.tools = options.tools;
    } else if (options?.jsonSchema) {
      structured.response_format = {
        type: 'json_schema',
        json_schema: { name: options.schemaName ?? 'tabtown_action', strict: false, schema: options.jsonSchema },
      };
    } else if (options?.jsonObject) {
      structured.response_format = { type: 'json_object' };
    }
    const effectiveTokens = thinkingEnabled ? Math.max(maxTokens, THINKING_MIN_TOKENS) : maxTokens;
    const temp = options?.temperature ?? defaultTemp;
    const useStream = (options?.stream ?? supportsStream) && !options?.tools?.length && !options?.jsonSchema && !options?.jsonObject;

    let res = await post(messages, effectiveTokens, { ...thinkingBody, ...structured }, useStream, temp, options?.signal);
    if (res.status === 400 && ('reasoning_effort' in thinkingBody || 'response_format' in structured)) {
      const retryExtra = 'response_format' in structured ? {} : { ...structured };
      const retry = await post(messages, effectiveTokens, retryExtra, useStream, temp, options?.signal);
      if (retry.ok) thinkingBody = {};
      res = retry;
    }
    if (!res.ok && useStream && [400, 415, 422, 501].includes(res.status)) {
      supportsStream = false;
      res = await post(messages, effectiveTokens, { ...thinkingBody, ...structured }, false, temp, options?.signal);
    }
    if (!res.ok) {
      throw opts.onHttpError ? opts.onHttpError(res.status) : new Error(`llm_http_${res.status}`);
    }
    const ctype = res.headers?.get('content-type') ?? '';
    if (useStream && ctype.includes('text/event-stream')) {
      return readOpenAiSseStream(res);
    }
    const body = (await res.json()) as CompletionResponse;
    const message = body.choices?.[0]?.message;
    const reasoning = pickReasoningText(message);
    if (typeof message?.content === 'string') return extractThinking(message.content, reasoning);
    const callArgs = message?.tool_calls?.[0]?.function?.arguments;
    if (typeof callArgs === 'string') return extractThinking(callArgs, reasoning);
    if (reasoning) return extractThinking('', reasoning);
    throw opts.onUnrecognized ? opts.onUnrecognized() : new Error('llm_empty_response');
  };

  const request = async (
    messages: readonly (OpenAiChatMessage | PromptMessage)[],
    maxTokens: number,
    options?: OpenAiRequestOptions,
  ): Promise<ThinkingResult> => {
    let result = await requestOnce(messages, maxTokens, options);
    if (result.thought) {
      thinkingEnabled = true;
      thinkingBody = {};
      if (!result.answer && maxTokens < THINKING_MIN_TOKENS) {
        result = await requestOnce(messages, THINKING_MIN_TOKENS, options);
      }
    }
    if (!result.answer && result.thought) {
      const recovered = recoverTrailingActionFromThought(result.thought);
      if (recovered) return { thought: result.thought, answer: recovered };
    }
    return result;
  };

  return {
    request,
    generate: async (
      messages: readonly (OpenAiChatMessage | PromptMessage)[],
      maxTokens: number,
      options?: OpenAiRequestOptions,
    ): Promise<string> => (await request(messages, maxTokens, options)).answer,
  };
};

export type OpenAiChatClient = ReturnType<typeof createOpenAiChatClient>;
