# Azure Data Explorer (Kusto) for Rosetta Studio

Adds **Azure Data Explorer (Kusto)** as a database connection: a cluster in Azure (`https://<cluster>.<region>.kusto.windows.net`) or the Kusto emulator (`mcr.microsoft.com/azuredataexplorer/kustainer-linux`) in Docker.

| Tile | Type | Queries run through | dbt adapter |
|---|---|---|---|
| **Azure Data Explorer (Kusto)** | `kusto` | The Kusto REST API with Node's `http` and `https`: queries at `/v2/rest/query`, management commands at `/v1/rest/mgmt` | None (no adapter on PyPI) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs KQL, Kusto's T-SQL subset and management commands in the SQL Editor and Notebooks (with **Stop**), shows databases, tables, external tables, materialized views and functions with their columns in the Data tree, and lists the cluster's databases in the form.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.kusto-<version>.zip` from this repository's `dist/` folder, and switch it on. There is no driver to install: the extension talks to the REST API itself.
2. **Connections → Add**, pick Azure Data Explorer (Kusto), fill in the form and press **Test Connection**. It signs in and runs `print ok=1` in the database.

## The form

| Field | Default | Notes |
|---|---|---|
| Cluster URL | `http://localhost:8080` | A cluster in Azure: `https://<cluster>.<region>.kusto.windows.net` (`https://` is added when left out). The emulator answers plain `http://` on its port. A URL pasted with a database (`https://<cluster>.kusto.windows.net/MyDatabase`) fills the Database field. |
| Database | `NetDefaultDB` | The database queries and commands run in. The emulator starts with `NetDefaultDB`. **List databases** shows the databases the sign-in can see (`.show databases`). |
| Sign in with | No sign-in | See below. |
| Query timeout (seconds) | (the cluster's default, 4 minutes) | Under **Advanced settings**. Sent as the `servertimeout` request option; the cluster ends a query that runs longer. |
| Azure CLI path | (`az` on the PATH) | Under **Advanced settings**, with the Azure CLI sign-in only. |

### Sign-in

| Choice | What it sends |
|---|---|
| **No sign-in** | Nothing. For the Kusto emulator, which takes no sign-in. |
| **Access token** | `Authorization: Bearer <token>`: a Microsoft Entra ID access token for the cluster, for example from `az account get-access-token --resource https://<cluster>.<region>.kusto.windows.net`. Such a token expires after about an hour. Stored in Studio's keystore (`db-token-<name>`). |
| **App registration (client secret)** | Tenant, client ID and client secret of an app registration that has a role on the database. The extension asks `login.microsoftonline.com/<tenant>/oauth2/v2.0/token` for a token (client credentials, scope `<cluster>/.default`) and keeps it until five minutes before it expires. The secret is stored in the keystore (`db-password-<name>`). |
| **Azure CLI on this computer** | Runs `az account get-access-token --resource <cluster>` (with `--tenant` when the Tenant field is set) after you have run `az login`, and keeps the token until shortly before it expires. |

Only the emulator (no sign-in) was tested live; the three Microsoft Entra ID sign-ins are tested with stand-ins for the token endpoint and the Azure CLI, not against a cluster in Azure.

## dbt

There is no dbt adapter for Azure Data Explorer on PyPI (`dbt-kusto`, `dbt-adx`, `dbt-azuredataexplorer` and similar names do not exist, checked December 2026), so the connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## How queries run

The editor's text goes to the cluster as one request. What it is depends on how it starts (blank lines and `//` or `--` comments skipped):

- **A dot**: a management command (`.show tables`, `.create table`, `.ingest inline`, `.show queries`...), sent to `/v1/rest/mgmt`; the grid shows its first table. One command a run; use `.execute database script <| ...` for several.
- **`SELECT` or `WITH`**: **Kusto's T-SQL subset**, sent to `/v2/rest/query` with the request option `query_language: sql`. This is what Studio writes for the Data tree menu (`SELECT TOP 100 * FROM [demo].[Flights];`). Kusto's T-SQL reads `[database].[table]` only in the database of the request, so a T-SQL run whose `FROM` and `JOIN` names all name one database (other than `dbo`) is sent to that database.
- **Anything else**: **KQL**, the Kusto Query Language, the database's own query language, sent to `/v2/rest/query`. `let` statements and several tabular statements separated by `;` run in one request; the grid shows the last primary result.

```kusto
Flights
| summarize flights = count(), avg_delay = avg(delay_minutes) by carrier
| order by avg_delay desc
```

- A result shows at most **10,000 rows**: each query asks the cluster for no more (`truncationmaxrecords`), and the cut the cluster reports (`E_QUERY_RESULT_SET_TOO_LARGE`) is not shown as an error.
- Values keep Kusto's types (`string`, `int`, `long`, `real`, `decimal`, `bool`, `datetime`, `timespan`, `guid`, `dynamic`): numbers stay numbers, and `long` values past 2^53 stay text so no digit is lost; `decimal`, `datetime`, `timespan` and `guid` are the text Kusto sends; `dynamic` values are JSON text.
- Errors show Kusto's own words, the inner error when there is one, as in `Semantic error: SEM0100: 'where' operator: Failed to resolve scalar expression named 'no_such_column'`, with a hint for a missing database, a refused sign-in, a principal without access, a closed port, a wrong scheme or the query timeout.
- Another database of the same cluster: `database("logs").Events | take 10` in KQL.

### Notebooks

Studio caps a notebook cell with `SELECT * FROM (<cell>) AS rs_result LIMIT n`, which neither KQL nor Kusto's T-SQL can run. The extension takes the wrapper off and runs the cell as written, with n as the most rows the cluster sends (`truncationmaxrecords`) and shows, so an `order by` in the cell holds and a management command in a cell still runs.

### Stop

Every request carries a client request id of its own (`x-ms-client-request-id: RosettaStudio;<uuid>`). **Stop** sends `.cancel query "<id>"` to the cluster and drops the request; the grid reads `Query cancelled`. Seen on the emulator: the cluster answers `RunningQueryCanceled: true` and `.show queries` lists the query as `Cancelled` with `E_QUERY_CANCELLED`. A management command cannot be cancelled this way; Stop only drops its request.

### Data tree

From `.show databases schema as json` (one command; on a cluster that refuses it for the sign-in, `.show databases` and `.show database <name> schema as json` for each database):

- Each database is a schema. Tables are tables, external tables are `EXTERNAL TABLE`, materialized views are views, and functions without parameters are views too (query them as `DelayedFlights()` in KQL); their columns come from one `<function>() | getschema` query each, which runs no data. Functions with parameters are left out.
- Columns keep their order and their Kusto types. Kusto has no primary or foreign keys.

## Tested

- 27 unit tests with a stand-in for the REST API: the request and its headers, how a run is sent (KQL, T-SQL and its database, commands), v1 and v2 answers, big `long` values, the notebook cap and the 10,000-row cap, the query timeout, errors, Stop's `.cancel query`, the three Microsoft Entra ID sign-ins (bearer token, client credentials with the token kept, Azure CLI with its errors), the Data tree and its fallback, the database picker, the form and the keystore.
- Live, against the Kusto emulator (`mcr.microsoft.com/azuredataexplorer/kustainer-linux:latest`, engine 1.0.9844.12291, build 2026.12.14) in Docker: 14 of 14 checks pass (a table, rows ingested inline and a function made with management commands, Test Connection, typed rows with a `long` past 2^53, `decimal`, `datetime` and `dynamic`, a notebook cell, clear errors that name the column, the Data tree with the function as a view and its columns, the database picker, the Data tree menu's T-SQL from the same and from another database, `.show tables` and `.show table ... cslschema`, the notebook cap and the 10,000-row cap, the query timeout, and Stop with the cluster's own `RunningQueryCanceled: true`).
- The emulator needs more than a 2 GB memory limit: at 2 GB it refuses queries with `LowMemoryCondition` ("Engine under memory pressure") and can stop; with a 3 GB limit it runs in about 500 MB.
- Not tested: a cluster in Azure and its sign-ins (needs an Azure subscription). The public `help.kusto.windows.net` cluster needs a Microsoft Entra ID sign-in, so no server that takes queries without signing up was found.

## Logo

`assets/logo.svg` is a plain indigo tile with the letters ADX drawn for this extension. It is not Microsoft's Azure Data Explorer logo.

## Development

```
npm test                         # from this folder: node --test tests/*.test.js
npm run pack -- kusto            # from the repository root: builds dist/rosetta-studio.kusto-<version>.zip
```
