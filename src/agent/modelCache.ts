import { resolveModelId } from './engines/webllmEngine';
import type { ModelOption } from './modelCatalog';
import { DEFAULT_SOURCE } from './modelSource';

export type CacheState = 'none' | 'partial' | 'cached' | 'unknown';
const WEBLLM_CACHE = 'webllm/model';
const TRANSFORMERS_CACHE = 'transformers-cache';

const webllmState = async (model: ModelOption, hasF16: boolean, source: string): Promise<CacheState> => {
  if (!(await caches.has(WEBLLM_CACHE))) return 'none';
  const cache = await caches.open(WEBLLM_CACHE);
  const urls = (await cache.keys()).map((r) => r.url).filter((u) => u.startsWith(`${source}/`) && u.includes(`/${resolveModelId(model.id, hasF16)}/`));
  const manifestUrl = urls.find((u) => /(ndarray|tensor)-cache\.json$/.test(u));
  if (!manifestUrl) return urls.length ? 'partial' : 'none';
  const manifest = (await (await cache.match(manifestUrl))?.json()) as { records?: { dataPath: string }[] } | undefined;
  const isComplete = !!manifest?.records?.length && manifest.records.every((r) => urls.some((u) => u.endsWith(`/${r.dataPath}`)));
  return isComplete ? 'cached' : 'partial';
};

/**
 * 直接查看浏览器缓存，不加载数 MB 的推理库，也不发起网络请求。
 * 缓存按下载地址存放，因此只认当前来源下载的文件，免得把“换源后要重新下载”误报成已缓存。
 */
export const cacheStateOf = async (model: ModelOption, hasF16: boolean, source: string = DEFAULT_SOURCE): Promise<CacheState> => {
  if (typeof caches === 'undefined') return 'unknown';
  if (model.backend === 'webllm') return webllmState(model, hasF16, source);
  if (!(await caches.has(TRANSFORMERS_CACHE))) return 'none';
  const keys = await (await caches.open(TRANSFORMERS_CACHE)).keys();
  return keys.some((r) => r.url.startsWith(`${source}/`) && r.url.includes(model.repo) && r.url.includes('.onnx_data')) ? 'cached' : 'none';
};
