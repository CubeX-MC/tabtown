import type { PromptMessage } from '@tabtown/core';

/** OpenAI-compatible chat endpoint (Ollama, LM Studio, llama.cpp server...). */
export const createLlmGenerate = (baseUrl: string, model: string, apiKey?: string, timeoutMs = 90_000) =>
  async (messages: PromptMessage[], maxTokens: number): Promise<string> => {
    const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(apiKey && { authorization: `Bearer ${apiKey}` }) },
      body: JSON.stringify({ model, messages, max_tokens: maxTokens, temperature: 0.8 }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`llm_http_${res.status}`);
    const body = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
    const content = body.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content) throw new Error('llm_empty_response');
    return content;
  };
