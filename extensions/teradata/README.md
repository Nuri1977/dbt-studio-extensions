# Teradata for Rosetta Studio

Adds **Teradata** (Teradata Vantage) as a database connection, with TD2 and LDAP sign-in.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **Teradata** | `teradata` | Python `teradatasql`, Teradata's own driver | [`dbt-teradata`](https://pypi.org/project/dbt-teradata/) (`teradata`), Teradata's own | `jdbc:teradata://host/DBS_PORT=1025,DATABASE=...` (Teradata `terajdbc`) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks, shows its tables and views in the Data tree, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. In Studio, **Settings → dbt Core**: install dbt Core on Python (the v1 engine), then the `dbt-teradata` adapter (it needs Python 3.10 to 3.14). It brings `teradatasql`, whose wheel holds Teradata's driver for Windows, macOS and Linux, so nothing else is needed.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.teradata-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. **Connections → Add**, pick Teradata, fill in the form and press **Test Connection**.

### Why Python?

Teradata's Node.js driver (`teradatasql` on npm) loads a native addon and a native driver library, and Studio does not ship native binaries. The dbt adapter already installs Teradata's Python driver into dbt's Python, so the extension runs a small script (`bridge/teradata_bridge.py`) with that Python for each test, query and Data tree read. Without a dbt install, set **Advanced settings → Python executable** to any Python that has `teradatasql` (`pip install teradatasql`).

Each statement starts a Python process and opens its own Teradata session, with autocommit on. **Stop** ends the process, which closes the session. A result is cut at 100,000 rows.

## The form

- **Host** and **Port** (1025, the database port).
- **Sign-in method**: `TD2` for a Teradata database user, `LDAP` for a directory user. Both take a user name and password.
- **Default database**: the database the session starts in. Teradata has no separate schemas, so this is also the `schema` dbt builds models in.
- **TLS**: `PREFER` (the driver's default) uses TLS when the system offers it. `REQUIRE`, `VERIFY-CA` and `VERIFY-FULL` insist on it; the last two check the certificate against the CA file in the advanced settings. TLS goes to the system's HTTPS port (443); set `https_port=...` in the extra driver settings if yours differs.

Advanced: transaction mode (`ANSI`, which dbt-teradata expects, or `TERA`), CA certificate file, `encryptdata` (encryption without TLS, for older systems), extra driver settings (`name=value;...`, any [teradatasql connection parameter](https://github.com/Teradata/python-driver#ConnectionParameters); a misspelt name is reported by the driver), databases to show in the Data tree, Python executable.

The user name and password go to Studio's keystore, as with Studio's own connections, and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`.

## dbt

- `profiles.yml` is written from the connection (`type: teradata`, with `host`, `port`, `schema`, `tmode`, `logmech` and the TLS settings), with `{{ env_var("db-user-<name>") }}` and `{{ env_var("db-password-<name>") }}` for the credentials.
- dbt commands work on the **v1** (Python) engine only. The v2 (Rust) engine has no Teradata adapter, and Studio says so before a command runs.

## Rosetta layers

The Rosetta CLI needs Teradata's JDBC driver jar (Maven `com.teradata.jdbc:terajdbc`) in its drivers folder. The URL carries the port, the default database, the transaction mode, the sign-in method when it is LDAP, the TLS settings and `CHARSET=UTF8`; the user name and password go in `main.conf` as references. Whether the Rosetta CLI supports `dbType: teradata` is not confirmed yet.

## The Data tree

Tables, no-primary-index tables, queue tables and views come from `DBC.ColumnsV`, `DBC.TablesV` and `DBC.IndicesV` (primary key columns are marked). System databases (DBC, SYSLIB, TD_SYSFNLIB and the like) are left out. On a large system, list the databases you work in under **Databases to show**: reading every database's columns can take a while. Views show their columns without types, because Teradata's dictionary does not keep them.

## Not tested yet

There was no Teradata system where this was built. The tests run the real bridge against a stand-in driver built on SQLite, and check the dbt profiles, JDBC URLs, driver parameters, cancel and error paths. Teradata's real `teradatasql` driver (20.0.0.76) accepted the connection parameters the extension builds and failed only at the network step. Still to try:

- A real Vantage system (for example ClearScape Analytics Experience, or Vantage Express in a VM): test with TD2 and with LDAP, queries, the Data tree's dictionary query, `dbt debug` and `dbt run`.
- TLS with `VERIFY-FULL` and a CA file.
- The Rosetta CLI with `terajdbc` and `dbType: teradata`.
- Windows and macOS (arm64): finding the Python next to dbt.

## Development

```
npm test                    # from this folder: node --test
npm run pack -- teradata    # from the repository root: builds dist/rosetta-studio.teradata-<version>.zip
```

The tests need Node 20+ and `python3` on the PATH.
