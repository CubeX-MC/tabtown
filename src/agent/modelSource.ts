import { kvGet, kvSet } from '../crypto/idb';
import type { ModelOption } from './modelCatalog';
import { t } from '../i18n';

/** 模型文件的下载来源。镜像站由第三方运营，是否信任由用户决定。 */
const STORE_KEY = 'model-source';
export const DEFAULT_SOURCE = 'https://huggingface.co';
export const SOURCES = [
  { url: DEFAULT_SOURCE, label: t('Hugging Face（官方）') },
  { url: 'https://hf-mirror.com', label: t('hf-mirror（面向中国大陆的镜像）') },
] as const;
const CHECK_TIMEOUT_MS = 8_000;
const RAW_LIBS = 'https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/main/';
const CDN_LIBS = 'https://cdn.jsdelivr.net/gh/mlc-ai/binary-mlc-llm-libs@main/';

/** 只保留协议、主机与路径；无效时抛出可直接展示的说明 */
export const normalizeSource = (raw: string): string => {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error(t('下载源需要是完整地址，例如 https://hf-mirror.com'));
  }
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error(t('下载源需要以 https:// 开头，且不能带用户名或密码'));
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
};

export const loadSource = async (): Promise<string> => {
  const stored = await kvGet<unknown>(STORE_KEY);
  if (typeof stored !== 'string') return DEFAULT_SOURCE;
  try {
    return normalizeSource(stored);
  } catch {
    return DEFAULT_SOURCE;
  }
};
export const saveSource = async (raw: string): Promise<string> => {
  const source = normalizeSource(raw);
  await kvSet(STORE_KEY, source);
  return source;
};

export const mirrored = (url: string, source: string): string =>
  url.startsWith(`${DEFAULT_SOURCE}/`) ? source + url.slice(DEFAULT_SOURCE.length) : url;
/** 换用镜像的人多半也连不上 GitHub 的原始文件域名，运算库一并改走 CDN */
export const mirroredLib = (url: string, source: string): string =>
  source !== DEFAULT_SOURCE && url.startsWith(RAW_LIBS) ? CDN_LIBS + url.slice(RAW_LIBS.length) : url;

/** 下载几百 MB 之前，先取一个几 KB 的配置文件，确认这个来源在当前网络下允许网页读取 */
export const checkSource = async (source: string, model: ModelOption): Promise<void> => {
  const file = model.backend === 'webllm' ? 'mlc-chat-config.json' : 'config.json';
  try {
    const res = await fetch(`${source}/${model.repo}/resolve/main/${file}`, { signal: AbortSignal.timeout(CHECK_TIMEOUT_MS), credentials: 'omit', cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    await res.json();
  } catch (err) {
    console.warn(`[model] 下载源不可用 ${source}`, err);
    throw new Error(t('从 {0} 取不到模型文件，请换一个下载源再试', new URL(source).host));
  }
};
