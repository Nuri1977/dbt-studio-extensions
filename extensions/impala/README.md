# Apache Impala for Rosetta Studio

Adds **Apache Impala** as a database connection, through the coordinator's (`impalad`) HiveServer2 endpoint (binary or HTTP transport): a self-managed Impala, the Impala quickstart containers, or a distribution such as Cloudera.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **Apache Impala** | `impala` | [`hive-driver`](https://www.npmjs.com/package/hive-driver) 1.0.1 (HiveServer2 over Thrift, binary or HTTP), pure JavaScript, bundled | [`dbt-impala`](https://pypi.org/project/dbt-impala/) (`impala`), maintained by Cloudera | `jdbc:hive2://host:21050/<schema>;auth=noSasl` (Hive JDBC) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its tables and views in the Data tree, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.impala-<version>.zip` from this repository's `dist/` folder, and switch it on. The driver is inside the extension: nothing else is needed for the SQL Editor, Notebooks and the Data tree.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core on Python (the v1 engine), then the adapter `dbt-impala`.
3. **Connections → Add**, pick Apache Impala, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | The `impalad` coordinator host. |
| Port | `21050` | `--hs2_port`; `28000` for HTTP (`--hs2_http_port`). |
| Transport | Binary | **Binary** (Thrift over TCP) or **HTTP**. |
| HTTP path | `cliservice` | Only for HTTP. Impala itself takes any path; a Knox or other proxy may need its own. |
| Sign in with | No sign-in | **No sign-in** (an impalad without LDAP or Kerberos: no SASL on the binary port), **User name and password** (`--enable_ldap_auth`), **JSON Web Token** (HTTP only, `--jwt_token_auth`). |
| User | empty | With No sign-in, optional: the user the queries run as. |
| Schema | `default` | The default schema (database); dbt builds models here. **List schemas** fills a picker from `SHOW DATABASES`. |
| Use TLS | off | **Trust the server certificate** skips the certificate check (a self-signed certificate). |
| Schemas shown in the Data tree (Advanced) | empty | Names separated by commas; empty shows every schema. |

The user name, password and token go to Studio's keystore, as with Studio's own connections, and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`. Saving the form also stores the schema as `db-dbname-<name>` and `db-schema-<name>`.

## dbt

- `profiles.yml` is written from the connection. With **No sign-in**:

  ```yaml
  type: impala
  host: <host>
  port: 21050
  schema: <schema>
  threads: 4
  ```

  dbt-impala then connects without SASL on the binary transport, as its own default. It ignores HTTP and TLS in this mode, so for dbt over HTTP or TLS use LDAP or JWT.
- With **LDAP**: `auth_type: ldap`, `user: '{{ env_var("db-user-<name>") }}'`, `password: '{{ env_var("db-password-<name>", "") }}'`, and `use_http_transport` / `use_ssl` / `http_path` from the form (dbt-impala would turn HTTP and TLS on if they were left out). With **JSON Web Token**: `auth_type: jwt`, `jwt: '{{ env_var("db-token-<name>") }}'`, `use_ssl` and `http_path`.
- dbt commands work on the **v1** (Python) engine only.
- A dbt project that is cloned or imported with an `impala` profile becomes an Apache Impala connection (`auth_type: plain` becomes User name and password on the binary transport).

## Rosetta layers

The Rosetta CLI gets `jdbc:hive2://<host>:<port>/<schema>`, with `;auth=noSasl` for No sign-in on the binary transport, `;ssl=true` for TLS, `;transportMode=http;httpPath=<path>` for HTTP and `;auth=jwt;jwt=${db-token-<name>}` for a JSON Web Token; the user and password are `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. It uses the open-source Hive JDBC driver (Maven `org.apache.hive:hive-jdbc`, standalone jar) in its drivers folder, which talks to Impala's HiveServer2 endpoint; Cloudera's own Impala JDBC driver needs an account to download.

## How queries run

- One Thrift session per connection setting, reused between statements and closed after five idle minutes or when the extension is switched off. **Test Connection** always opens a fresh session. A session the server drops is replaced on the next statement.
- Every session sets the query option `FETCH_ROWS_TIMEOUT_MS=1000`: a fetch waits at most a second for rows, so **Stop** (which shares the connection with the waiting fetch) cancels in about a second instead of ten. Rows keep being read until Impala says there are no more.
- `BIGINT`, `DECIMAL`, dates and timestamps come back as text, without rounding or time zone shifts; binary values as `0x...` hex; `FLOAT` rounded back to single precision. Repeated column names get `_2`, `_3`.
- **Stop** sends `CancelOperation`, and the session keeps working.
- Notebooks cap a query with a wrapper (`SELECT * FROM (...) LIMIT n`) that loses an `ORDER BY` inside it. The extension puts the `LIMIT` on the query itself instead, so sorted results stay sorted.
- Error messages lose the `Query <id> failed:` prefix (`AnalysisException: Could not resolve table reference: 'nope'`).
- The Data tree uses the Thrift metadata calls (`GetTables`, `GetColumns`; Impala names the schema column `TABLE_MD`). `_impala_builtins` is left out.
- Node prints one `DEP0005` warning ("Buffer() is deprecated") the first time a connection is made. It comes from the bundled Thrift library and is harmless.
- Kerberos sign-in is not supported.

## Logo

`assets/logo.png` is the Apache Impala logo from the Apache Software Foundation's logo set (apache.org/logos). It is the project's trademark and is used only to name the connection.

## Development

```
npm test                 # from this folder: node --test tests/*.test.js
npm run build:vendor     # rebuild vendor/hive-driver.js from .build/package.json (needs npm)
npm run pack -- impala   # from the repository root: builds dist/rosetta-studio.impala-<version>.zip
```

`vendor/hive-driver.js` is `hive-driver` and its dependencies in one file, built with esbuild from the versions pinned in `.build/package-lock.json`. Their licenses are listed in `vendor/LICENSES.md`. The tests use a fake driver (`tests/fakeHive.js`) that answers with real Thrift row sets.
