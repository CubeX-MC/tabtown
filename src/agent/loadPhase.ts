import type { EnginePhase } from './types';

/**
 * P1-15: classify a WebLLM init-progress message into download vs compile.
 * Only the compile phase (plus inference) is allowed to trigger the 30fps FrameGovernor;
 * downloading weights must keep the town at full frame rate.
 */
export const classifyLoadPhase = (text: string, progress: number): EnginePhase => {
  const lower = String(text ?? '').toLowerCase();
  if (/finish|initiali[sz]|compil|shader|warm.?up|engine ready|ready to/.test(lower)) return 'compile';
  if (/fetch|download|cache|param|\.bin|\.wasm|\.onnx|\.json|loading model|weight/.test(lower)) return 'download';
  if (Number.isFinite(progress) && progress >= 0.999) return 'compile';
  return progress > 0 ? 'download' : 'connect';
};

/** True for fetch/abort failures caused by cancelling a model load on purpose. */
export const isAbortLikeError = (err: unknown): boolean => {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: string; message?: string };
  if (e.name === 'AbortError' || e.code === 'ABORT_ERR') return true;
  return /abort/i.test(e.message ?? '');
};
