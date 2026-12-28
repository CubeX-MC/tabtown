import { t } from '../i18n';
// 极简 IndexedDB 键值存取，主线程与 Worker 共用。

const DB_NAME = 'symbiotic-town';
const STORE = 'kv';

let dbPromise: Promise<IDBDatabase> | null = null;

const openDb = (): Promise<IDBDatabase> => {
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error(t('无法打开 IndexedDB')));
  }).catch((err: unknown) => {
    dbPromise = null; // 允许下次重试
    throw err;
  });
  return dbPromise;
};

const run = async <T>(mode: IDBTransactionMode, op: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = op(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error ?? new Error(t('IndexedDB 事务失败')));
    tx.onabort = () => reject(tx.error ?? new Error(t('IndexedDB 事务中止')));
  });
};

export const kvGet = <T>(key: string): Promise<T | undefined> =>
  run('readonly', (s) => s.get(key) as IDBRequest<T | undefined>);

export const kvSet = (key: string, value: unknown): Promise<IDBValidKey> =>
  run('readwrite', (s) => s.put(value, key));

export const kvDelete = (key: string): Promise<undefined> => run('readwrite', (s) => s.delete(key));
