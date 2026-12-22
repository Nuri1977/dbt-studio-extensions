# Inlet source: Amazon S3

An **Amazon S3** source for [Rosetta Inlet](../core): reads CSV, TSV, JSON lines and JSON files, gzip-compressed or not, under a prefix of an S3 bucket into any Inlet destination. Each group of files becomes one table.

It also reads S3-compatible stores given their endpoint: MinIO, Cloudflare R2, Wasabi, Backblaze B2, DigitalOcean Spaces and Google Cloud Storage's S3 mode. Requests are signed with AWS Signature Version 4, written in this extension with Node's crypto, so it needs no AWS SDK. The secret access key is kept in Studio's keystore.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-s3-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Amazon S3**, fill in the bucket and keys, and **Test** it.

## Settings

| Field | Default | Notes |
|---|---|---|
| Bucket | none | Required. |
| Folder (prefix) | the whole bucket | Only objects under it. Patterns are relative to it. |
| Region | `us-east-1` | The bucket's region. A wrong region is reported with the right one when the store says it. |
| Sign in with | Access key | An access key ID and secret (and a session token for temporary keys), or none for a public bucket. The key needs `s3:ListBucket` on the bucket and `s3:GetObject` on the objects. |
| Endpoint | Amazon S3 | For an S3-compatible store, its address. |
| Path-style addresses | off | The bucket in the path instead of the host name; MinIO and most self-hosted stores need it. Bucket names with dots use it on Amazon S3 too. |
| File groups, sampling | | As in the [SFTP source](../source-sftp#file-groups): a table name, a pattern, a format, CSV options and key columns per group. |
| Request timeout | 60 s | |

## Streams

The same as the SFTP source, because both read files through the Inlet core's files kit:

- Columns and their types come from the first rows of the newest files in each group; every row also has `_file_path` (`s3://bucket/key`), `_file_modified_at` and `_file_row`.
- **Incremental** reads the objects changed since the last sync, whole, oldest first, saving its place after each object. S3 keeps modified times to the second; objects that share one are each read once.
- With no group, each CSV, TSV, JSON lines or JSON object directly under the prefix is its own table.
- Listing goes through `ListObjectsV2` page by page. With no group pattern that reaches into sub-folders, only the objects directly under the prefix are listed.

## Tests

- `npm test`: request signing checked against both worked examples in Amazon's Signature Version 4 documentation for S3, addresses (virtual-hosted, path-style, dotted names, endpoints), paging through a recorded two-page listing, and S3 errors as plain sentences.
- `tests/live.js` (`npm run test:live` at the repository root): against a real S3 API. It writes test objects, checks the connection, refuses a wrong secret, discovers three groups (a CSV with a 64-bit id, gzip JSON lines, monthly CSV files two folders down), syncs 2,505 rows into a DuckDB warehouse, then reads only a new and a rewritten object on the next sync with dedup on the key, and nothing on the one after. Passed against a local S3-compatible server (moto 5.2) with signature checks on. **Not yet run against Amazon S3 itself.** Settings are in the file's header.
