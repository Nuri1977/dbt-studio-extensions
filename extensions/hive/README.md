# Apache Hive for Rosetta Studio

Adds **Apache Hive** as a database connection, through HiveServer2 (binary or HTTP transport): a self-managed Hive, the `apache/hive` container, or a distribution such as Cloudera.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **Apache Hive** | `hive` | [`hive-driver`](https://www.npmjs.com/package/hive-driver) 1.0.1 (HiveServer2 over Thrift, binary or HTTP), pure JavaScript, bundled | [`dbt-hive`](https://pypi.org/project/dbt-hive/) (`hive`), maintained by Cloudera | `jdbc:hive2://host:10000/<schema>` (Hive JDBC) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its tables and views in the Data tree, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.hive-<version>.zip` from this repository's `dist/` folder, and switch it on. The driver is inside the extension: nothing else is needed for the SQL Editor, Notebooks and the Data tree.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core on Python (the v1 engine), then the adapter `dbt-hive`. On Linux and macOS, `dbt-hive` builds the `kerberos` Python package, which needs the Kerberos headers first (`sudo apt-get install libkrb5-dev` on Debian and Ubuntu, `brew install krb5` on macOS). Without them the install stops with "krb5-config: not found". On Windows it uses `winkerberos`, which installs as is.
3. **Connections → Add**, pick Apache Hive, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | The HiveServer2 host. |
| Port | `10000` | `hive.server2.thrift.port`; `10001` is usual for HTTP. |
| Transport | Binary | **Binary** (Thrift over TCP) or **HTTP** (`hive.server2.transport.mode=http`). |
| HTTP path | `cliservice` | Only for HTTP (`hive.server2.thrift.http.path`). |
| Sign in with | User name only | **User name only** (the server's default `NONE`), **User name and password** (LDAP), **No SASL** (binary only), **JSON Web Token** (HTTP only, Hive 4). |
| Schema | `default` | The default schema (database); dbt builds models here. **List schemas** fills a picker from `SHOW DATABASES`. |
| Use TLS | off | **Trust the server certificate** skips the certificate check (a self-signed certificate). |
| Schemas shown in the Data tree (Advanced) | empty | Names separated by commas; empty shows every schema. |

The user name, password and token go to Studio's keystore, as with Studio's own connections, and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`. Saving the form also stores the schema as `db-dbname-<name>` and `db-schema-<name>`.

A server without authentication still wants a non-empty SASL password: the extension sends the placeholder `anonymous`, so any user name works there.

## dbt

- `profiles.yml` is written from the connection. With **User name only**:

  ```yaml
  type: hive
  host: <host>
  port: 10000
  schema: <schema>
  threads: 4
  ```

  dbt-hive then signs in with SASL PLAIN on the binary transport, as its own default (it sends no user name).
- With **LDAP**: `auth_type: ldap`, `user: '{{ env_var("db-user-<name>") }}'`, `password: '{{ env_var("db-password-<name>", "") }}'`, and `use_http_transport` / `use_ssl` from the form (dbt-hive would turn both on if they were left out). With **JSON Web Token**: `auth_type: jwt`, `jwt: '{{ env_var("db-token-<name>") }}'`, `use_http_transport: true` and `http_path`.
- dbt-hive has no NOSASL mode: a **No SASL** connection works in Studio but not for dbt.
- dbt commands work on the **v1** (Python) engine only.
- A dbt project that is cloned or imported with a `hive` profile becomes an Apache Hive connection.

## Rosetta layers

The Rosetta CLI gets `jdbc:hive2://<host>:<port>/<schema>`, with `;ssl=true` for TLS, `;transportMode=http;httpPath=<path>` for HTTP, `;auth=noSasl` for No SASL and `;auth=jwt;jwt=${db-token-<name>}` for a JSON Web Token; the user and password are `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. It needs the Hive JDBC driver (Maven `org.apache.hive:hive-jdbc`, standalone jar) in its drivers folder.

## How queries run

- One Thrift session per connection setting, reused between statements and closed after five idle minutes or when the extension is switched off. **Test Connection** always opens a fresh session. A session the server drops is replaced on the next statement.
- The session is opened with `hive.resultset.use.unique.column.names=false`, so columns come back as `id`, not `orders.id`.
- Statements run asynchronously on the server and are polled; results are read in batches of 10,000 rows. Several statements in one run show the last result.
- `BIGINT`, `DECIMAL`, dates and timestamps come back as text, without rounding or time zone shifts; arrays, maps and structs as JSON text; binary values as `0x...` hex. Repeated column names get `_2`, `_3`.
- **Stop** sends `CancelOperation`, and the session keeps working.
- Notebooks cap a query with a wrapper (`SELECT * FROM (...) LIMIT n`) that loses an `ORDER BY` inside it. The extension puts the `LIMIT` on the query itself instead, so sorted results stay sorted.
- Error messages are cut down to Hive's own message (`SemanticException [Error 10001]: Line 1:14 Table not found 'nope'`), without the Java stack.
- The Data tree uses the Thrift metadata calls (`GetTables`, `GetColumns`). The `sys` and `information_schema` databases are left out.
- Node prints one `DEP0005` warning ("Buffer() is deprecated") the first time a connection is made. It comes from the bundled Thrift library and is harmless.
- Kerberos sign-in is not supported.

## Logo

`assets/logo.png` is the Apache Hive logo from the Apache Software Foundation's logo set (apache.org/logos). It is the project's trademark and is used only to name the connection.

## Development

```
npm test                 # from this folder: node --test tests/*.test.js
npm run build:vendor     # rebuild vendor/hive-driver.js from .build/package.json (needs npm)
npm run pack -- hive     # from the repository root: builds dist/rosetta-studio.hive-<version>.zip
```

`vendor/hive-driver.js` is `hive-driver` and its dependencies in one file, built with esbuild from the versions pinned in `.build/package-lock.json`. Their licenses are listed in `vendor/LICENSES.md`. The tests use a fake driver (`tests/fakeHive.js`) that answers with real Thrift row sets.
