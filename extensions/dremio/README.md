# Dremio for Rosetta Studio

Adds **Dremio** as a database connection: Dremio Software (self-managed, or the `dremio/dremio-oss` container) and Dremio Cloud.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **Dremio** | `dremio` | Dremio's REST API (`/api/v3/sql`), Node's own `http`/`https`, no driver | [`dbt-dremio`](https://pypi.org/project/dbt-dremio/) (`dremio`), maintained by Dremio | `jdbc:arrow-flight-sql://host:32010/` (Arrow Flight SQL JDBC) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its tables and views in the Data tree, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.dremio-<version>.zip` from this repository's `dist/` folder, and switch it on. Nothing else is needed for the SQL Editor, Notebooks and the Data tree.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core on Python (the v1 engine), then the adapter `dbt-dremio`.
3. **Connections → Add**, pick Dremio, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Dremio | Dremio Software | **Dremio Cloud** sets the API host, port 443, HTTPS and token sign-in. |
| Host / API host | `localhost` / `api.dremio.cloud` | `api.eu.dremio.cloud` for Dremio Cloud in Europe. |
| Port | `9047` | The REST API and web UI port (Software only). |
| Project ID | (Cloud only) | Project Settings → General in Dremio Cloud. |
| Use HTTPS | off (Software) | **Trust the server certificate** skips the certificate check (a self-signed certificate). |
| Sign in with | User name and password | Or **Personal access token** (always on Dremio Cloud), with an optional user name. |
| Default context | empty | The space, source or folder that unqualified names resolve in. **List spaces and sources** fills a picker. |
| Object storage source / path | `$scratch` / empty | Where dbt builds **tables**. |
| Space / Space folder | `@user` / empty | Where dbt builds **views**. `@user` is your home space. |
| Arrow Flight port (Advanced) | `32010` | Only for the Rosetta CLI's JDBC URL. |
| Spaces and sources shown in the Data tree (Advanced) | empty | Names separated by commas (their folders are included); empty shows everything. |

The user name, password and token go to Studio's keystore, as with Studio's own connections, and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`. Saving the form also stores the space as `db-dbname-<name>` and the space folder as `db-schema-<name>`.

## dbt

- `profiles.yml` is written from the connection (Dremio Software, user name and password):

  ```yaml
  type: dremio
  software_host: <host>
  port: 9047
  use_ssl: false
  user: '{{ env_var("db-user-<name>") }}'
  password: '{{ env_var("db-password-<name>", "") }}'
  object_storage_source: $scratch
  object_storage_path: no_schema
  dremio_space: '@user'
  dremio_space_folder: no_schema
  threads: 4
  ```

  `use_ssl` is always written, because dbt-dremio's own default is `true`. With a token, `pat: '{{ env_var("db-token-<name>") }}'` is written instead of `password` (dbt-dremio signs in with the password whenever the key is there, even empty). Dremio Cloud writes `cloud_host` and `cloud_project_id` instead of `software_host` and `port`. `no_schema` is dbt-dremio's word for "no folder"; an empty path or folder in the form writes it.
- dbt-dremio builds tables (`table`, `incremental`) in the object storage source, which must be writable (`$scratch`, or an Iceberg-capable source such as S3 or Nessie), and views in the space. Tables in `$scratch` are fine for trying things out but are not meant for production.
- The password reference has an empty default, because Studio sets `db-password-<name>` only when a password is stored.
- dbt commands work on the **v1** (Python) engine only. The v2 (Rust) engine has no Dremio adapter.
- A dbt project that is cloned or imported with a `dremio` profile becomes a Dremio connection; the password or token is asked for.

## Rosetta layers

The Rosetta CLI gets an **Arrow Flight SQL** JDBC URL: `jdbc:arrow-flight-sql://<host>:32010/?useEncryption=false` for Dremio Software (`true` with HTTPS, plus `disableCertificateVerification=true` when the certificate is trusted), and `jdbc:arrow-flight-sql://data.dremio.cloud:443/?useEncryption=true&catalog=<project id>` for Dremio Cloud. A token is passed as `token=${db-token-<name>}`; a user name and password as `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`; the default context as `schema=`. It needs the Arrow Flight SQL JDBC driver (Maven `org.apache.arrow:flight-sql-jdbc-driver`) in its drivers folder. Dremio's older `jdbc:dremio:direct=host:31010` driver is deprecated by Dremio and not used.

## How queries run

- The extension signs in once (`/apiv2/login`) and keeps the session token for the connection; an expired token is renewed on the next statement. A personal access token is sent as a bearer token.
- A statement is submitted as a job, polled until it finishes, and its rows are read 500 at a time. **At most 10,000 rows** are read per statement; Studio has no way yet to say a result was cut short.
- Several statements in one run show the last result. `CREATE`, `INSERT` and similar show Dremio's one-row summary.
- `BIGINT` and `DECIMAL` come back as the exact text Dremio sends (the extension reads the JSON without rounding numbers); lists, structs and maps as JSON text; binary values as `0x...` hex. Dremio renames repeated column names itself (`x`, `x0`).
- **Stop** cancels the job (`/api/v3/job/<id>/cancel`).
- Notebooks cap a query with a wrapper (`SELECT * FROM (...) LIMIT n`) that loses an `ORDER BY` inside it. The extension puts the `LIMIT` on the query itself instead, so sorted results stay sorted.
- The Data tree reads `INFORMATION_SCHEMA."TABLES"` and `"COLUMNS"`, leaving out `INFORMATION_SCHEMA`, `sys` and system tables. A table's schema is its dotted path (`demo.sales`). With a filter, only those spaces and sources and their folders are read.

## Tested

Against Dremio OSS 26.0.5 (the `dremio/dremio-oss` container) with a user name and password, from Node with the extension's own `main.js`:

- Test Connection; a wrong password ("Dremio refused the sign-in: Login failed"), a bad token, a closed port and HTTPS against an HTTP port come back as clear errors. An expired session token is renewed.
- Queries: `BIGINT` beyond 2^53 (`9007199254740993`), `DECIMAL(10,2)` (`10.50`), `DATE`, `VARBINARY`, lists, `NULL`, repeated column names, the default context, two statements in one run, `CREATE` / `DROP`, SQL errors.
- Paging: 1,200 rows read in three pages; 12,000 rows capped at 10,000.
- The notebook wrapper with `ORDER BY`: the rows come back in order.
- **Stop** cancels a running query after about half a second; the job shows as cancelled in Dremio.
- Data tree: a table in `$scratch` and views in a space, with their columns; the filter.
- The space and source picker (`dremio:list-containers`).
- dbt 1.12.8 with `dbt-dremio` 1.11.0: `dbt debug` and `dbt run` (a table and a view model, twice) from the `profiles.yml` the extension writes, with a space and folders set and with all defaults.

Not tested yet:

- Inside Studio itself (the form, the tile, the SQL Editor and Data tree screens).
- Personal access tokens against a live server (Dremio OSS has none), Dremio Cloud, HTTPS.
- The Rosetta CLI itself (only the JDBC URL's form was checked).

## Logo

`assets/logo.*` is the Dremio narwhal from the dremio/dremio-oss repository (Dremio's own UI icons). It is the project's trademark and is used only to name the connection.

## Development

```
npm test                 # from this folder: node --test tests/*.test.js
npm run pack -- dremio   # from the repository root: builds dist/rosetta-studio.dremio-<version>.zip
```

The extension has no dependencies. The tests run against a small fake Dremio REST server (`tests/fakeDremio.js`).
