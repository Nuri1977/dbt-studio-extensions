# Apache Kyuubi for Rosetta Studio

Adds **Apache Kyuubi** as a database connection. Kyuubi is a multi-tenant SQL gateway: it takes HiveServer2 (Thrift) connections and runs each session's statements on a compute engine it starts or shares. This extension works with Kyuubi's default engine, **Spark SQL**: queries are written in Spark SQL.

| Tile | Type | Query language | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|---|
| **Apache Kyuubi** | `kyuubi` | Spark SQL | [`hive-driver`](https://www.npmjs.com/package/hive-driver) 1.0.1 (HiveServer2 over Thrift, binary or HTTP), pure JavaScript, bundled | [`dbt-spark`](https://pypi.org/project/dbt-spark/) (`spark`, `thrift` method) with the `PyHive` extra, maintained by dbt Labs | `jdbc:kyuubi://host:10009/<schema>` (Kyuubi JDBC) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its databases, tables, views and columns in the Data tree, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.kyuubi-<version>.zip` from this repository's `dist/` folder, and switch it on. The driver is inside the extension: nothing else is needed for the SQL Editor, Notebooks and the Data tree.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core on Python (the v1 engine), then the adapter `dbt-spark`. **Then install the PyHive extra by hand** in the same Python environment:

   ```
   pip install "dbt-spark[PyHive]"
   ```

   Studio installs adapters by their plain PyPI name, so it cannot add the extra itself. Without it every dbt command stops with "thrift connection method requires additional dependencies ... pip install dbt-spark[PyHive]".
3. **Connections → Add**, pick Apache Kyuubi, fill in the form and press **Test Connection**. The first connection to a new engine waits while Kyuubi starts it (often 10 to 60 seconds); the extension waits up to 200 seconds for the session.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | The Kyuubi server. |
| Port | `10009` | `kyuubi.frontend.thrift.binary.bind.port`; `10010` for HTTP (`kyuubi.frontend.thrift.http.bind.port`). |
| Transport | Binary | **Binary** (`THRIFT_BINARY`) or **HTTP** (`THRIFT_HTTP`), as listed in `kyuubi.frontend.protocols`. |
| HTTP path | `cliservice` | Only for HTTP (`kyuubi.frontend.thrift.http.path`). |
| Sign in with | User name only | **User name only** (`kyuubi.authentication=NONE`, the default), **User name and password** (LDAP, JDBC or CUSTOM authentication), **No SASL** (binary only, `NOSASL`). |
| User | | Any name on a server without authentication. With the `USER` share level (Kyuubi's default) each user gets their own engine. |
| Schema | `default` | The default database; dbt builds models here. **List schemas** fills a picker from `SHOW DATABASES`. |
| Use TLS | off | **Trust the server certificate** skips the certificate check (a self-signed certificate). |
| Engine settings (Advanced) | empty | `key=value`, one a line (or separated by `;`), sent when the session opens: Kyuubi settings such as `kyuubi.engine.share.level=CONNECTION` or `kyuubi.session.engine.idle.timeout=PT30M`, and Spark settings such as `spark.executor.memory=2g` or `spark.sql.shuffle.partitions=8`. Lines starting with `#` are ignored. |
| Catalog (Advanced) | empty | A Spark catalog other than `spark_catalog`, for instance an Iceberg catalog. dbt always uses the default catalog. |
| Schemas shown in the Data tree (Advanced) | empty | Names separated by commas; empty shows every schema. |

After a successful test the form names the engine, for instance "Connected. Engine: Spark SQL 3.5.2." (the Thrift `GetInfo` answer).

The user name and password go to Studio's keystore, as with Studio's own connections, and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`. Saving the form also stores the schema as `db-dbname-<name>` and `db-schema-<name>`.

A server without authentication still wants a non-empty SASL password: the extension sends the placeholder password `anonymous`, so any user name works there.

## dbt

- `profiles.yml` is written from the connection:

  ```yaml
  type: spark
  method: thrift
  host: <host>
  port: 10009
  user: '{{ env_var("db-user-<name>") }}'
  schema: <schema>
  server_side_parameters:     # only with engine settings
    spark.sql.shuffle.partitions: "8"
  threads: 4
  ```

  With a password, `auth: LDAP` and `password: '{{ env_var("db-password-<name>", "") }}'` are added (dbt-spark refuses a password with any other sign-in). With No SASL, `auth: NOSASL`; with TLS, `use_ssl: true`.
- dbt-spark reaches Kyuubi on the **binary** transport only. A connection on the HTTP transport still writes a `thrift` profile, so for dbt the Kyuubi server needs its binary port open too.
- dbt commands work on the **v1** (Python) engine only. The v2 (Rust) engine has no Spark adapter.
- A dbt project that is cloned or imported with a `spark` profile on the `thrift` method becomes an Apache Kyuubi connection when picked under this tile (its `server_side_parameters` become the engine settings).

## Rosetta layers

The Rosetta CLI gets `jdbc:kyuubi://<host>:<port>/<schema>`, with `;ssl=true` for TLS, `;transportMode=http;httpPath=<path>` for HTTP, `;auth=noSasl` for No SASL, and the engine settings after a `#` (`#kyuubi.engine.share.level=USER;spark.executor.memory=2g`); the user and password are `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. It needs Kyuubi's JDBC driver (Maven `org.apache.kyuubi:kyuubi-hive-jdbc-shaded`, class `org.apache.kyuubi.jdbc.KyuubiHiveDriver`) in its drivers folder.

## How queries run

- One Thrift session per connection setting, reused between statements (so `USE` and `SET` stay in effect, as in a SQL client) and closed after five idle minutes or when the extension is switched off. **Test Connection** always opens a fresh session. A session the server drops is replaced on the next statement.
- Statements run asynchronously on the server and are polled; results are read in batches of 10,000 rows.
- Several statements in one run show the last result.
- `BIGINT`, `DECIMAL`, dates and timestamps come back as text, without rounding or time zone shifts; arrays, maps and structs as JSON text; binary values as `0x...` hex; `FLOAT` rounded back to single precision. Repeated column names get `_2`, `_3`.
- **Stop** ends the query in Studio at once and sends `CancelOperation`, which cancels the Spark job; the session keeps working. Kyuubi holds each status request for up to `kyuubi.operation.status.polling.timeout` (5 seconds by default) and answers the cancel after it, so the extension does not wait for that answer: the engine gets the cancel within those 5 seconds, and the next statement on the same connection may wait for them.
- Notebooks cap a query with a wrapper (`SELECT * FROM (...) LIMIT n`) that loses an `ORDER BY` inside it. The extension puts the `LIMIT` on the query itself instead, so sorted results stay sorted.
- Error messages are cut down to Spark's own message (`[TABLE_OR_VIEW_NOT_FOUND] The table or view ... cannot be found ...; line 1 pos 14`), without Kyuubi's wrapping (`KyuubiSQLException: Error operating ExecuteStatement: ...`), the Java stack and the logical plan.
- The Data tree uses the Thrift metadata calls (`GetTables`, `GetColumns`) for `spark_catalog`. Session temporary views and `global_temp` are left out. For another catalog it runs `SHOW TABLES IN`, `SHOW VIEWS IN` and `DESCRIBE TABLE` for the connection's schema (or the listed schemas) only.
- Node prints one `DEP0005` warning ("Buffer() is deprecated") the first time a connection is made. It comes from the bundled Thrift library and is harmless.
- Kerberos sign-in and Kyuubi's other engine types (Flink, Trino, Hive, JDBC) are not supported: the SQL help, Data tree and dbt profile assume Spark SQL.

## Tested

Against Apache Kyuubi 1.10.2 (the `apache/kyuubi:1.10.2-all` container, binary transport, no authentication, a Spark 3.5.2 engine in local mode with a Derby metastore), from Node with the extension's own `main.js` (`tests/live.js`, 13 of 13):

- Test Connection, and the engine named after it (`Spark SQL 3.5.2`); a closed port ("Nothing answers at ... Is Kyuubi running"), a missing schema (`[SCHEMA_NOT_FOUND]`) and No SASL against a SASL server come back as clear errors.
- Queries: `BIGINT` beyond 2^53 (`9007199254740993`), `DECIMAL(10,2)`, `DATE`, `CREATE DATABASE` / `CREATE TABLE ... USING parquet` / `INSERT` / `CREATE VIEW`, SQL errors without Kyuubi's wrapping.
- The notebook wrapper with `ORDER BY ... DESC`: the rows come back in order.
- Engine settings: `spark.sql.shuffle.partitions=7` is in effect in the session (`SET spark.sql.shuffle.partitions`).
- **Stop** on a cross join of 4 billion by 1,000 rows: the query ends about 1 ms after the press, and the next query on the same connection answers normally (the job was cancelled; without the cancel it would hold both cores).
- Data tree: a parquet table with its columns and a view (as a view); the schema picker (`kyuubi:list-schemas`).
- dbt 1.12.8 with `dbt-spark` 1.11.1 and PyHive: `dbt debug` ("All checks passed!") from the `profiles.yml` the extension writes, with `server_side_parameters`, and only `db-user-<name>` set.

Not tested yet:

- Inside Studio itself (the form, the tile, the SQL Editor and Data tree screens).
- The HTTP transport, LDAP or other password sign-in, TLS and a catalog other than `spark_catalog` against a live server (unit tests only).
- The Rosetta CLI itself (only the JDBC URL's form was checked).

No free public Kyuubi server was found to test against.

## Logo

`assets/logo.svg` is a plain tile with the letters KY, drawn for this extension. It is not the project's logo.

## Development

```
npm test                  # from this folder: node --test tests/*.test.js
npm run pack -- kyuubi    # from the repository root: builds dist/rosetta-studio.kyuubi-<version>.zip
```

`vendor/hive-driver.js` is an unchanged copy of the Apache Spark extension's bundle (`hive-driver` and its dependencies in one file, built by `extensions/spark/.build`). Their licenses are listed in `vendor/LICENSES.md`. The tests use a fake driver (`tests/fakeHive.js`) that answers with real Thrift row sets.

A local Kyuubi for the live tests (about 2.5 GB of memory with its Spark engine):

```
docker run -d --name kyuubi -p 10009:10009 \
  -e SPARK_HOME=/opt/kyuubi/externals/spark-3.5.2-bin-hadoop3 \
  -v $PWD/kyuubi-defaults.conf:/opt/kyuubi/conf/kyuubi-defaults.conf:ro \
  apache/kyuubi:1.10.2-all
KYUUBI_HOST=127.0.0.1 KYUUBI_PORT=10009 node --test tests/live.js
```

with `kyuubi.frontend.bind.host=0.0.0.0`, `kyuubi.engine.type=SPARK_SQL`, `spark.master=local[2]` and `spark.driver.memory=1g` in `kyuubi-defaults.conf`. Set `KYUUBI_DBT` (or `LIVE_DBT`) to a `dbt` that has `dbt-spark[PyHive]` to include `dbt debug`.
