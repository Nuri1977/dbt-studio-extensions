# Firebolt for Rosetta Studio

Adds **Firebolt** as a database connection, in two ways:

- **Firebolt Core**: Firebolt's free, self-hosted engine (the `ghcr.io/firebolt-db/firebolt-core` Docker image). No login.
- **Firebolt Cloud**: an account at firebolt.io, reached with a service account's client ID and secret.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **Firebolt** | `firebolt` | Firebolt's HTTP API, with Node's own `http` and `https` (no driver to bundle) | [`dbt-firebolt`](https://pypi.org/project/dbt-firebolt/) (`firebolt`), maintained by Firebolt | `jdbc:firebolt:<database>?account=..&engine=..` (Firebolt JDBC driver 3) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its tables and views in the Data tree, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.firebolt-<version>.zip` from this repository's `dist/` folder, and switch it on.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core on Python (the v1 engine), then the adapter `dbt-firebolt`.
3. **Connections → Add**, pick Firebolt, choose Core or Cloud, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Firebolt | Firebolt Core | Core or Cloud; the fields below follow the choice. |
| Host / Port (Core) | `localhost` / `3473` | Where Firebolt Core runs. **Use HTTPS** for a Core behind TLS. |
| Account (Cloud) | | The account name, as in the Firebolt console. |
| Client ID / Client secret (Cloud) | | A service account's ID and secret (Govern → Service accounts). Kept in Studio's keystore. |
| Engine (Cloud) | | The engine that runs queries. Empty: the system engine, which answers metadata queries only. |
| Database | `firebolt` (Core) | **List databases** fills a picker. |
| Schema | `public` | Unqualified names look here first, and dbt builds models here. |

## dbt

- Core: `type: firebolt`, `url: http://<host>:<port>`, `database`, `schema`, `threads: 4`.
- Cloud: `type: firebolt`, `client_id` and `client_secret` as `env_var` references to the keystore, `account_name`, `engine_name`, `database`, `schema`, `threads: 4`.
- **Known limit of dbt-firebolt 1.11.0:** with Core it reads `url` only to choose Core, then connects to `localhost:3473` whatever the URL says. So dbt works with a Firebolt Core on this computer's port 3473 only. Studio itself uses the host and port on the form.
- dbt commands work on the **v1** (Python) engine only.

## Rosetta layers

Cloud: `jdbc:firebolt:<database>?account=<account>&engine=<engine>`, with the client ID and secret as `${db-user-<name>}` and `${db-password-<name>}`. Core: `jdbc:firebolt:<database>?url=<core url>`; the Core form of the URL was not checked against the driver. It needs the Firebolt JDBC driver 3 (Maven `io.firebolt:firebolt-jdbc`) in the Rosetta drivers folder.

## How queries run

- Core: each statement is a POST to `http://<host>:3473/?database=<db>&output_format=JSON_Compact`.
- Cloud: the client ID and secret get an access token from `id.app.firebolt.io`; the account's system engine URL comes from `api.app.firebolt.io`; `USE DATABASE` and `USE ENGINE` move the session to the chosen engine. The headers Firebolt sends back (`Firebolt-Update-Endpoint`, `Firebolt-Update-Parameters`, `Firebolt-Reset-Session`, `Firebolt-Remove-Parameters`) are followed, as Firebolt's own SDK does. An expired token is renewed once.
- The schema goes along as the `search_path` parameter.
- Big integers stay exact (kept as text when they do not fit a JavaScript number). Arrays and structs are shown as JSON.
- **Stop**: every statement carries a `query_label`; Stop looks it up in `information_schema.engine_running_queries`, sends `CANCEL QUERY WHERE query_id = '<id>'`, then drops the request.
- Notebooks: Studio's row cap is put on the query itself, so an `ORDER BY` keeps its order.
- The Data tree reads `information_schema.columns` and `tables`. Firebolt has no primary or foreign key constraints; the columns of a table's primary index are shown as its key.

## Tested

- 24 unit tests against a stand-in for both APIs: the Core request, the Cloud token, engine URL and `USE ENGINE` headers, results with big integers and arrays, several statements, errors, Stop by label, the Data tree, the dbt profiles and the JDBC URL.
- The API details were taken from `firebolt-sdk` 1.20.0 and `dbt-firebolt` 1.11.0 (installed to read them).

- Against Firebolt Core 4.31 in Docker (December 2026): `tests/live.js` passed 9 of 9, including Stop and `dbt debug` with dbt-firebolt 1.11.0, and the extension was tried in the Rosetta Studio desktop app (connection test, SQL Editor, Notebook, `dbt debug`; screenshots in `evidence/`).

Not tested yet against Firebolt Cloud, which needs an account. Core needs a lot of locked memory for its io_uring buffers; on a machine that caps it, see the note in `scripts/live/compose.yml`.

## Logo

`assets/logo.svg` is a plain "FB" lettermark drawn for this extension, not Firebolt's logo.

## Development

```
npm test                    # from this folder: node --test tests/*.test.js
npm run pack -- firebolt    # from the repository root: builds dist/rosetta-studio.firebolt-<version>.zip
```
