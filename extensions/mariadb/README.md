# MariaDB for Rosetta Studio

Adds **MariaDB** as a database connection: MariaDB Server, MariaDB SkySQL or the `mariadb` Docker image.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **MariaDB** | `mariadb` | [`mysql2`](https://www.npmjs.com/package/mysql2) 3.27, pure JavaScript, bundled | [`dbt-mysql`](https://pypi.org/project/dbt-mysql/) (`mariadb`), community-maintained | `jdbc:mariadb://host:3306/<database>` (MariaDB Connector/J) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its tables and views of every user database in the Data tree, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.mariadb-<version>.zip` from this repository's `dist/` folder, and switch it on. Studio can now connect: the driver is inside the extension, nothing else is needed for the SQL Editor, Notebooks and the Data tree.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core **1.7** on Python (the v1 engine), then the adapter `dbt-mysql` (1.7.0). dbt-mysql has no release for newer dbt Core, so it needs its own dbt Core 1.7 environment.
3. **Connections → Add**, pick MariaDB, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` |  |
| Port | `3306` |  |
| User / Password | `root` / empty | A user that logs in with the `mysql_native_password` or `caching_sha2_password` plugin. The driver cannot use `ed25519` or `parsec`; the error says so. |
| Database | empty | **List databases** fills a picker with the server's databases (system databases left out). dbt builds models in this database. |
| Use TLS | Off | **Trust the server certificate** accepts a self-signed certificate without checking it. |

The user name and password go to Studio's keystore, as with Studio's own connections, and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`. Saving the form also stores the database as `db-dbname-<name>` and `db-schema-<name>`.

## dbt

- `profiles.yml` is written from the connection:

  ```yaml
  type: mariadb
  server: <host>
  port: 3306
  username: '{{ env_var("db-user-<name>") }}'
  password: '{{ env_var("db-password-<name>", "") }}'
  schema: <database>
  ssl_disabled: true
  threads: 4
  ```

- The password reference has an empty default. Studio sets `db-password-<name>` before a dbt command only when a password is stored; without the default a user with no password would stop every dbt command with "Env var required but not provided".
- `dbt-mysql` brings three adapters (`mysql`, `mysql5`, `mariadb`); `mariadb` is the one for MariaDB. There is no separate dbt-mariadb package. In dbt a MariaDB database is a schema.
- dbt-mysql 1.7.0 requires dbt Core 1.7 (`dbt-core~=1.7.0`) and does not install next to newer dbt Core. dbt commands work on the **v1** (Python) engine only.
- A dbt project that is cloned or imported with a `mariadb` profile becomes a MariaDB connection; the password is asked for.

## Rosetta layers

The Rosetta CLI gets `jdbc:mariadb://<host>:<port>/<database>?sslMode=<disable|trust|verify-full>`, with the user and password as `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. It needs MariaDB Connector/J (Maven `org.mariadb.jdbc:mariadb-java-client`) in its drivers folder.

## How queries run

- One connection per connection setting, reused between statements and closed after five idle minutes or when the extension is switched off. **Test Connection** always opens a fresh connection.
- Several statements in one run show the last result. A statement without rows shows the number of rows it changed.
- Dates, `DATETIME`, `TIMESTAMP`, `DECIMAL` and `BIGINT` come back as the text MariaDB sends: nothing is shifted into the computer's time zone or rounded. Binary values are shown as `0x...` hex.
- Repeated column names get `_2`, `_3`.
- **Stop** sends `KILL QUERY <connection id>` from a second connection; the first one stays open.
- Notebooks cap a query with a wrapper (`SELECT * FROM (...) LIMIT n`) that loses an `ORDER BY` inside it. The extension puts the `LIMIT` on the query itself instead, so sorted results stay sorted.
- The Data tree reads `information_schema` for every user database: tables and views, primary keys, foreign keys and `AUTO_INCREMENT` columns.

## Tested

Against MariaDB 11.8.10 (`mariadb`, Docker), from Node with the extension's own `main.js`:

- Test Connection; a wrong password ("Access denied ...") and a closed port come back as clear errors.
- Queries: `BIGINT` 9007199254740993 kept exact, `DECIMAL` and `DATETIME` as text, repeated column names, `0xFF` binary, `CREATE TABLE`, `INSERT`, an unknown table error.
- The notebook wrapper with `ORDER BY`: the rows come back in order.
- **Stop** ends a running `SLEEP` after about a second, and the connection keeps working.
- Data tree: tables with primary keys, a foreign key, an `AUTO_INCREMENT` column and a view; the database picker.
- dbt-core 1.7.20 with `dbt-mysql` 1.7.0 (`type: mariadb`): `dbt debug` and `dbt run` (a table and a view model) from the `profiles.yml` the extension writes.
- 22 unit tests with a stand-in driver.

Not tested yet: SkySQL and TLS, the Rosetta CLI itself (only the JDBC URL's form was checked).

## Logo

`assets/logo.svg` is the MariaDB mark as packaged by devicon (MIT). It is the MariaDB Foundation's trademark and is used only to name the connection.

## Development

```
npm test                    # from this folder: node --test tests/*.test.js
npm run build:vendor        # rebuild vendor/mysql2.js from .build/package.json (needs npm)
npm run pack -- mariadb    # from the repository root: builds dist/rosetta-studio.mariadb-<version>.zip
```

`vendor/mysql2.js` is `mysql2` and its dependencies in one file, built with esbuild from the versions pinned in `.build/package-lock.json`. Their licenses are listed in `vendor/LICENSES.md`.
