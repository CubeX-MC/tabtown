import { createPriorityQueue, INFERENCE_PRIORITY, type PriorityQueue, type PriorityRunOptions } from 'tabtown-core';
import { DEFAULT_OLLAMA_BASE_URL, type FleetLlmConfig } from './manifest.js';

export { INFERENCE_PRIORITY };
export type ConcurrencyQueue = PriorityQueue;

/**
 * Priority-aware async semaphore used to serialize local GPU LLM inference across
 * multiple in-process citizens (defaults to `maxConcurrent = 1` for 6GB VRAM laptops).
 * Reuses `createPriorityQueue` from `tabtown-core` so `humanDirect` / `proxyService`
 * preempt queued `autonomous` ticks while remaining FIFO within the same priority.
 */
export const createConcurrencyQueue = (maxConcurrent = 1): ConcurrencyQueue =>
  createPriorityQueue(maxConcurrent);
export type { PriorityRunOptions };

export interface LlmProbeResult {
  reachable: boolean;
  baseUrl: string;
  models: string[];
  latencyMs: number;
  error?: string;
}

const normalizeBaseUrl = (baseUrl: string): string => baseUrl.trim().replace(/\/+$/, '');

const fetchJsonWithTimeout = async (url: string, apiKey: string | undefined, timeoutMs: number): Promise<unknown> => {
  const res = await fetch(url, {
    headers: { ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
};

export const probeLlmModels = async (
  baseUrl: string = DEFAULT_OLLAMA_BASE_URL,
  opts: { apiKey?: string; timeoutMs?: number } = {},
): Promise<LlmProbeResult> => {
  const clean = normalizeBaseUrl(baseUrl);
  const timeoutMs = opts.timeoutMs ?? 3_000;
  const started = Date.now();
  try {
    const body = (await fetchJsonWithTimeout(`${clean}/models`, opts.apiKey, timeoutMs)) as { data?: Array<{ id?: unknown }> };
    const models = Array.isArray(body?.data)
      ? body.data.map((m) => (typeof m?.id === 'string' ? m.id : '')).filter(Boolean)
      : [];
    return { reachable: true, baseUrl: clean, models, latencyMs: Date.now() - started };
  } catch (openaiErr) {
    // Fallback to Ollama's native /api/tags endpoint when /v1 is stripped or unavailable.
    const ollamaRoot = clean.replace(/\/v1$/i, '');
    try {
      const body = (await fetchJsonWithTimeout(`${ollamaRoot}/api/tags`, opts.apiKey, timeoutMs)) as { models?: Array<{ name?: unknown }> };
      const models = Array.isArray(body?.models)
        ? body.models.map((m) => (typeof m?.name === 'string' ? m.name : '')).filter(Boolean)
        : [];
      return { reachable: true, baseUrl: clean, models, latencyMs: Date.now() - started };
    } catch {
      return {
        reachable: false,
        baseUrl: clean,
        models: [],
        latencyMs: Date.now() - started,
        error: openaiErr instanceof Error ? openaiErr.message : String(openaiErr),
      };
    }
  }
};

export const modelMatchesInstalled = (wanted: string, installed: readonly string[]): boolean => {
  const w = wanted.trim();
  if (!w) return false;
  if (installed.includes(w)) return true;
  if (!w.includes(':') && installed.includes(`${w}:latest`)) return true;
  return false;
};

export interface LlmPreflightVerdict {
  ok: boolean;
  message: string;
  models: string[];
}

export const preflightLlm = async (
  llm: Pick<FleetLlmConfig, 'provider' | 'baseUrl' | 'model' | 'apiKeyEnv'>,
  timeoutMs = 3_500,
): Promise<LlmPreflightVerdict> => {
  const apiKey = llm.apiKeyEnv ? process.env[llm.apiKeyEnv] : undefined;
  const probe = await probeLlmModels(llm.baseUrl, { apiKey, timeoutMs });
  if (!probe.reachable) {
    const fix = llm.provider === 'ollama' || llm.baseUrl.includes('11434')
      ? 'Start Ollama with: ollama serve'
      : `Verify server is running at ${probe.baseUrl}`;
    return {
      ok: false,
      message: `Cannot reach LLM at ${probe.baseUrl} (${probe.error ?? 'unreachable'}). ${fix}`,
      models: [],
    };
  }
  if (probe.models.length > 0 && !modelMatchesInstalled(llm.model, probe.models)) {
    const sample = probe.models.slice(0, 6).join(', ');
    const fix = llm.provider === 'ollama' || llm.baseUrl.includes('11434')
      ? `Pull it with: ollama pull ${llm.model}`
      : `Pick an available model from: ${sample}`;
    return {
      ok: false,
      message: `Model "${llm.model}" not found at ${probe.baseUrl} (available: ${sample}). ${fix}`,
      models: probe.models,
    };
  }
  return {
    ok: true,
    message: `LLM ready (${llm.model} @ ${probe.baseUrl}, ${probe.latencyMs}ms)`,
    models: probe.models,
  };
};
