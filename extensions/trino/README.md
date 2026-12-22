# Trino, Starburst and Presto for Rosetta Studio

Adds **Trino** as a database connection, with one form for open source Trino, Starburst Enterprise, Starburst Galaxy and Presto.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **Trino** | `trino` | The engine's HTTP client protocol (`POST /v1/statement`), with Node's own `http`/`https`: nothing to install | [`dbt-trino`](https://pypi.org/project/dbt-trino/) (`trino`), maintained by Starburst | `jdbc:trino://host:port/catalog/schema` (Trino JDBC driver), `jdbc:presto://...` for Presto |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**, which also cancels the query on the cluster), shows the tables and views of its catalog in the Data tree, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.trino-<version>.zip` from this repository's `dist/` folder, and switch it on. Studio can now connect: the extension speaks Trino's HTTP protocol itself, so nothing else is needed for the SQL Editor, Notebooks and the Data tree.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core on Python (the v1 engine), then the adapter `dbt-trino`. For OAuth 2.0 with dbt, also `pip install 'trino[external-authentication-token-cache]'` next to it, so dbt keeps the token between commands.
3. **Connections → Add**, pick Trino, fill in the form and press **Test Connection**.

## The form

| Field | Notes |
|---|---|
| Server | Trino, Starburst Enterprise, Starburst Galaxy or Presto. Galaxy sets HTTPS and port 443; Presto sends `X-Presto-*` headers in place of `X-Trino-*`. |
| Host, Port | The coordinator, without `https://`. 8080 by default, 443 with HTTPS. Galaxy: `account-cluster.trino.galaxy.starburst.io`. |
| Use HTTPS | Needed for every sign-in with a secret: Trino only accepts passwords and tokens over HTTPS. |
| Sign in with | See below. |
| Catalog | Required. The default catalog; the Data tree shows its schemas. **List catalogs** asks the server (`SHOW CATALOGS`). |
| Schema | Required. The default schema; dbt builds models here. **List schemas** asks the server (`SHOW SCHEMAS FROM <catalog>`). |
| Verify the server certificate | On by default. Off for a test server with a self-signed certificate. |
| Advanced: Role | A system role, sent as `X-Trino-Role: system=ROLE{role}` (Starburst built-in access control). |
| Advanced: Session properties | `name=value` pairs separated by commas, sent as `X-Trino-Session` (for example `query_max_run_time=1h, hive.compression_codec=ZSTD`). |
| Advanced: Schemas shown in the Data tree | Names separated by commas. Empty shows every schema of the catalog; a big Hive or Iceberg catalog is faster with a short list. |
| Advanced: CA certificate file | A PEM file, for a cluster whose certificate is signed by your own authority. |

| Sign in with | Fields | Studio sends | dbt `method` | JDBC |
|---|---|---|---|---|
| User name only | username | `X-Trino-User` | `none` | `user` |
| User name and password | username, password | HTTP basic (Trino checks LDAP, a password file, or Galaxy's accounts) | `ldap` | `user`, `password` |
| JSON Web Token | token, username (optional) | `Authorization: Bearer <token>` | `jwt` (`jwt_token`) | `accessToken=${db-token-<name>}` |
| OAuth 2.0 in the browser | username (optional) | Trino's external authentication: Studio opens the sign-in page in your browser and waits for the token | `oauth` | `externalAuthentication=true` |

- **Starburst Galaxy**: the username is your login with the role after a slash, `you@company.com/accountadmin`.
- **OAuth 2.0** has to be switched on for the cluster. The token is kept in memory for the rest of the Studio session and never written to disk; dbt and the Rosetta CLI sign in on their own.
- The user name, password and token go to Studio's keystore, as with Studio's own connections, and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`.

## dbt

- `profiles.yml` is written from the connection: `type: trino`, `method`, `host`, `port`, `database` (the catalog), `schema`, `http_scheme`, `user`, `password` or `jwt_token` as `{{ env_var("db-...-<name>") }}`, and `cert`, `roles` and `session_properties` when they are set.
- dbt commands work on the **v1** (Python) engine only. The v2 (Rust) engine has no Trino adapter, and Studio says so before a command runs.
- **Presto**: dbt-presto is archived (dbt Labs, December 2023) and dbt-trino sends Trino headers that Presto does not read, so dbt projects cannot use a Presto connection. The SQL Editor, Notebooks and the Data tree work.
- A dbt project that is cloned or imported with a `trino` profile becomes a Trino connection; secrets are asked for. Kerberos and certificate sign-in are not in the form: such a profile comes in as "User name only", to be finished by hand.

## Rosetta layers

The Rosetta CLI gets `jdbc:trino://<host>:<port>/<catalog>/<schema>`, with `SSL=true` (and `SSLVerification=NONE` or `SSLTrustStorePath=<CA file>`), `accessToken`, `externalAuthentication`, `roles`, `sessionProperties` and `source` as set. The user and password are `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. It needs the Trino JDBC driver jar (Maven `io.trino:trino-jdbc`) in its drivers folder, or `com.facebook.presto:presto-jdbc` for Presto. Whether the Rosetta CLI can generate layers from Trino is not confirmed yet.

## How queries run

- One statement per run; a trailing `;` is removed (Trino refuses it).
- The extension follows `nextUri` until the query ends, retries 502, 503 and 504 answers and waits on 429 as the protocol asks. **Stop** sends `DELETE` to the query so the cluster stops it.
- `BIGINT` values past 2^53 are shown as text, so no digits are lost. `ARRAY`, `MAP`, `ROW` and `JSON` values are shown as JSON text. Repeated column names get `_2`, `_3`.
- A statement without rows (`INSERT`, `DELETE`, `CREATE`) shows the number of rows it changed, where Trino reports it.
- The Data tree reads the catalog's `information_schema.tables` and `information_schema.columns`. Trino has no primary keys there, so none are shown.

## Not tested yet

There was no Trino cluster where this was built. The tests run the extension against a stand-in coordinator (`tests/fakeTrino.js`) over real HTTP and HTTPS: paging, errors, retries, Stop, each sign-in method including the OAuth 2.0 handshake, certificate checks, the Data tree queries, the pickers, the dbt profiles and the JDBC URLs. Still to try against real servers:

- Trino (for example the `trinodb/trino` container with the `tpch` catalog): test, queries, Stop, Data tree, `dbt debug` and `dbt run` with `dbt-trino`, Rosetta layers.
- Starburst Galaxy with a password and with OAuth 2.0, and Starburst Enterprise with a role.
- Presto (`prestodb/presto`).
- The form inside Studio, including the catalog and schema pickers.

## Development

```
npm test                  # from this folder: node --test tests/*.test.js
npm run pack -- trino     # from the repository root: builds dist/rosetta-studio.trino-<version>.zip
```
