# Percona Server for MySQL for Rosetta Studio

Adds **Percona Server for MySQL** as a database connection: a self-managed Percona Server 8.0 or 8.4, the `percona/percona-server` Docker image, or a server run by Percona Operator for MySQL.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **Percona Server for MySQL** | `percona` | [`mysql2`](https://www.npmjs.com/package/mysql2) 3.27, pure JavaScript, bundled | [`dbt-mysql`](https://pypi.org/project/dbt-mysql/) (`mysql`), community-maintained | `jdbc:mysql://host:3306/<database>` (MySQL Connector/J) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its tables and views of every user database in the Data tree, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

What it adds for Percona Server in particular:

- **Check server** on the form: the release, and which Percona Server features are on: the thread pool (and its size), user statistics (`userstat`), the audit log (plugin, policy, where it writes), data masking, the keyring, the MyRocks engine, Performance Schema, and the number of compression dictionaries. A part the login has no privilege to read says "could not read" instead of guessing.
- **Data tree marks**: columns of a MyRocks table carry `engine: MyRocks`, columns of a table encrypted at rest (`ENCRYPTION='Y'`) carry `encrypted: true`, and compressed columns (`COLUMN_FORMAT COMPRESSED`) carry `compressed: true` with their `compression_dictionary` when they use one.
- **SQL assistant notes** for Percona-only SQL: `SHOW USER_STATISTICS`, `SHOW TABLE_STATISTICS`, `SHOW INDEX_STATISTICS`, `SHOW CLIENT_STATISTICS`, `SHOW THREAD_STATISTICS` when `userstat` is on; the data masking functions (`mask_inner`, `mask_outer`, `mask_pan`, `mask_ssn`, `mask_iban`, `gen_rnd_email`, `gen_range` ...); compressed columns and `CREATE COMPRESSION_DICTIONARY`; `ENGINE=ROCKSDB`; `ENCRYPTION='Y'`; `LOCK TABLES FOR BACKUP`.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.percona-<version>.zip` from this repository's `dist/` folder, and switch it on. Studio can now connect: the driver is inside the extension, nothing else is needed for the SQL Editor, Notebooks and the Data tree.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core **1.7** on Python (the v1 engine), then the adapter `dbt-mysql` (1.7.0). dbt-mysql has no release for newer dbt Core, so it needs its own dbt Core 1.7 environment.
3. **Connections → Add**, pick Percona Server for MySQL, fill in the form and press **Test Connection**, then **Check server**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` |  |
| Port | `3306` |  |
| User / Password | `root` / empty | A user that signs in with `caching_sha2_password` (the default of Percona Server 8) or `mysql_native_password`. The driver cannot use the PAM, LDAP, Kerberos or FIDO plugins; the error says so. |
| Database | empty | **List databases** fills a picker with the server's databases (system databases left out). dbt builds models in this database. |
| Use TLS | Off | Percona Server makes its own self-signed certificate on first start: tick **Trust the server certificate** for it. |
| Allow public key retrieval | Off | Shown without TLS. `caching_sha2_password` needs TLS or the server's RSA public key the first time a user signs in after a server start; this asks the server for that key. Without either, the test says which box to tick. |

The user name and password go to Studio's keystore, as with Studio's own connections, and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`. Saving the form also stores the database as `db-dbname-<name>` and `db-schema-<name>`.

## dbt

- `profiles.yml` is written from the connection:

  ```yaml
  type: mysql
  server: <host>
  port: 3306
  username: '{{ env_var("db-user-<name>") }}'
  password: '{{ env_var("db-password-<name>", "") }}'
  schema: <database>
  ssl_disabled: true
  threads: 4
  ```

- Percona Server is a drop-in MySQL, so the adapter is `dbt-mysql` with `type: mysql`. There is no separate Percona adapter. In dbt a database is a schema.
- The password reference has an empty default. Studio sets `db-password-<name>` before a dbt command only when a password is stored.
- dbt-mysql 1.7.0 requires dbt Core 1.7 (`dbt-core~=1.7.0`). dbt commands work on the **v1** (Python) engine only.
- A dbt project that is cloned or imported with a `mysql` profile can be added as a Percona Server connection; the password is asked for.

## Rosetta layers

The Rosetta CLI gets `jdbc:mysql://<host>:<port>/<database>?sslMode=<DISABLED|REQUIRED|VERIFY_IDENTITY>` (plus `&allowPublicKeyRetrieval=true` when that box is ticked), with the user and password as `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. It needs MySQL Connector/J (Maven `com.mysql:mysql-connector-j`) in its drivers folder.

## How queries run

- One connection per connection setting, reused between statements and closed after five idle minutes or when the extension is switched off. **Test Connection** and **Check server** open their own connection.
- Several statements in one run show the last result. A statement without rows shows the number of rows it changed.
- Dates, `DATETIME`, `TIMESTAMP`, `DECIMAL` and `BIGINT` come back as the text the server sends: nothing is shifted into the computer's time zone or rounded. Binary values are shown as `0x...` hex.
- Repeated column names get `_2`, `_3`.
- **Stop** sends `KILL QUERY <connection id>` from a second connection; the first one stays open. It works with the thread pool on.
- Notebooks cap a query with a wrapper (`SELECT * FROM (...) LIMIT n`) that loses an `ORDER BY` inside it. The extension puts the `LIMIT` on the query itself instead, so sorted results stay sorted.
- The Data tree reads `information_schema` for every user database: tables and views, primary keys, foreign keys and `AUTO_INCREMENT` columns. Compressed columns are read from `information_schema.INNODB_COLUMNS`, which needs the `PROCESS` privilege; without it only compressed columns that use a compression dictionary are marked (from `COMPRESSION_DICTIONARY_TABLES`).

## Check server, privileges

Check server reads `SHOW GLOBAL VARIABLES`, `information_schema.PLUGINS`, `information_schema.ENGINES`, `information_schema.COMPRESSION_DICTIONARY`, `performance_schema.user_defined_functions` and `performance_schema.keyring_component_status`. A user without a grant on `performance_schema` still sees the data masking functions (Check server calls `mask_inner` on a constant to find out), but the keyring component then reads as "could not read".

## Tested

Against Percona Server 8.0.46-37 (`percona/percona-server:8.0`, Docker) with the thread pool (`--thread-handling=pool-of-threads`), `--userstat=ON`, the `audit_log` plugin, the `component_masking_functions` component, the MyRocks plugin (`ha_rocksdb.so`) and the `component_keyring_file` keyring, from Node with the extension's own `main.js`:

- Test Connection over TLS (trusting the server's own certificate) and without TLS with public key retrieval; a new user without either gets the message that names both boxes.
- Queries: `BIGINT` 9007199254740993 kept exact, `DECIMAL` and `DATE` as text, a view, an unknown table error, the notebook wrapper with `ORDER BY`.
- **Stop** ends a running `SLEEP(20)` with the thread pool on, and the connection keeps working.
- Check server as `root` (every part) and as a user with only `SELECT` on one database (masking found by calling it, keyring "could not read").
- Data tree: a compressed `TEXT` column, a compressed column with a compression dictionary, a MyRocks table, an encrypted table; the database picker.
- `mask_inner` and `mask_pan` in the SQL editor, `SHOW USER_STATISTICS`.
- dbt-core 1.7.20 with `dbt-mysql` 1.7.0 (`type: mysql`): `dbt debug`, `dbt run` (a view and a table model) and `dbt test` (4 tests) from the `profiles.yml` the extension writes, without TLS.
- 31 unit tests with a stand-in driver.

Not tested yet: Percona Server 8.4, Percona Operator for MySQL, the `audit_log_filter` plugin and the older `data_masking` plugin (both are recognised by name only), keyring plugins other than `component_keyring_file`, a certificate checked against a CA, and the Rosetta CLI itself (only the JDBC URL's form was checked). No public Percona Server that needs no sign-up was found.

## Logo

`assets/logo.svg` is a plain database tile with the letters PS, drawn for this extension. It is not Percona's logo.

## Development

```
npm test                    # from this folder: node --test tests/*.test.js
npm run build:vendor        # rebuild vendor/mysql2.js from .build/package.json (needs npm)
npm run pack -- percona     # from the repository root: builds dist/rosetta-studio.percona-<version>.zip
```

`vendor/mysql2.js` is `mysql2` and its dependencies in one file, built with esbuild from the versions pinned in `.build/package-lock.json`. Their licenses are listed in `vendor/LICENSES.md`.
