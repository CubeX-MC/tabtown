/**
 * 被接管的旧标签页是只读观察者。这里默认拦下全部客户端方法，只放行白名单，
 * 以后新增的操作不用再记得登记。
 */
type AnyFunction = (...args: unknown[]) => unknown;

export interface ReadOnlyGuardOptions {
  /** 只读查询、本机显示和生命周期方法 */
  allowed: ReadonlySet<string>;
  isWritable: () => boolean;
  deniedText: () => string;
  /** 返回值不是“错误文案或 null”的方法，在这里给出对应形状 */
  deniedResults?: Readonly<Record<string, (error: string) => unknown>>;
}

export const guardReadOnly = (api: object, opts: ReadOnlyGuardOptions): void => {
  const target = api as Record<string, unknown>;
  for (const [name, value] of Object.entries(api)) {
    if (typeof value !== 'function' || opts.allowed.has(name)) continue;
    const original = value as AnyFunction;
    const isAsync = original.constructor.name === 'AsyncFunction';
    target[name] = (...args: unknown[]) => {
      if (opts.isWritable()) return original(...args);
      const error = opts.deniedText();
      const result = opts.deniedResults?.[name]?.(error) ?? error;
      return isAsync ? Promise.resolve(result) : result;
    };
  }
};
