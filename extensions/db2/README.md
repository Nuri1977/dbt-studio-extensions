# IBM Db2 for Rosetta DBT Studio

Adds two database connections to Studio:

| Tile | Type | For | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|---|
| **IBM Db2** | `db2` | Db2 for Linux, UNIX and Windows; Db2 for z/OS | Python `ibm_db` | [`ibm-dbt-db2`](https://pypi.org/project/ibm-dbt-db2/) (`db2`), IBM's own | `jdbc:db2://host:port/DB` (IBM db2jcc) |
| **IBM Db2 for i** | `db2i` | IBM i (AS/400) | Python `pyodbc` + IBM i Access ODBC Driver | [`dbt-db2fori`](https://pypi.org/project/dbt-db2fori/) (`db2_for_i`), community | `jdbc:as400://host;naming=sql` (jt400) |

Each gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks, shows its tables in the Data tree, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. In Studio, **Settings → dbt Core**: install dbt Core on Python (the v1 engine), then the adapter:
   - Db2 LUW / z/OS: `ibm-dbt-db2` (it needs dbt Core 1.11 and Python 3.10 to 3.12). It brings `ibm_db` with IBM's CLI driver, so nothing else is needed.
   - Db2 for i: `dbt-db2fori`. It brings `pyodbc`; install the **IBM i Access ODBC Driver** from IBM (IBM i Access Client Solutions) on the computer as well.
2. **Settings → Extensions → Install from file**, pick `dbt-studio.db2-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. **Connections → Add**, pick IBM Db2 or IBM Db2 for i, fill in the form and press **Test Connection**.

### Why Python?

Node's Db2 driver (`ibm_db` on npm) is a native module built for one Node ABI and needs IBM's CLI driver, and Studio does not ship native binaries. The dbt adapter already installs a working Db2 driver into dbt's Python, so the extension runs a small script (`bridge/db2_bridge.py`) with that Python for each test, query and schema read. Without a dbt install, set **Advanced settings → Python executable** to any Python that has `ibm_db` (or `pyodbc` for Db2 for i).

Each statement starts a Python process (well under a second) and opens its own Db2 connection, with autocommit on. **Stop** ends the process. A result is cut at 100,000 rows.

## The form

IBM Db2: host, port (50000), database, schema (the default schema, where dbt builds models), user and password, TLS. Advanced: server CA certificate, extra CLI options (`KEY=value;...`), schemas to show in the Data tree, Python executable.

IBM Db2 for i: system (host), RDB name (optional), default library, user profile and password. Advanced: ODBC driver name, libraries to show, Python executable.

The user name and password go to Studio's keystore, as with Studio's own connections, and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`.

## dbt

- `profiles.yml` is written from the connection (`type: db2` or `type: db2_for_i`), with `{{ env_var("db-user-<name>") }}` and `{{ env_var("db-password-<name>") }}` for the credentials.
- dbt commands work on the **v1** (Python) engine only. The v2 (Rust) engine has no Db2 adapter, and Studio says so before a command runs.
- `ibm-dbt-db2` lists z/OS and IBM i among its platforms; this extension uses `dbt-db2fori` for IBM i because it connects over ODBC without a Db2 Connect license.

## Rosetta layers

The Rosetta CLI needs the JDBC driver jar in its drivers folder: IBM's `jcc` (Maven `com.ibm.db2:jcc`) for Db2, or `jt400` (Maven `net.sf.jt400:jt400`) for Db2 for i. Rosetta's support for `dbType: db2i` is not confirmed yet.

## Not tested yet

There was no Db2 server where this was built. The tests run the real bridge against a stand-in driver built on SQLite, and check the dbt profiles, JDBC URLs, cancel and error paths. Still to try against real servers:

- Db2 LUW 11.5 / 12.1 (for example IBM's `icr.io/db2_community/db2` container): test, queries, Data tree, `dbt debug` and `dbt run`.
- Db2 for z/OS: the Data tree falls back to `SYSIBM.SYSCOLUMNS` when `SYSCAT` is missing.
- Db2 for i: ODBC connection, `QSYS2` catalog, `dbt-db2fori`.
- Windows and macOS (arm64): finding the Python next to dbt, `ibm_db` loading its CLI driver.

## Development

```
npm test          # from this folder: node --test tests/
npm run pack -- db2   # from the repository root: builds dist/dbt-studio.db2-<version>.zip
```

The tests need Node 20+ and `python3` on the PATH.
