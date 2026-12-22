# StarRocks for Rosetta Studio

Adds **StarRocks** as a database connection: a self-managed cluster, the `starrocks/allin1` container, or CelerData.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **StarRocks** | `starrocks` | [`mysql2`](https://www.npmjs.com/package/mysql2) 3.27 (MySQL protocol), pure JavaScript, bundled | [`dbt-starrocks`](https://pypi.org/project/dbt-starrocks/) (`starrocks`), maintained by StarRocks | `jdbc:mysql://host:9030/<database>` (MySQL Connector/J) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its tables, views and materialized views in the Data tree (with the key columns of primary key and unique key tables), writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.starrocks-<version>.zip` from this repository's `dist/` folder, and switch it on. Studio can now connect: the driver is inside the extension, nothing else is needed for the SQL Editor, Notebooks and the Data tree.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core on Python (the v1 engine), then the adapter `dbt-starrocks`.
3. **Connections → Add**, pick StarRocks, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | The FE (frontend) node. |
| Port | `9030` | The FE **query** port (MySQL protocol), not the HTTP port 8030. |
| User / Password | `root` / empty | A new cluster has `root` with no password. |
| Catalog | `default_catalog` | StarRocks' own tables. An external catalog (Hive, Iceberg, Hudi, Delta Lake, JDBC, ...) by its name. |
| Database | (required) | **List databases** fills a picker with the catalog's databases (system databases left out). StarRocks has no schemas inside a database: dbt builds models in this database. |
| Use TLS | off | Encrypts the connection and checks the server certificate. **Trust the server certificate** skips the check (a self-signed certificate). |

The user name and password go to Studio's keystore, as with Studio's own connections, and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`. Saving the form also stores the database as `db-dbname-<name>` and `db-schema-<name>`.

## dbt

- `profiles.yml` is written from the connection:

  ```yaml
  type: starrocks
  host: <host>
  port: 9030
  username: '{{ env_var("db-user-<name>") }}'
  password: '{{ env_var("db-password-<name>", "") }}'
  catalog: default_catalog
  schema: <database>
  threads: 4
  ```

  With **Use TLS** on and the certificate checked, `ssl_verify_cert: true` and `ssl_verify_identity: true` are added. dbt-starrocks connects as `<catalog>.<schema>` and creates the database when it is missing.
- The password reference has an empty default. Studio sets `db-password-<name>` before a dbt command only when a password is stored, and a local cluster's `root` has none; without the default every dbt command stops with "Env var required but not provided".
- dbt commands work on the **v1** (Python) engine only. The v2 (Rust) engine has no StarRocks adapter, and Studio says so before a command runs.
- A dbt project that is cloned or imported with a `starrocks` profile becomes a StarRocks connection; the password is asked for.

## Rosetta layers

The Rosetta CLI gets `jdbc:mysql://<host>:<port>/<database>?sslMode=DISABLED` (or `REQUIRED` / `VERIFY_IDENTITY` with TLS), with the user and password as `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. For an external catalog the database part is `<catalog>.<database>`, the form StarRocks documents for MySQL clients. It needs the MySQL JDBC driver (Maven `com.mysql:mysql-connector-j`) in its drivers folder.

## How queries run

- One connection per connection setting, reused between statements and closed after five idle minutes or when the extension is switched off. **Test Connection** always opens a fresh connection. A connection the server drops is replaced on the next statement.
- Several statements in one run show the last result. A statement without rows shows the number of rows it changed.
- Dates, datetimes, `DECIMAL`, `BIGINT` and `LARGEINT` come back as the text StarRocks sends: nothing is shifted into the computer's time zone or rounded. Binary values are shown as `0x...` hex.
- Repeated column names get `_2`, `_3`; a column with no name is shown as `column1`, `column2`, ...
- **Stop** sends `KILL QUERY <connection id>` from a second connection; the first one stays open.
- Notebooks cap a query with a wrapper (`SELECT * FROM (...) LIMIT n`) that loses an `ORDER BY` inside it. The extension puts the `LIMIT` on the query itself instead, so sorted results stay sorted.
- The Data tree reads `information_schema` of the connection's catalog: every user database in `default_catalog`, only the connection's database in an external catalog (listing every table of a large metastore can take minutes). Tables of the primary key and unique key models show their key columns as the primary key; duplicate and aggregate keys only sort the data and are not shown as keys.

## Tested

Against StarRocks 3.3.9 (the `starrocks/allin1-ubuntu:3.3.9` container) with `root` and no password, from Node with the extension's own `main.js`:

- Test Connection; a wrong password ("Access denied for user 'root'") and a closed port come back as clear errors.
- Queries: `BIGINT` beyond 2^53 (`9007199254740993`), `DECIMAL(10,2)`, `DATE`, `DATETIME`, `NULL`, repeated column names, two statements in one run, `INSERT` with its row count, a SQL error.
- The notebook wrapper with `ORDER BY amount DESC`: the rows come back in order.
- **Stop** cancels a running `SELECT SLEEP(10)` after about two seconds, and the connection keeps working.
- Data tree: a duplicate key table, a primary key table (key shown), a view and an asynchronous materialized view (shown as a view).
- The database picker (`starrocks:list-databases`).
- dbt 1.12.8 with `dbt-starrocks` 1.12.3: `dbt debug` and `dbt run` (a table and a view model, twice) from the `profiles.yml` the extension writes, with only `db-user-<name>` set, as Studio does for a user without a password.

Not tested yet:

- Inside Studio itself (the form, the tile, the SQL Editor and Data tree screens).
- TLS (the test cluster has no TLS listener), external catalogs, CelerData.
- The Rosetta CLI itself (only the JDBC URL's form was checked).

## Logo

`assets/logo.*` is the StarRocks mark from the StarRocks/starrocks repository (its documentation site). It is the project's trademark and is used only to name the connection.

## Development

```
npm test                 # from this folder: node --test tests/*.test.js
npm run build:vendor     # rebuild vendor/mysql2.js from .build/package.json (needs npm)
npm run pack -- starrocks   # from the repository root: builds dist/rosetta-studio.starrocks-<version>.zip
```

`vendor/mysql2.js` is `mysql2` and its dependencies in one file, built with esbuild from the versions pinned in `.build/package-lock.json`. Their licenses are listed in `vendor/LICENSES.md`.
