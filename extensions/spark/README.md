# Apache Spark for Rosetta Studio

Adds **Apache Spark** as a database connection, through the Spark Thrift Server (HiveServer2 protocol): a self-managed Spark cluster, the `apache/spark` container, or a Thrift-compatible gateway such as Apache Kyuubi.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **Apache Spark** | `spark` | [`hive-driver`](https://www.npmjs.com/package/hive-driver) 1.0.1 (HiveServer2 over Thrift, binary or HTTP), pure JavaScript, bundled | [`dbt-spark`](https://pypi.org/project/dbt-spark/) (`spark`) with the `PyHive` extra, maintained by dbt Labs | `jdbc:hive2://host:10000/<schema>` (Hive JDBC) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its tables and views in the Data tree, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.spark-<version>.zip` from this repository's `dist/` folder, and switch it on. The driver is inside the extension: nothing else is needed for the SQL Editor, Notebooks and the Data tree.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core on Python (the v1 engine), then the adapter `dbt-spark`. **Then install the PyHive extra by hand** in the same Python environment:

   ```
   pip install "dbt-spark[PyHive]"
   ```

   Studio installs adapters by their plain PyPI name, so it cannot add the extra itself. Without it every dbt command stops with "thrift connection method requires additional dependencies ... pip install dbt-spark[PyHive]".
3. **Connections → Add**, pick Apache Spark, fill in the form and press **Test Connection**.

Start the Thrift Server on the Spark side with `sbin/start-thriftserver.sh` (in the `apache/spark` container: `/opt/spark/sbin/start-thriftserver.sh`).

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | The Spark Thrift Server (or Kyuubi) host. |
| Port | `10000` | `hive.server2.thrift.port`; often `10001` for HTTP. |
| Transport | Binary | **Binary** (Thrift over TCP) or **HTTP** (`hive.server2.transport.mode=http`). |
| HTTP path | `cliservice` | Only for HTTP (`hive.server2.thrift.http.path`). |
| Sign in with | User name only | **User name only** (the server's default `NONE`), **User name and password** (LDAP), **No SASL** (binary only), **Personal access token** (HTTP only). |
| Schema | `default` | The default schema (database); dbt builds models here. **List schemas** fills a picker from `SHOW DATABASES`. |
| Use TLS | off | **Trust the server certificate** skips the certificate check (a self-signed certificate). |
| Catalog (Advanced) | empty | A Spark 3 catalog other than `spark_catalog`, for instance an Iceberg catalog. dbt always uses the default catalog. |
| Schemas shown in the Data tree (Advanced) | empty | Names separated by commas; empty shows every schema. |

The user name, password and token go to Studio's keystore, as with Studio's own connections, and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`. Saving the form also stores the schema as `db-dbname-<name>` and `db-schema-<name>`.

A server without authentication still wants a user name and a non-empty SASL password: the extension sends the placeholder password `anonymous` (PyHive sends `x`), so any user name works there.

## dbt

- `profiles.yml` is written from the connection (binary transport):

  ```yaml
  type: spark
  method: thrift
  host: <host>
  port: 10000
  user: '{{ env_var("db-user-<name>") }}'
  schema: <schema>
  threads: 4
  ```

  With LDAP, `auth: LDAP` and `password: '{{ env_var("db-password-<name>", "") }}'` are added (dbt-spark refuses a password with any other sign-in). With No SASL, `auth: NOSASL`; with TLS, `use_ssl: true`.
- dbt-spark's `http` method only talks to Databricks (`https://host:port/sql/protocolv1/o/<org>/<cluster>` with a token). A connection on the HTTP transport writes that profile (`method: http`, `token`, `organization` and `cluster` read from the HTTP path), which works for a Databricks cluster but not for a plain Spark Thrift Server in HTTP mode. For dbt against your own Spark, use the binary transport.
- dbt commands work on the **v1** (Python) engine only. The v2 (Rust) engine has no Spark adapter.
- A dbt project that is cloned or imported with a `spark` profile (`thrift` or `http`) becomes an Apache Spark connection.

## Rosetta layers

The Rosetta CLI gets `jdbc:hive2://<host>:<port>/<schema>`, with `;ssl=true` for TLS, `;transportMode=http;httpPath=<path>` for HTTP, `;auth=noSasl` for No SASL and `;user=token;password=${db-token-<name>}` for a token; the user and password are `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. It needs the Hive JDBC driver (Maven `org.apache.hive:hive-jdbc`, standalone jar) in its drivers folder.

## How queries run

- One Thrift session per connection setting, reused between statements and closed after five idle minutes or when the extension is switched off. **Test Connection** always opens a fresh session. A session the server drops is replaced on the next statement.
- Statements run asynchronously on the server and are polled; results are read in batches of 10,000 rows.
- Several statements in one run show the last result.
- `BIGINT`, `DECIMAL`, dates and timestamps come back as text, without rounding or time zone shifts; arrays, maps and structs as JSON text; binary values as `0x...` hex; `FLOAT` rounded back to single precision (`1.1`, not `1.100000023841858`). Repeated column names get `_2`, `_3`.
- **Stop** sends `CancelOperation`: Spark kills the job's tasks, and the session keeps working.
- Notebooks cap a query with a wrapper (`SELECT * FROM (...) LIMIT n`) that loses an `ORDER BY` inside it. The extension puts the `LIMIT` on the query itself instead, so sorted results stay sorted.
- Error messages are cut down to Spark's own message (`[TABLE_OR_VIEW_NOT_FOUND] The table or view ... cannot be found ...; line 1 pos 14`), without the Java stack and logical plan.
- The Data tree uses the Thrift metadata calls (`GetTables`, `GetColumns`) for `spark_catalog`. Session temporary views and `global_temp` are left out. For another catalog it runs `SHOW TABLES IN`, `SHOW VIEWS IN` and `DESCRIBE TABLE` for the connection's schema (or the listed schemas) only.
- Node prints one `DEP0005` warning ("Buffer() is deprecated") the first time a connection is made. It comes from the bundled Thrift library and is harmless.
- Kerberos sign-in is not supported.

## Tested

Against Apache Spark 3.5.3 (the `apache/spark:3.5.3` container, Thrift Server with no authentication), from Node with the extension's own `main.js`:

- Test Connection; a closed port ("Nothing answers at ... Is the Spark Thrift Server running?"), a missing schema (`[SCHEMA_NOT_FOUND]`) and No SASL against a SASL server come back as clear errors.
- Queries: `BIGINT` beyond 2^53 (`9007199254740993`) and the minimum `BIGINT`, `DECIMAL(10,2)`, `DATE`, `TIMESTAMP`, `ARRAY`, `MAP`, `STRUCT`, `BINARY`, `FLOAT`, `NULL`, repeated column names, two statements in one run, `CREATE` / `INSERT`, SQL errors.
- The notebook wrapper with `ORDER BY amount DESC`: the rows come back in order.
- **Stop** cancels a running cross join after about two seconds (Spark's log shows the tasks killed), and the session keeps working.
- Data tree: a parquet table with its columns and a view; the schema filter; the `spark_catalog` catalog setting.
- The schema picker (`spark:list-schemas`).
- HTTP transport against a second Thrift Server in HTTP mode (`cliservice`): test, queries, the Data tree and the picker; a wrong path ("bad HTTP status code: 405").
- dbt 1.12.8 with `dbt-spark` 1.11.1 and PyHive: `dbt debug` and `dbt run` (a parquet table and a view model, twice) from the `profiles.yml` the extension writes, with only `db-user-<name>` set.

Not tested yet:

- Inside Studio itself (the form, the tile, the SQL Editor and Data tree screens).
- LDAP, TLS, token sign-in, Kyuubi, Databricks (and so dbt's `http` method), a catalog other than `spark_catalog` against a live server (unit tests only).
- The Rosetta CLI itself (only the JDBC URL's form was checked).

## Logo

`assets/logo.*` is the Apache Spark logo from the apache/spark repository (the logo in Spark's own web UI). It is the project's trademark and is used only to name the connection.

## Development

```
npm test                 # from this folder: node --test tests/*.test.js
npm run build:vendor     # rebuild vendor/hive-driver.js from .build/package.json (needs npm)
npm run pack -- spark    # from the repository root: builds dist/rosetta-studio.spark-<version>.zip
```

`vendor/hive-driver.js` is `hive-driver` and its dependencies in one file, built with esbuild from the versions pinned in `.build/package-lock.json`. Their licenses are listed in `vendor/LICENSES.md`. The tests use a fake driver (`tests/fakeHive.js`) that answers with real Thrift row sets.
