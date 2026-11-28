import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import type { Config } from '../config.js';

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
    async put(key, data) {
      const p = path(key);
      await mkdir(dirname(p), { recursive: true });
      await writeFile(p, data, { flag: 'wx', mode: 0o600 });
    },
    get: (key) => readFile(path(key)),
    remove: (key) => rm(path(key), { force: true }),
  };
}

/** Minimal send surface so tests can stub the client without a server. */
export type S3Like = Pick<S3Client, 'send'>;

/** S3-compatible object storage (Garage, MinIO, Cloudflare R2, Backblaze B2, AWS S3). */
export function s3Storage(client: S3Like, bucket: string): Storage {
  return {
    put: (key, data) =>
      client
        .send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: data }))
        .then(() => undefined),
    async get(key) {
      const r = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      if (!r.Body) throw new Error(`Empty response for ${key}`);
      return Buffer.from(await r.Body.transformToByteArray());
    },
    remove: (key) =>
      client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key })).then(() => undefined),
  };
}

/** Pick the attachment backend from env. local disk is the default; s3 needs only endpoint/bucket/keys/region. */
export function createStorage(config: Config): Storage {
  if (config.STORAGE_DRIVER === 's3') {
    const client = new S3Client({
      endpoint: config.S3_ENDPOINT!,
      region: config.S3_REGION,
      forcePathStyle: config.S3_FORCE_PATH_STYLE,
      credentials: {
        accessKeyId: config.S3_ACCESS_KEY_ID!,
        secretAccessKey: config.S3_SECRET_ACCESS_KEY!,
      },
    });
    return s3Storage(client, config.S3_BUCKET!);
  }
  return localStorage(config.ATTACHMENTS_DIR);
}
