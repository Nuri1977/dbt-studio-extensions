# Microsoft SQL Server for Rosetta Studio

Adds **SQL Server** as a database connection: SQL Server 2016 and later, Azure SQL Database and Azure SQL Managed Instance.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **SQL Server** | `sqlserver` | [`mssql`](https://www.npmjs.com/package/mssql) 12 (on `tedious`), pure JavaScript, bundled | [`dbt-sqlserver`](https://pypi.org/project/dbt-sqlserver/) (`sqlserver`), community | `jdbc:sqlserver://host:1433;databaseName=...` (Microsoft JDBC Driver for SQL Server) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its tables and views in the Data tree (with primary and foreign keys), writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.sqlserver-<version>.zip` from this repository's `dist/` folder, and switch it on. Studio can now connect: the driver is inside the extension, nothing else is needed for the SQL Editor, Notebooks and the Data tree.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core on Python (the v1 engine), then the adapter `dbt-sqlserver`. The plain `dbt-sqlserver` package cannot connect by itself: it also needs the Python package **`mssql-python`** in the same environment (`pip install mssql-python`). That package brings Microsoft's ODBC library with it, so nothing else goes on the computer. Studio's dbt settings only install plain package names, so today this step is done by hand (see "Known gap" below).
3. **Connections → Add**, pick SQL Server, fill in the form and press **Test Connection**.

## The form

Host, port (1433), database, schema (`dbo` if empty; dbt builds models here), the sign-in method and its fields, **Encrypt** (on by default, required by Azure) and **Trust the server certificate** (for a local server with a self-signed certificate). Advanced: an ODBC driver name for dbt. Leave it empty to use `mssql-python`; fill it in (for example `ODBC Driver 18 for SQL Server`) to have dbt use `pyodbc` with a Microsoft ODBC driver installed on the computer instead (then `pyodbc` is the package to add).

| Sign in with | Fields | Node driver (`tedious`) | dbt `authentication` | JDBC `authentication` |
|---|---|---|---|---|
| SQL Server login | username, password | `default` | (none: SQL login) | (none) |
| Microsoft Entra ID: user and password | user, password, client ID, tenant ID (optional) | `azure-active-directory-password` | `ActiveDirectoryPassword` | `ActiveDirectoryPassword` |
| Microsoft Entra ID: service principal | tenant ID, client ID, client secret | `azure-active-directory-service-principal-secret` | `ServicePrincipal` | `ActiveDirectoryServicePrincipal` |
| Microsoft Entra ID: default credential | managed identity client ID (optional) | `azure-active-directory-default` | `auto` | `ActiveDirectoryDefault` |

- **Entra ID user and password** needs the client ID of an app registration that allows public client sign-in: `tedious` asks for one. It does not work for accounts with multi-factor sign-in; use the default credential with `az login` for those.
- **Default credential** tries, in order, the `AZURE_*` environment variables, a managed identity and the Azure CLI (`az login` on this computer).
- A service principal's client ID and secret are kept as the connection's user name and password, so they go to Studio's keystore with the other secrets.

The user name and password (or client ID and secret) go to Studio's keystore, as with Studio's own connections, and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`.

Named instances (`host\INSTANCE`) are not supported: enter the instance's TCP port instead, so Studio, dbt and the Rosetta CLI all reach the same server.

## dbt

- `profiles.yml` is written from the connection (`type: sqlserver`, `backend`, `server`, `port`, `database`, `schema`, `encrypt`, `trust_cert`, plus `driver` when the pyodbc backend is used), with `{{ env_var("db-user-<name>") }}` and `{{ env_var("db-password-<name>") }}` for the credentials (`client_id` and `client_secret` for a service principal).
- dbt commands work on the **v1** (Python) engine only. The v2 (Rust) engine has no SQL Server adapter, and Studio says so before a command runs.
- A dbt project that is cloned or imported with a `sqlserver` profile becomes a SQL Server connection; the secrets are asked for. A profile with no `backend` is read as pyodbc (dbt-sqlserver's own default), so its driver name is kept.
- **Known gap:** `adapterPackage` must be a plain PyPI name, so the extension cannot ask Studio for `dbt-sqlserver[mssql]`. Without `mssql-python` (or `pyodbc`) next to it, `dbt debug` fails with "The legacy `pyodbc` backend was requested, but the optional dependency `pyodbc` is not installed" or the same for `mssql-python`. A way for an extension to declare extra Python packages would close this in Studio.

## Rosetta layers

The Rosetta CLI gets `jdbc:sqlserver://<host>:<port>;databaseName=<database>;encrypt=...;trustServerCertificate=...`, plus `authentication=...` for Entra ID, with the user and password as `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. It needs Microsoft's JDBC driver jar (Maven `com.microsoft.sqlserver:mssql-jdbc`) in its drivers folder; Entra ID sign-in through JDBC also needs `msal4j` and `azure-identity` next to it.

## How queries run

- One connection pool per connection setting, reused between statements (an Entra ID sign-in fetches a token once) and closed after five idle minutes or when the extension is switched off. **Test Connection** always opens a fresh connection.
- A batch with several result sets shows the last one. A statement without rows shows the number of rows it changed.
- Columns with no name (`SELECT COUNT(*)`) are shown as `column1`, `column2`, ...; repeated names get `_2`, `_3`. Binary values are shown as `0x...` hex.
- No time limit on a statement; **Stop** cancels it on the server.

## Tested

Against SQL Server 2022 (Developer edition, Microsoft's `mcr.microsoft.com/mssql/server:2022-latest` container) with a SQL Server login, running the installed extension from its zip:

- Test Connection; a wrong password ("Login failed for user 'sa'") and a strict certificate check on a self-signed server both come back as clear errors.
- Queries: creating tables and views, inserts and updates with row counts, `bigint`, `decimal`, `datetime2`, `varbinary` (`0xCAFE`), Unicode text, repeated and unnamed columns, a batch with several result sets, a SQL error.
- **Stop** cancels a running `WAITFOR` and the connection keeps working.
- Data tree: tables and views with types, nullability, identity, primary keys and a foreign key.
- dbt 1.12 with `dbt-sqlserver` 1.12.3: `dbt debug` and `dbt run` (a table and a view) from the `profiles.yml` the extension writes, on both backends (`mssql-python` without any ODBC driver on the computer, and `pyodbc` with ODBC Driver 18).
- The JDBC URL with Microsoft JDBC Driver 12.8: connects, queries and lists tables.

Not tested yet:

- Inside Studio itself (the form, the tile, the SQL Editor and Data tree screens, Studio's SQL for the Data tree menu with `limit: 'top'` and bracket quoting).
- Microsoft Entra ID sign-in and Azure SQL Database / Managed Instance.
- The Rosetta CLI itself (only the JDBC URL was checked).

## Development

```
npm test                 # from this folder: node --test tests/*.test.js
npm run build:vendor     # rebuild vendor/mssql.js from .build/package.json (needs npm)
npm run pack -- sqlserver   # from the repository root: builds dist/rosetta-studio.sqlserver-<version>.zip
```

`vendor/mssql.js` is `mssql` and its dependencies (`tedious`, `@azure/identity`, ...) in one file, built with esbuild from the versions pinned in `.build/package-lock.json`. Their licenses are listed in `vendor/LICENSES.md`.
