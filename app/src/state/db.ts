// The app's IndexedDB database: projects, and the CAD models they refer to.

const DB = 'toolbox-calculations';
export type StoreName = 'projects' | 'models';

let opened: Promise<IDBDatabase> | null = null;
export function openDb(): Promise<IDBDatabase> {
  opened ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 2);
    req.onupgradeneeded = () => {
      for (const name of ['projects', 'models']) if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  opened.catch(() => { opened = null; });
  return opened;
}

export async function dbRequest<T>(store: StoreName, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await openDb();
  return new Promise<T>((resolve, reject) => {
    const req = run(d.transaction(store, mode).objectStore(store));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
