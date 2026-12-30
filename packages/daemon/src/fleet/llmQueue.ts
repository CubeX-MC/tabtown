import { DEFAULT_OLLAMA_BASE_URL, type FleetLlmConfig } from './manifest.js';

export interface ConcurrencyQueue {
  run: <T>(fn: () => Promise<T>) => Promise<T>;
  active: () => number;
  pending: () => number;
  maxActiveObserved: () => number;
}

/**
 * FIFO async semaphore used to serialize local GPU LLM inference across multiple
 * in-process citizens (defaults to `maxConcurrent = 1` for 6GB VRAM laptops).
 */
export const createConcurrencyQueue = (maxConcurrent = 1): ConcurrencyQueue => {
  const limit = Math.max(1, Math.floor(maxConcurrent));
  let running = 0;
  let peak = 0;
  const waiters: Array<() => void> = [];

  const acquire = async (): Promise<void> => {
    if (running < limit) {
      running += 1;
      if (running > peak) peak = running;
      return;
    }
    await new Promise<void>((resolve) => {
      waiters.push(resolve);
    });
    running += 1;
    if (running > peak) peak = running;
  };

  const release = (): void => {
    running = Math.max(0, running - 1);
    const next = waiters.shift();
    if (next) next();
  };

  return {
    run: async <T>(fn: () => Promise<T>): Promise<T> => {
      await acquire();
      try {
        return await fn();
      } finally {
        release();
      }
    },
    active: () => running,
    pending: () => waiters.length,
    maxActiveObserved: () => peak,
  };
};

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
