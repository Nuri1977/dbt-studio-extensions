# Apache Drill for Rosetta Studio

Adds **Apache Drill** as a database connection: an embedded or distributed Drillbit, self-managed or the `apache/drill` Docker image, with no sign-in or with user authentication (the web login or HTTP basic).

| Tile | Type | Queries run through | Query language | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|---|
| **Apache Drill** | `drill` | Drill's REST API (`POST /query.json` on the web port, 8047), with Node's `http` and `https` | Drill SQL (Apache Calcite) | None (no maintained adapter) | `jdbc:drill:drillbit=host:31010` (Drill JDBC driver) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs Drill SQL in the SQL Editor and Notebooks (with **Stop**), shows schemas, views and files in the Data tree, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.drill-<version>.zip` from this repository's `dist/` folder, and switch it on. It has no driver to bundle: it talks to Drill with Node's own `http` and `https`.
2. **Connections → Add**, pick Apache Drill, fill in the form and press **Test Connection**. It runs `SELECT 1` and shows the Drillbit's version (`sys.version`).

To try it locally: `docker run -dit --name drill -p 8047:8047 apache/drill` (embedded mode needs `-it`: its entry point is Drill's shell, and the Drillbit stops when the shell ends).

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | A Drillbit, without `http://`. |
| Port | `8047` | The web (REST) port, `drill.exec.http.port`. |
| Sign in with | No sign-in | **User name and password (web login, FORM)**: Drill's login page (`/j_security_check`), then its session cookie; the default when user authentication is on. **User name and password (HTTP basic, BASIC)**: when `drill.exec.http.auth.mechanisms` includes `BASIC`. |
| Default schema | (empty) | Where names without a schema are looked up, for instance `dfs.tmp`. **List schemas** fills a picker from `INFORMATION_SCHEMA.SCHEMATA`. |
| Use HTTPS | Off | For `drill.exec.http.ssl_enabled`. **Trust the server certificate** accepts a self-signed certificate. |
| Workspaces whose files are listed (Advanced) | (empty) | File workspaces, separated by commas. Empty lists the writable ones (`dfs.tmp` on a default install). |
| JDBC (user) port (Advanced) | `31010` | For the Rosetta CLI only. |

The user name and password go to Studio's keystore (`db-user-<name>`, `db-password-<name>`), where the Rosetta CLI reads them; they are never written into `main.conf` as text. A server that asks for a sign-in while the form says "No sign-in" answers `Drill asks for a sign-in`; a wrong password answers `Drill refused the sign-in`. Not in 0.1.0: Kerberos and SPNEGO, and impersonation through the REST `userName` field.

## dbt

There is no maintained dbt adapter for Drill on PyPI, so the connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Rosetta layers

The Rosetta CLI gets `jdbc:drill:drillbit=<host>:<JDBC port>` (plus `;schema=<default schema>` when one is set), the URL of Drill's JDBC driver (`org.apache.drill.jdbc.Driver`, Maven `org.apache.drill.exec:drill-jdbc-all`). The driver talks to the Drillbit's user port (31010), not to the web port. Not tested with the Rosetta CLI.

## How queries run

