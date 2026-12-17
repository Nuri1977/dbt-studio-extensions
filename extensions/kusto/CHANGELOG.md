# Changelog

## 0.1.0

- Azure Data Explorer (Kusto) connection, for a cluster in Azure or the Kusto emulator in Docker: tile, form (cluster URL, database with a "List databases" picker, sign-in; query timeout and the Azure CLI path under Advanced settings), test (`print ok=1`), SQL Editor and Notebooks, Data tree.
- Talks to the Kusto REST API with Node's own `http` and `https`, so it bundles no driver: queries at `/v2/rest/query` (frames, last primary result), management commands at `/v1/rest/mgmt`.
- KQL by default; a run that starts with `SELECT` or `WITH` goes to Kusto's T-SQL subset (the Data tree menu's `SELECT TOP 100 * FROM [database].[table]` runs, also from another database); a run that starts with a dot is a management command.
- Results keep Kusto's types, with `long` values past 2^53 exact (text) and `dynamic` values as JSON text; up to 10,000 rows, asked for with `truncationmaxrecords`. Studio's notebook wrapper is taken off and its cap becomes the cell's row limit.
- Stop sends `.cancel query` with the request's own client request id and drops the request; an optional query timeout is sent as `servertimeout`.
- Sign-in: none (the emulator), a Microsoft Entra ID access token, an app registration (client secret, token from login.microsoftonline.com) or the Azure CLI (`az account get-access-token`). Secrets go to Studio's keystore.
- Data tree: databases as schemas, with tables, external tables, materialized views and functions without parameters (as views, columns from `getschema`), from `.show databases schema as json`.
- No dbt profile (no dbt adapter for Kusto).
- Tested live on the Kusto emulator (engine 1.0.9844.12291).
