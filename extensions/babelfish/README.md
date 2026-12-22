# Babelfish for PostgreSQL for Rosetta Studio

Adds **Babelfish for PostgreSQL** as a database connection: a PostgreSQL server that also speaks SQL Server's wire protocol (TDS) and T-SQL. Self-built, the community Docker images, or Babelfish on Amazon Aurora PostgreSQL.

A Babelfish server has two doors, and this extension uses both:

| Port | Language | Used for | Driver (bundled, pure JavaScript) |
|---|---|---|---|
| TDS (1433) | T-SQL | SQL Editor and Notebooks (default), Data tree, pickers | [`mssql`](https://www.npmjs.com/package/mssql) 12.8 (tedious) |
| PostgreSQL (5432) | PostgreSQL SQL | dbt ([`dbt-postgres`](https://pypi.org/project/dbt-postgres/)), `-- babelfish: postgres` statements, Stop, the Data tree's second look | [`pg`](https://www.npmjs.com/package/pg) 8.23 |

| Tile | Type | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|
| **Babelfish for PostgreSQL** | `babelfish` | `dbt-postgres` (`postgres`) | `jdbc:postgresql://host:5432/babelfish_db?currentSchema=<mapped schema>` |

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.babelfish-<version>.zip` from `dist/`, and switch it on. Both drivers are inside the extension.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core, then `dbt-postgres`.
3. **Connections → Add**, pick Babelfish for PostgreSQL, fill in the form, press **Check server**, then **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | Aurora: the cluster endpoint. |
| TDS port | `1433` | T-SQL. |
| PostgreSQL port | `5432` | dbt, PostgreSQL statements and Stop need it. |
| User / Password | `babelfish_user` / empty | One login for both ports (the Docker image: `babelfish_user` / `12345678` unless started with `-u`/`-p`). |
| Database | `master` | The T-SQL database. **List databases** reads `sys.databases`. |
| Schema | `dbo` | The T-SQL schema. **List schemas** shows each schema with its PostgreSQL name (`dbo  (PostgreSQL: demo_dbo)`) and reads the migration mode. |
| Query language | T-SQL | The default for the SQL Editor and Notebooks: T-SQL (TDS port) or PostgreSQL (PostgreSQL port). |
| Encrypt | off | TLS on the TDS port. A Babelfish server without TLS refuses it ("did not negotiate encryption"); Aurora has TLS. |
| PostgreSQL side → PostgreSQL database | `babelfish_db` | Where Babelfish was set up (`babelfishpg_tsql.database_name`). |
| PostgreSQL side → Migration mode | `single-db` | Set when Babelfish was set up; Check server and List schemas read it from the server. |
| PostgreSQL side → PostgreSQL schema | from the server | The schema dbt builds in. Filled from the server's map; empty means the naming rule. |
| PostgreSQL side → SSL mode | `disable` | As libpq. Aurora: `require` or `verify-full`. |

**Check server** answers in one line, for example: `TDS: Babelfish 6.1.0 (SQL Server 12.0.2000.8), multi-db mode, database demo. PostgreSQL 18.4: database babelfish_db, schema demo_dbo.`

The user name and password go to Studio's keystore. Saving also stores the PostgreSQL database as `db-dbname-<name>` and the PostgreSQL schema as `db-schema-<name>`.

## T-SQL names and PostgreSQL schemas

Every T-SQL database and schema is one PostgreSQL schema in the Babelfish database. The server keeps the map in `sys.babelfish_namespace_ext`; the extension reads it, and falls back to Babelfish's rule:

| Migration mode | `demo.dbo` | `demo.sales` | `master.dbo` |
|---|---|---|---|
| multi-db | `demo_dbo` | `demo_sales` | `master_dbo` |
| single-db (one user database) | `dbo` | `sales` | `master_dbo` |

## Queries

- Statements run as T-SQL on the TDS port, or as PostgreSQL when that is the connection's language.
- A statement whose **first line** is `-- babelfish: postgres` runs on the PostgreSQL port (search path: the mapped schema, then `public`); `-- babelfish: tsql` does the opposite. This works in notebook cells too.
- The Data tree menu writes T-SQL (`SELECT TOP 100 * FROM [dbo].[flights]`), so it runs as T-SQL unless the connection's language is PostgreSQL.
- Notebook row caps: T-SQL gets `TOP (n)`, or `OFFSET 0 ROWS FETCH NEXT n ROWS ONLY` when the query sorts; PostgreSQL gets `LIMIT n` on the query itself.
- T-SQL Babelfish refuses gets a hint. Example:

  ```
  'MERGE' is not currently supported in Babelfish
  HINT: Babelfish does not support MERGE. Write it as UPDATE ... FROM plus INSERT ... WHERE NOT EXISTS, or run MERGE as PostgreSQL (first line: -- babelfish: postgres).
  ```

  Checked live on Babelfish 6.1: MERGE, WAITFOR, PARSE, FOR XML EXPLICIT, FOR BROWSE, CREATE FULLTEXT CATALOG, geography, hierarchyid, columnstore indexes (with the escape hatch command `EXEC sp_babelfish_configure 'escape_hatch_index_columnstore', 'ignore'`), CREATE XML SCHEMA COLLECTION, ALTER DATABASE, BACKUP and OPENQUERY (linked servers need a build with the TDS client library).

## Stop

Babelfish does not stop a running statement on a TDS cancel ("attention"): the client gives up after 5 seconds and the statement goes on in the server. So **Stop** on a T-SQL statement:

1. cancels the session's server process through the PostgreSQL port: `@@SPID` is the PostgreSQL backend id, and `pg_cancel_backend` from the T-SQL side is refused ("permission denied"), so it goes through the PostgreSQL port with the same login. The session stays open.
2. without the PostgreSQL port: `KILL <spid>` from a second TDS session (ends that session; the next statement opens a new one).
3. last resort: the TDS cancel.

PostgreSQL statements are stopped with `pg_cancel_backend` from a second connection. Each connection keeps one TDS session, so statements run one after another, as in a query window.

## Data tree

Read from the T-SQL catalog of the connection's database (`sys.objects`, `sys.columns`, primary keys, foreign keys, identity columns), shown by T-SQL schema. Every column carries `postgres_schema` (its PostgreSQL schema).

Babelfish lists a table in the T-SQL catalog only when the schema's owner role (`<database>_dbo`, or `dbo` in single-db mode) owns it. A table made on the PostgreSQL port, such as a dbt model, belongs to the login: T-SQL can query it (`SELECT * FROM dbo.stg_flights`) but `sys.tables` and `INFORMATION_SCHEMA` do not show it. The Data tree adds those tables from the PostgreSQL side and marks their columns with `tsql_catalog: not listed (owner ...)`. Babelfish's own views (`sysdatabases`, msdb's policy views) are left out. Without the PostgreSQL port the tree is the T-SQL catalog alone.

## dbt

```yaml
type: postgres
host: <host>
port: 5432                     # the PostgreSQL port
user: '{{ env_var("db-user-<name>") }}'
pass: '{{ env_var("db-password-<name>", "") }}'
dbname: babelfish_db           # the PostgreSQL database
schema: demo_dbo               # the mapped schema of demo.dbo (multi-db)
sslmode: disable
threads: 4
```

- Sources are the mapped schemas (`schema: demo_dbo`, `schema: demo_sales`).
- Babelfish's T-SQL types (`nvarchar`, `datetime2`, `bit`) are types in its `sys` schema; cast them to plain PostgreSQL types in staging models (`carrier::text`, `dep_time::timestamp`, `on_time::int = 1`).
- Build in schemas that T-SQL knows. A schema dbt creates on its own (for example `demo_dbo_staging` from a custom schema) is not mapped to any T-SQL schema, so T-SQL cannot reach it. Create the schema in T-SQL first (`CREATE SCHEMA staging` in `demo` gives `demo_staging`) and point the model there.
- To have T-SQL list a model in `sys.tables` too, hand it to the schema's owner role in a post-hook (the login must be allowed to, as a superuser or member of that role is):

  ```sql
  {{ config(materialized='table', post_hook="ALTER TABLE {{ this }} OWNER TO demo_dbo") }}
  ```

- `dbt-sqlserver` over the TDS port is not what this extension writes and was not tried.

## Tested

- Babelfish 6.1.0 on PostgreSQL 18.4, the community Docker image `jonathanpotts/babelfishpg` in multi-db mode (and the schema map in single-db mode); dbt-core 1.12.8 with dbt-postgres 1.11.0 (`dbt debug`, `dbt run`, `dbt test`).
- Not tested: Babelfish on Amazon Aurora PostgreSQL or Alibaba Cloud (no account), TLS on the TDS port (the image has none), the `verify-*` SSL modes, the Rosetta CLI JDBC URL, and Stop for a login that is not a superuser (`pg_cancel_backend` and `KILL` may then be refused, leaving the TDS cancel).
- No free public Babelfish server without sign-up was found.

## Tests

`npm test` runs the unit tests (stand-ins for both drivers). The live tests (`tests/live.js`, profile `babelfish` in `scripts/live`) need a Babelfish server: `BABELFISH_HOST`, `BABELFISH_PORT` (TDS), `BABELFISH_PG_PORT`, `BABELFISH_USER`, `BABELFISH_PASSWORD`; `BABELFISH_DBT` for `dbt debug`.
