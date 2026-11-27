import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';

/** Where attachment bytes live. Rows keep only a `storage_key`, so another backend (S3-compatible) can be added later without a schema change. */
export interface Storage {
  put(key: string, data: Buffer): Promise<void>;
  get(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
}

export function localStorage(root: string): Storage {
  const base = resolve(root);
  const path = (key: string) => {
    const p = resolve(base, key);
    if (!p.startsWith(base + sep)) throw new Error('Invalid storage key');
    return p;
  };
  return {
    async put(key, data) { const p = path(key); await mkdir(dirname(p), { recursive: true }); await writeFile(p, data, { flag: 'wx', mode: 0o600 }); },
    get: (key) => readFile(path(key)),
    remove: (key) => rm(path(key), { force: true }),
  };
}
