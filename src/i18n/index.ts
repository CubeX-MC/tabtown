/**
 * 界面语言。中文原文就是键：t('坐下') 在中文界面原样返回，英文界面查词典。
 * 语言在模块载入时定下，切换后重新加载页面，所以各处的常量表也能直接写 t()。
 */
export type Lang = 'zh' | 'en';
export const LANGS: readonly { id: Lang; name: string }[] = [{ id: 'zh', name: '简体中文' }, { id: 'en', name: 'English' }];

const LANG_KEY = 'tabtown-lang';
const isLang = (value: unknown): value is Lang => value === 'zh' || value === 'en';

/** 浏览器偏好里先出现哪种就用哪种；都不认识时用英文 */
export const pickLang = (preferred: readonly string[]): Lang =>
  preferred.map((tag) => tag.toLowerCase().split('-')[0]).find(isLang) ?? 'en';

const savedLang = (): string | null => {
  try {
    return globalThis.localStorage?.getItem(LANG_KEY) ?? null;
  } catch {
    return null; // 禁用存储时按浏览器语言
  }
};

const detect = (): Lang => {
  // Worker 读不到本地设置，由页面写在它的名字末尾
  const fromHost = typeof document === 'undefined' ? String((globalThis as { name?: unknown }).name ?? '').split(':').pop() : null;
  const chosen = fromHost || savedLang();
  if (isLang(chosen)) return chosen;
  const { languages, language } = globalThis.navigator ?? {};
  return pickLang(languages?.length ? languages : [language ?? '']);
};

export const lang: Lang = detect();
/** 日期等本地化格式用的标签 */
export const LOCALE = lang === 'zh' ? 'zh-CN' : 'en';

const loadDictionary = async (): Promise<Readonly<Record<string, string>>> => {
  try {
    return (await import('./en')).EN;
  } catch (err) {
    console.warn('[i18n] 英文词典载入失败，改用中文原文', err);
    return {};
  }
};
/** 只有英文界面才下载词典 */
const dictionary = lang === 'en' ? await loadDictionary() : {};

export const fill = (template: string, args: readonly unknown[]): string =>
  template.replace(/\{(\d)\}/g, (whole, i: string) => (Number(i) < args.length ? String(args[Number(i)]) : whole));

export const t = (key: string, ...args: readonly unknown[]): string => {
  const text = Object.hasOwn(dictionary, key) ? dictionary[key]! : key;
  return args.length ? fill(text, args) : text;
};

export const saveLang = (next: Lang): void => {
  localStorage.setItem(LANG_KEY, next);
};

if (typeof document !== 'undefined') {
  document.documentElement.lang = LOCALE;
  document.querySelector('meta[name="description"]')?.setAttribute('content', t('由访客浏览器共同运行的 3D 小镇'));
}
