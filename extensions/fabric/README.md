# Microsoft Fabric for Rosetta Studio

Adds **Microsoft Fabric** as a database connection: a Fabric **Warehouse**, or the read-only **SQL analytics endpoint** of a Lakehouse.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **Microsoft Fabric** | `fabric` | [`mssql`](https://www.npmjs.com/package/mssql) 12 (on `tedious`) with Microsoft Entra ID tokens from [`@azure/identity`](https://www.npmjs.com/package/@azure/identity) and [`@azure/msal-node`](https://www.npmjs.com/package/@azure/msal-node), pure JavaScript, bundled | [`dbt-fabric`](https://pypi.org/project/dbt-fabric/) (`fabric`), Microsoft | `jdbc:sqlserver://<endpoint>:1433;databaseName=...;authentication=...` (Microsoft JDBC Driver for SQL Server) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its tables and views in the Data tree, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL. **Find warehouses** lists the warehouses and Lakehouse SQL endpoints of a workspace through the Fabric REST API and fills in the form.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.fabric-<version>.zip` from this repository's `dist/` folder, and switch it on. The driver and the sign-in libraries are inside the extension.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core on Python (the v1 engine), then the adapter `dbt-fabric`. dbt-fabric 1.10 and later bring `mssql-python`, so no ODBC driver is needed on the computer.
3. **Connections → Add**, pick Microsoft Fabric, fill in the form and press **Test Connection**.

## The form

Fabric only accepts Microsoft Entra ID sign-in (no SQL logins).

| Sign in with | Fields | dbt `authentication` | JDBC `authentication` |
|---|---|---|---|
| Microsoft account in the browser (default) | account (optional), tenant ID (optional) | `ActiveDirectoryInteractive` | `ActiveDirectoryInteractive` |
| Service principal | tenant ID, client ID, client secret | `ActiveDirectoryServicePrincipal` | `ActiveDirectoryServicePrincipal` |
| Azure CLI (`az login`) | tenant ID (optional) | `CLI` | `ActiveDirectoryDefault` |
| Default credential | managed identity client ID, tenant ID (optional) | `ActiveDirectoryDefault` | `ActiveDirectoryDefault` |
| User and password | user, password, tenant ID (optional) | `ActiveDirectoryPassword` | `ActiveDirectoryPassword` |

- **Browser sign-in** opens the Microsoft sign-in page in the system browser once; the token is kept in memory and refreshed silently until Studio closes. It uses the Azure CLI's public client ID unless the advanced settings name your own app registration.
- **User and password** does not work for accounts with multi-factor sign-in; use the browser or `az login` for those.
- Then the **workspace** (optional), the **SQL connection string** (the warehouse's *Settings → SQL endpoint*, `xxxx.datawarehouse.fabric.microsoft.com`), the **warehouse** name and the **schema** (`dbo` if empty; dbt builds models here). **Find warehouses** fills these in from the workspace.
- Advanced: the port (1433), your own app's client ID for browser sign-in, and an ODBC driver name for dbt-fabric older than 1.10.

The user name and password (or client ID and secret) go to Studio's keystore when the form is saved, and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`.

## dbt

- `profiles.yml` is written from the connection (`type: fabric`, `server`, `port`, `database`, `schema`, `authentication`, `tenant_id`, `encrypt: true`, `trust_cert: false`, `retries`), with `{{ env_var("db-user-<name>") }}` and `{{ env_var("db-password-<name>") }}` for the credentials (`client_id` and `client_secret` for a service principal).
- dbt commands work on the **v1** (Python) engine only.
- dbt builds models in a Warehouse. A Lakehouse SQL analytics endpoint is read-only: queries and the Data tree work, dbt models do not.
- A dbt project that is cloned or imported with a `fabric` profile becomes a Microsoft Fabric connection; the secrets are asked for.

## Rosetta layers

The Rosetta CLI gets `jdbc:sqlserver://<endpoint>:1433;databaseName=<warehouse>;encrypt=true;trustServerCertificate=false;authentication=...`, with the user and password as `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. It needs Microsoft's JDBC driver jar (Maven `com.microsoft.sqlserver:mssql-jdbc`) plus `msal4j` and `azure-identity` for Entra ID sign-in.

## How queries run

- One connection pool per connection setting, reused between statements and closed after five idle minutes or when the extension is switched off. **Test Connection** always opens a fresh connection.
- A batch with several result sets shows the last one. Columns with no name are shown as `column1`, `column2`, ...; repeated names get `_2`, `_3`. Binary values are shown as `0x...` hex.
- Notebook cells: Studio caps a cell with `LIMIT n`, which T-SQL does not have. The extension turns that into `TOP (n)`, or `OFFSET 0 ROWS FETCH NEXT n ROWS ONLY` when the query sorts.
- A write on a Lakehouse SQL endpoint fails with a note that the endpoint is read-only.

## Tested

- 28 unit tests (`npm test`) with a fake driver, fake sign-in and a fake Fabric REST API: profiles for every sign-in method and back, the JDBC URL, queries, errors, Stop, the catalog, warehouse listing with paging and throttling, the notebook row cap and the form's keystore writes.
- Installed from the zip in Rosetta Studio 1.8.1 on Linux: tile, form, Test Connection, Find warehouses (Microsoft's sign-in service answered), Save, keystore entries, a new dbt project with its `profiles.yml` and Rosetta `main.conf`, and `dbt debug` with dbt-fabric 1.12.0 reading the profile.
- **Tested against a real Fabric warehouse**: a colleague of the owner tested the extension against a live Microsoft Fabric warehouse in December 2026, and it worked. There are no screenshots of that test in the repository yet.

The tile shows Microsoft Fabric's own product icon, from Microsoft's `@fabric-msft/svg-icons` package. Third-party licenses of the bundled packages and the icon are listed in `vendor/LICENSES.md`.
