# Vertica for Rosetta Studio

Adds **Vertica** as a database connection: Vertica Enterprise or Eon mode, on premises or in the cloud, or the Vertica Community Edition in Docker.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **Vertica** | `vertica` | [`vertica-nodejs`](https://www.npmjs.com/package/vertica-nodejs) 1.1.4 (Vertica's own driver), pure JavaScript, bundled | [`dbt-vertica`](https://pypi.org/project/dbt-vertica/) (`vertica`), maintained by Vertica | `jdbc:vertica://host:5433/<database>` (Vertica JDBC driver) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its tables and views of every user schema in the Data tree, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.vertica-<version>.zip` from this repository's `dist/` folder, and switch it on. Studio can now connect: the driver is inside the extension, nothing else is needed for the SQL Editor, Notebooks and the Data tree.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core on Python (the v1 engine), then the adapter `dbt-vertica`.
3. **Connections → Add**, pick Vertica, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | Any node of the cluster. |
| Port | `5433` |  |
| Database | `VMart` | The database name (the Community Edition image creates `VMart`). |
| User / Password | `dbadmin` / empty | A new Community Edition database: `dbadmin` with no password. |
| TLS mode | `disable` | Vertica's TLS modes: `disable`, `require` (encrypted, certificate not checked), `verify-ca`, `verify-full`. |
| Schema | `public` | **List schemas** fills a picker with the database's schemas (system schemas left out). Unqualified names look here first, and dbt builds models here. |

The user name and password go to Studio's keystore, as with Studio's own connections, and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`. Saving the form also stores the database as `db-dbname-<name>` and the schema as `db-schema-<name>`.

## dbt

- `profiles.yml` is written from the connection:

  ```yaml
  type: vertica
  host: <host>
  port: 5433
  username: '{{ env_var("db-user-<name>") }}'
  password: '{{ env_var("db-password-<name>", "") }}'
  database: VMart
  schema: public
  ssl: false
  threads: 4
  ```

- The password reference has an empty default. Studio sets `db-password-<name>` before a dbt command only when a password is stored; without the default a user with no password would stop every dbt command with "Env var required but not provided".
- dbt-vertica takes TLS as one switch, `ssl`, which checks the server certificate against the computer's trusted certificates; any TLS mode other than `disable` turns it on. A server with a self-signed certificate needs `ssl_env_cafile` added to the profile by hand.
- dbt commands work on the **v1** (Python) engine only; the v2 (Rust) engine has no Vertica adapter.
- A dbt project that is cloned or imported with a `vertica` profile becomes a Vertica connection; the password is asked for.

## Rosetta layers

The Rosetta CLI gets `jdbc:vertica://<host>:<port>/<database>?TLSmode=<mode>&SearchPath=<schema>,public`, with the user and password as `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. It needs the Vertica JDBC driver (Maven `com.vertica.jdbc:vertica-jdbc`) in its drivers folder.

## How queries run

- One connection per connection setting, reused between statements and closed after five idle minutes or when the extension is switched off. **Test Connection** always opens a fresh connection. A connection the server drops is replaced on the next statement.
- When the connection opens, the schema becomes the session's search path (`SET SEARCH_PATH TO "<schema>", public`), so unqualified names find it first. A schema that does not exist yet (dbt creates it on the first run) keeps Vertica's default search path.
- Several statements in one run show the last result. Vertica answers an `INSERT` with an `OUTPUT` row that holds the number of rows written. A Vertica session is not in autocommit mode: end changes with `COMMIT`.
- Vertica's integers are all 64 bits: one beyond 2^53 comes back as text, so it is not rounded. `NUMERIC`, dates, times, timestamps and intervals come back as the text Vertica sends, without time zone shifts. Binary values are shown as `\x...` hex.
- Repeated column names get `_2`, `_3`.
- **Stop** reads the statement's id from `v_monitor.sessions` and sends `INTERRUPT_STATEMENT(<session>, <statement>)` from a second connection; the first one stays open.
- Notebooks cap a query with a wrapper (`SELECT * FROM (...) LIMIT n`) that loses an `ORDER BY` inside it. The extension puts the `LIMIT` on the query itself instead, so sorted results stay sorted.
- The Data tree reads `v_catalog.columns` and `v_catalog.view_columns` for every user schema, with primary keys (`v_catalog.primary_keys`), foreign keys (`v_catalog.foreign_keys`) and `IDENTITY` columns. Vertica keeps keys as metadata and enforces them only when they are declared `ENABLED`.

## Tested

Against Vertica Community Edition 24.1.0 (`molo17/vertica-ce`, Docker) with the user `dbadmin` and no password, from Node with the extension's own `main.js`:

- Test Connection; a closed port, an unknown user and an unknown database come back as clear errors.
- Queries: `INT` 9007199254740993 kept exact, `NUMERIC(10,2)`, `DATE`, `TIMESTAMPTZ`, `VARBINARY` as hex, repeated column names, unqualified names through the search path, several statements, an unknown table error.
- The notebook wrapper with `ORDER BY`: the rows come back in order.
- **Stop** ends a long `TIMESERIES` query after about 1.5 seconds ("Query cancelled"), and the connection keeps working.
- Data tree: tables with an `IDENTITY` key, a two-column primary key, two foreign keys and a view; the schema picker.
- dbt 1.12.8 with `dbt-vertica` 1.12.0: `dbt debug` and `dbt run` (a table and a view model) from the `profiles.yml` the extension writes.
- 28 unit tests with a stand-in driver.

Not tested yet: TLS, Eon mode, a multi-node cluster, the Rosetta CLI itself (only the JDBC URL's form was checked). The Community Edition image needs a file-handle limit of 32768 or more (`--ulimit nofile=65536:65536`).

## Logo

`assets/logo.png` is the Vertica wordmark on a white tile, so it shows on dark themes. It is OpenText's trademark and is used only to name the connection.

## Development

```
npm test                    # from this folder: node --test tests/*.test.js
npm run build:vendor        # rebuild vendor/vertica.js from .build/package.json (needs npm)
npm run pack -- vertica    # from the repository root: builds dist/rosetta-studio.vertica-<version>.zip
```

`vendor/vertica.js` is `vertica-nodejs` and its dependencies in one file, built with esbuild from the versions pinned in `.build/package-lock.json`. Their licenses are listed in `vendor/LICENSES.md`.
