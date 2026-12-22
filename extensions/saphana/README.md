# SAP HANA for Rosetta Studio

Adds **SAP HANA** as a database connection: SAP HANA Cloud, an SAP HANA 2.0 system, or SAP HANA, express edition (SAP HANA Express) in Docker. Queries go through SAP's own pure-JavaScript driver.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **SAP HANA** | `saphana` | [`hdb`](https://www.npmjs.com/package/hdb) 2.30, SAP's pure-JavaScript driver, bundled | `dbt-saphanacloud` (`saphanacloud`), made by SAP | `jdbc:sap://host:443/?encrypt=true&...` (SAP HANA JDBC driver, ngdbc) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its tables and views in the Data tree, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.saphana-<version>.zip` from this repository's `dist/` folder, and switch it on. The driver is inside the extension.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core on Python (the v1 engine), then SAP's adapter `dbt-saphanacloud`. It is not on PyPI (as of December 2026), so install it the way SAP's adapter documentation says, into the same Python.
3. **Connections → Add**, pick SAP HANA, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | empty | SAP HANA Cloud: the instance's SQL endpoint, `<instance-id>.hana.<region>.hanacloud.ondemand.com`. Docker: `localhost`. |
| Port | `443` | SAP HANA Cloud: `443`. SAP HANA Express: `39041` (the HXE tenant's SQL port) or `39017` (the system database). An SAP HANA 2.0 system: `3<instance>15` for a single-container system, `3<instance>13` for the system database. |
| User / Password | empty | SAP HANA Cloud: `DBADMIN` or a user made for Studio. SAP HANA Express: `SYSTEM` and the master password. |
| Database (tenant) | empty | Only when connecting through the system database's port: the tenant's name (`HXE`); hdb then finds the tenant's port. Leave it empty on SAP HANA Cloud and on a tenant's own port. |
| Use TLS | On | SAP HANA Cloud needs it (port 443 always uses TLS). Off for SAP HANA Express unless TLS was set up. |
| Trust the server certificate | Off | For a self-signed certificate; the certificate is then not checked. |
| Schema | empty | Empty means the user's own schema, which SAP HANA names after the user in upper case. **List schemas** fills a picker. Unqualified names look here (`SET SCHEMA`), and dbt builds models here. |

The schema picker and the Data tree leave out SAP HANA's own schemas: `SYS`, `SYSTEM`, `PUBLIC`, `UIS`, `HANA_XS_BASE`, `SAPDBCTRL`, schemas whose name starts with `_SYS` or `SAP_`, schemas owned by `SYS` or a `_SYS*` user, and HDI containers' `#DI` schemas. The connection's own schema is always shown, so `SYSTEM` stays visible when SAP HANA Express is used as `SYSTEM`.

The user name and password go to Studio's keystore and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`.

## dbt

- `profiles.yml` is written from the connection: `type: saphanacloud`, `host`, `port`, `user` and `password` as `env_var` references (the password with an empty default), `database`, `schema` and `threads: 4`.
- dbt requires a `database` value. SAP HANA addresses objects as `schema.object`, so it is the tenant name when one is set, and otherwise `H00`, the database name of every SAP HANA Cloud instance.
- The profile has no TLS setting.
- A dbt project that is cloned or imported with a `saphanacloud` profile becomes an SAP HANA connection (TLS on for port 443).
- `dbt-saphanacloud` is not on PyPI, so the profile fields (`host`, `port`, `user`, `password`, `database`, `schema`) follow the adapter's published example profile and dbt's own required fields; they have not been checked against an installed copy (see Tested).

## Rosetta layers

The Rosetta CLI gets `jdbc:sap://<host>:<port>/?databaseName=<tenant>&encrypt=true&validateCertificate=true&currentschema=<schema>` (each property only when it applies; `validateCertificate=false` when the certificate is trusted), with the user and password as `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. It needs SAP's JDBC driver (`com.sap.db.jdbc.Driver`, Maven `com.sap.cloud.db.jdbc:ngdbc`) in its drivers folder.

## How queries run

- One connection per connection setting, reused between statements. The connection sets the schema (`SET SCHEMA`) and reads its connection id (`CURRENT_CONNECTION`) when it opens.
- SAP HANA runs one statement per call, so several statements in one run go one after the other and the grid shows the last result. A semicolon inside a string, a comment or a SQLScript block (`DO BEGIN ... END`, `CREATE PROCEDURE ... BEGIN ... END`) does not split.
- Integers beyond 2^53, `DECIMAL`, dates, times and timestamps come back as text, not rounded or moved into the computer's time zone. Binary values show as `0x...` hex, `CLOB` / `NCLOB` as text.
- **Stop** sends `ALTER SYSTEM CANCEL SESSION '<connection id>'` from a second connection; the first connection stays open. If SAP HANA refuses the cancel (it may need the `SESSION ADMIN` privilege for that user), the first connection is closed instead, which also ends the statement, and the next statement opens a new one.
- Notebooks: Studio's row cap is put on the query itself (`LIMIT n`), so an `ORDER BY` keeps its order. A query with its own `LIMIT`, `TOP`, `OFFSET` or `FETCH`, or one that is not a `SELECT` / `WITH`, keeps Studio's wrapper.
- The Data tree reads `SYS.TABLE_COLUMNS` and `SYS.VIEW_COLUMNS` (system tables left out), primary keys from `SYS.CONSTRAINTS`, foreign keys from `SYS.REFERENTIAL_CONSTRAINTS`; identity columns are marked as auto-increment.
- A connection that gets no answer within 30 seconds stops with a hint: SAP HANA Cloud accepts only the IP addresses allowed in the instance's connection settings.

## Tested

- 26 unit tests with a stand-in driver, including the dbt profile, the JDBC URL, several statements and SQLScript blocks, Stop (and Stop when the cancel is refused), the schema filter and the Data tree's keys.
- The bundled driver was run against closed ports and unknown hosts, to check the error messages.
- `dbt-saphanacloud` could not be installed (it is not on PyPI); dbt-core 1.12.8 was installed to check that dbt requires `database` and `schema` in every profile.

Not tested yet against a real SAP HANA server. There is no free public SAP HANA endpoint without signing up: SAP HANA Express's Docker image (`saplabs/hanaexpress`) starts only after agreeing to the SAP license, and an SAP HANA Cloud trial or free tier needs an SAP account. Both need the owner's yes. `tests/live.js` is ready (SAP HANA Express on port 39041 as `SYSTEM`, or SAP HANA Cloud with `SAPHANA_PORT=443` and `SAPHANA_SSL=1`) and includes a Stop test with `SQLSCRIPT_SYNC`'s `SLEEP_SECONDS(20)`.

## Logo

`assets/logo.svg` is a plain blue tile with the words "SAP HANA", made for this extension. It is not SAP's logo; SAP and SAP HANA are trademarks of SAP SE and are used only to name the connection.

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run build:vendor              # rebuild vendor/hdb.js from .build/package.json (needs npm)
npm run pack -- saphana           # from the repository root: builds dist/rosetta-studio.saphana-<version>.zip
```

`vendor/hdb.js` is `hdb` and its dependencies in one file, built with esbuild from the versions pinned in `.build/package-lock.json`. Their licenses are listed in `vendor/LICENSES.md`.
