import { createOpenAiChatClient, type PromptMessage } from 'tabtown-core';

/**
 * OpenAI-compatible chat endpoint (Ollama, LM Studio, llama.cpp server...).
 * Reuses the shared CoT-safe client in `tabtown-core` so reasoning models
 * (`qwen3.5:4b`, `deepseek-r1`, etc.) cleanly separate `<think>` / `reasoning_content`
 * and retry with `THINKING_MIN_TOKENS` when a short `max_tokens` cap empties `content`.
 */
export const createLlmGenerate = (
  baseUrl: string,
  model: string,
  apiKey?: string,
  timeoutMs = 90_000,
  opts: { enableThinking?: boolean; temperature?: number } = {},
) => {
  const client = createOpenAiChatClient({
    baseUrl,
    model,
    apiKey,
    timeoutMs,
    temperature: opts.temperature ?? 0.8,
    enableThinking: opts.enableThinking,
    defaultDisableThinking: true,
    stream: false,
  });
  return async (messages: PromptMessage[], maxTokens: number): Promise<string> => {
    const answer = await client.generate(messages, maxTokens);
    if (!answer) throw new Error('llm_empty_response');
    return answer;
  };
};
