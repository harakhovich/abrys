import type { FileStore } from '@abrys/core';
import { APP_ID } from '../brand';

export const memoryFiles = (): FileStore => {
  const files = new Map<string, Uint8Array>();
  return {
    async write(sha, bytes) {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      files.set(sha, copy);
    },
    async read(sha) {
      return files.get(sha) ?? null;
    },
    async remove(sha) {
      files.delete(sha);
    },
    async exists(sha) {
      return files.has(sha);
    },
  };
};

/** Browser artifacts must survive reload and be readable in a separate viewer tab. */
export function browserFiles(): FileStore & { clear(): Promise<void> } {
  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(`${APP_ID}-files`, 1);
    request.onupgradeneeded = () => { request.result.createObjectStore('blobs'); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const run = async <T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const db = await opening;
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('blobs', mode);
      const request = action(transaction.objectStore('blobs'));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  };
  return {
    async write(key, bytes) { await run('readwrite', (store) => store.put(new Uint8Array(bytes), key)); },
    async read(key) { return (await run<Uint8Array | undefined>('readonly', (store) => store.get(key))) ?? null; },
    async exists(key) { return Boolean(await run('readonly', (store) => store.count(key))); },
    async remove(key) { await run('readwrite', (store) => store.delete(key)); },
    async clear() { await run('readwrite', (store) => store.clear()); },
  };
}

export async function clearTauriFiles() {
  const { exists, remove } = await import('@tauri-apps/plugin-fs');
  const { BaseDirectory } = await import('@tauri-apps/api/path');
  const baseDir = BaseDirectory.AppData;
  if (await exists('blobs', { baseDir })) await remove('blobs', { baseDir, recursive: true });
}

export const tauriFiles: FileStore = {
  async write(sha, bytes) {
    const { writeFile, mkdir } = await import('@tauri-apps/plugin-fs');
    const { BaseDirectory } = await import('@tauri-apps/api/path');
    await mkdir('blobs', { baseDir: BaseDirectory.AppData, recursive: true });
    await writeFile(`blobs/${sha}`, bytes, { baseDir: BaseDirectory.AppData });
  },
  async read(sha) {
    const { readFile } = await import('@tauri-apps/plugin-fs');
    const { BaseDirectory } = await import('@tauri-apps/api/path');
    try {
      return await readFile(`blobs/${sha}`, { baseDir: BaseDirectory.AppData });
    } catch {
      return null;
    }
  },
  async remove(sha) {
    const { remove } = await import('@tauri-apps/plugin-fs');
    const { BaseDirectory } = await import('@tauri-apps/api/path');
    await remove(`blobs/${sha}`, { baseDir: BaseDirectory.AppData });
  },
  async exists(sha) {
    const { exists } = await import('@tauri-apps/plugin-fs');
    const { BaseDirectory } = await import('@tauri-apps/api/path');
    return exists(`blobs/${sha}`, { baseDir: BaseDirectory.AppData });
  },
};
