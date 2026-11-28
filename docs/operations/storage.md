# Attachment storage

Attachment bytes live behind a `Storage` interface; the database keeps only a `storage_key` per
attachment, so the backend is chosen purely by environment variables and can be changed later
without code changes or a schema migration.

## Local disk (default)

```
STORAGE_DRIVER=local
ATTACHMENTS_DIR=./data/attachments   # /data/attachments in the compose app service
```

Files are written mode 0600 under `ATTACHMENTS_DIR`. Back the directory up with the rest of your
data; the nightly database backup does not include it.

## S3-compatible object storage

```
STORAGE_DRIVER=s3
S3_ENDPOINT=https://...        # required
S3_BUCKET=...                  # required
S3_ACCESS_KEY_ID=...           # required
S3_SECRET_ACCESS_KEY=...       # required
S3_REGION=garage               # provider-dependent, see below
S3_FORCE_PATH_STYLE=true       # false for virtual-hosted-style providers
```

### Garage via the compose profile

The compose file ships an optional single-node
[Garage](https://garagehq.deuxfleurs.fr/) service:

```
# .env
STORAGE_DRIVER=s3
S3_ENDPOINT=http://garage:3900
S3_REGION=garage
S3_BUCKET=ledger-attachments
S3_ACCESS_KEY_ID=GK...            # you choose it; starts with GK
S3_SECRET_ACCESS_KEY=...          # openssl rand -hex 32
GARAGE_RPC_SECRET=...             # openssl rand -hex 32
```

```
docker compose --profile s3 up -d
```

On first start Garage configures itself as a single-node cluster and creates the bucket and the
access key from those env values. Its data persists in the `garage-meta` and `garage-data`
volumes. The app reaches it over the compose network at `http://garage:3900`; port 3900 is also
published (as `S3_PORT`) if you want to reach it from the host.

### Swapping providers

The same `S3_*` variables point the app at any S3-compatible service; no code change:

| Provider                 | S3_ENDPOINT                                    | S3_REGION                         | S3_FORCE_PATH_STYLE |
| ------------------------ | ---------------------------------------------- | --------------------------------- | ------------------- |
| Garage (compose profile) | `http://garage:3900`                           | `garage`                          | `true`              |
| MinIO                    | `http://minio:9000`                            | anything, e.g. `garage`           | `true`              |
| Cloudflare R2            | `https://<accountid>.r2.cloudflarestorage.com` | `auto`                            | `false`             |
| Backblaze B2             | `https://s3.<region>.backblazeb2.com`          | the B2 region, e.g. `us-west-004` | `false`             |
| AWS S3                   | omit (or `https://s3.<region>.amazonaws.com`)  | the AWS region                    | `false`             |

Create the bucket and credentials at the provider, set the variables, restart the app.

### Moving between backends

Existing attachments are not migrated automatically: `storage_key` values are looked up on the
currently configured backend. To move, copy the objects from the old backend to the new one under
the same keys (for Garage/MinIO, `aws s3 sync --endpoint-url ...`), then switch `STORAGE_DRIVER`.
