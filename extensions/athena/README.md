# Amazon Athena for Rosetta Studio

Adds **Amazon Athena** as a database connection: SQL over data in S3, described by the AWS Glue Data Catalog.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **Amazon Athena** | `athena` | The Athena API (StartQueryExecution, GetQueryResults, ...), signed with AWS Signature Version 4 by Node's own `crypto` and `https` (no AWS SDK to bundle) | [`dbt-athena-community`](https://pypi.org/project/dbt-athena-community/) (`athena`), maintained by dbt Labs | `jdbc:athena://Region=..;WorkGroup=..;Catalog=..;Database=..` (Athena JDBC driver 3) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its tables and views in the Data tree, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

Every Athena query is billed by the data it scans.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.athena-<version>.zip` from this repository's `dist/` folder, and switch it on.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core on Python (the v1 engine), then the adapter `dbt-athena-community`.
3. **Connections → Add**, pick Amazon Athena, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Region | `us-east-1` | Where the data and the Glue catalog are. |
| Workgroup | `primary` | |
| Query result location | empty | An S3 path such as `s3://my-bucket/athena-results/`. Empty: the workgroup's own location (Athena refuses the query if the workgroup has none). |
| Sign in with | Access keys | **Access keys** (an access key ID and secret, kept in Studio's keystore), an **AWS profile** with static keys in `~/.aws/credentials`, or the **environment** (`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`). SSO and role profiles are not supported yet. |
| Data catalog | `AwsDataCatalog` | The Glue Data Catalog, or another registered catalog. |
| Database | `default` | A Glue database. **List databases** fills a picker. Queries run here, and dbt builds models here. |
| Endpoint | empty | Only for a VPC endpoint or a local stand-in. |

The login needs `athena:StartQueryExecution`, `GetQueryExecution`, `GetQueryResults`, `StopQueryExecution`, `ListDataCatalogs` and `ListDatabases`, Glue read access, and S3 access to the data and to the result location.

## dbt

- `profiles.yml` is written from the connection: `type: athena`, `region_name`, `database` (the catalog, `awsdatacatalog`), `schema` (the Glue database), `work_group`, `s3_staging_dir` when set, and `aws_access_key_id` / `aws_secret_access_key` as `env_var` references to the keystore (or `aws_profile_name`), plus `endpoint_url` when set.
- dbt-athena also uses Glue and S3 directly (to look up and create tables), so `dbt run` needs a real AWS account; set `s3_data_dir` in the profile if the workgroup has no data location.
- dbt commands work on the **v1** (Python) engine only.

## Rosetta layers

`jdbc:athena://Region=<region>;WorkGroup=<wg>;Catalog=<catalog>;Database=<db>;OutputLocation=<s3 path>`. With access keys, the user and password (`${db-user-<name>}`, `${db-password-<name>}` in `main.conf`) are the driver's aliases for the access key ID and secret. A profile adds `CredentialsProvider=ProfileCredentials;ProfileName=<name>`, the environment `CredentialsProvider=DefaultChain`. It needs the Athena JDBC driver 3 in the Rosetta drivers folder.

## How queries run

- A statement is started with `StartQueryExecution` (catalog, database, workgroup, result location), Studio waits with `GetQueryExecution` (100 ms, doubling to 1 s), then reads every page of `GetQueryResults`. Statements of a run go one after another; the last result is shown.
- Athena sends every value as text: integers that fit become numbers, `bigint` beyond 2^53 and `decimal` stay text, booleans become true/false. The header row Athena puts first in a SELECT's results is dropped.
- **Stop** sends `StopQueryExecution` and stops waiting.
- Notebooks: Studio's row cap is put on the query itself, so an `ORDER BY` keeps its order.
- The Data tree reads `information_schema.columns` and `tables` for the connection's database only (a whole-catalog read can be slow and scans Glue). Athena has no primary or foreign keys.
- Errors are put in words: a refused key, a missing permission, a missing result location.
- The extension calls Athena's JSON API with the `X-Amz-Target` header, the form AWS SDKs have long used. (Newer AWS SDKs call Athena's REST form; both reach the same service.)

## Tested

No AWS account was used: the owner asked not to create cloud accounts. What was tested:

- **Signing**: the Signature V4 the extension makes matches botocore 1.45's (the AWS SDK for Python) byte for byte, with and without a session token (unit test).
- **A local stand-in** (`scripts/live/athena-trino-shim.cjs`): the Athena API answered on 127.0.0.1:4599, with the SQL run on a local Trino 484 (Athena engine 3 is Trino-based). Through it, 10 of 10 live tests pass: Test Connection, a typed query (`bigint` 9007199254740993 exact, `decimal`, `date`), the notebook wrapper, a clear error, the Data tree, both pickers, **Stop** on a long query, and `dbt debug` with `dbt-athena-community` 1.11.3 using the profile the extension writes.
- 22 unit tests against a stand-in API.

What the stand-in does **not** cover, and needs a real AWS account to check: whether AWS accepts the keys and signature, IAM permissions, S3 result files and their cost, the Glue Data Catalog (and so `dbt run`, which fails on the stand-in at Glue's `GetDatabases`), Athena's own SQL differences from Trino, workgroup limits, and the Rosetta CLI with the Athena JDBC driver.

## Logo

`assets/logo.svg` is a plain "AT" lettermark drawn for this extension, not AWS's Athena icon.

## Development

```
npm test                  # from this folder: node --test tests/*.test.js
npm run pack -- athena    # from the repository root: builds dist/rosetta-studio.athena-<version>.zip
```