- The query language is **Drill SQL**. Each statement goes to `POST /query.json` (`queryType: SQL`); a run with several statements runs them one by one and shows the last result. The REST API keeps no session between requests, so the extension carries a `USE <schema>` on to the statements after it in the same run (as the request's `defaultSchema`); `ALTER SESSION` lasts for one statement only.
- Every result is capped at 10,000 rows with Drill's `autoLimit`. Studio's notebook wrapper (`SELECT * FROM (...) LIMIT n`) is taken off and its `n` becomes the `autoLimit`, which Drill puts on top of the query plan, so an `ORDER BY` keeps its order.
- `BIGINT` beyond 2^53 and `DECIMAL` keep every digit (shown as text); `DATE`, `TIME` and `TIMESTAMP` come as milliseconds and are shown as `2026-12-01`, `10:11:12` and `2026-12-01 10:11:12.123` (Drill's time types have no time zone); `MAP`, `DICT` and arrays as JSON text; `NaN` and `Infinity` as text.
- Drill's REST API answers a failed query only with `FAILED`: the extension reads the message from the query's profile (`/profiles/<id>.json`) and cuts it to Drill's own words, for instance `VALIDATION ERROR: From line 1, column 15 to line 1, column 22: Object 'x' not found`.
- **Stop**: Drill answers a query only when it has ended, so every statement starts with a marker comment line (`/* rosetta-studio:<uuid> */`). Stop finds the query with that marker among the running ones (`/profiles/running.json`, or `/profiles.json` on older Drillbits), cancels it with `/profiles/cancel/<id>` and drops the request if Drill has not answered within three seconds. The marker shows in Drill's query profiles; error positions are given as the user wrote them. With user authentication, a user can cancel their own queries (admins any).
- The Data tree lists:
  - views and the tables `INFORMATION_SCHEMA.TABLES` knows (Hive, JDBC, MongoDB and other storage plugins), with the columns of `INFORMATION_SCHEMA.COLUMNS` (a view's columns are `ANY` unless the view casts them);
  - the files and folders of the file workspaces (writable ones by default) that Drill can read: folders, and files with a data extension (`.parquet`, `.json`, `.csv`, `.csvh`, `.tsv`, `.psv`, `.avro`, ...), with the columns Drill learns from `SELECT * ... LIMIT 0`. View files, hidden names and files Drill cannot read are left out; at most 50 per refresh, since each costs a query.
  - `information_schema` and `sys` are left out. Classpath files (`cp.\`employee.json\``) cannot be listed but can be queried.
- Schemas keep Drill's dotted names (`dfs.tmp`, `cp.default`). Drill has no primary or foreign keys.

## Tested

Against Apache Drill 1.22.0 (the `apache/drill` image in embedded mode), from Node with the extension's own `main.js` (`tests/live.js`, 13 of 13):

- Test Connection and the server version; a closed port ("Is Drill running, and is this its web port (8047)?").
- A CTAS Parquet table with `BIGINT` 9007199254740993, `DECIMAL(10,2)` and `DATE`; a view; the classpath sample `cp.\`employee.json\``; `TIME`, `TIMESTAMP`, `MAP` and array values; `SHOW SCHEMAS`, `SHOW FILES`, `ALTER SESSION`.
- The notebook wrapper with `ORDER BY amount ASC` and a cap of 3: rows in order.
- `USE dfs.tmp; SELECT count(*) FROM live_orders` in one run.
- A bad table name: the validation error with the user's own line and column.
- **Stop** on a four-way self-join of `employee.json`: cancelled on the Drillbit in under 100 ms after the press; nothing of ours left running.
- Data tree: the CTAS table (from the file listing) and the view (from `INFORMATION_SCHEMA`) with columns; the schema picker.
- A second Drillbit with user authentication (the htpasswd authenticator, `drill.exec.http.auth.mechanisms: ["FORM", "BASIC"]`): the same 13 tests with the web login and with HTTP basic; a wrong password and a missing sign-in give plain messages.

Not tested yet: inside Studio itself (the form, the tile, the SQL Editor and Data tree screens), HTTPS, a distributed cluster with ZooKeeper, Hive or JDBC storage plugins, and the Rosetta CLI itself (only the JDBC URL's form was checked).

No free public Drill server that needs no sign-up was found.

## Logo

`assets/logo.svg` is a plain blue tile with a drill-bit shape and the letters DR, made for this extension. It is not the Apache Drill logo.

## Development

```
npm test                 # from this folder: node --test tests/*.test.js
npm run pack -- drill    # from the repository root: builds dist/rosetta-studio.drill-<version>.zip
```

The unit tests use a small fake Drill REST server (`tests/fakeDrill.js`). The live tests (`tests/live.js`) run with `npm run test:live -- drill` and the `DRILL_*` settings in `scripts/live/local.env`.
