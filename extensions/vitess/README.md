# Vitess / PlanetScale for Rosetta Studio

Adds **Vitess** as a database connection through vtgate, its MySQL-protocol front end: a cluster you run (the Vitess operator, your own vtgate, or the `vitess/vttestserver` Docker image) or **PlanetScale**, which runs Vitess.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **Vitess / PlanetScale** | `vitess` | [`mysql2`](https://www.npmjs.com/package/mysql2) 3.27, pure JavaScript, bundled | [`dbt-mysql`](https://pypi.org/project/dbt-mysql/) (`mysql`) plus the macros in `dbt-macros/vitess.sql` | `jdbc:mysql://host:3306/<keyspace>` (MySQL Connector/J) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its keyspaces in the Data tree, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## What is Vitess-specific

- **Keyspaces on top of the Data tree.** Each keyspace (sharded or not) is a top-level entry with its tables and views. vtgate answers `information_schema` from one shard and names that shard's own database (`vt_demo_-80`); the extension asks once per keyspace and puts the keyspace name back, and leaves out `_vt` and the `vt_` databases.
- **Vindexes.** In a sharded keyspace a column that a vindex uses shows it as a column property: `primary_vindex: hash (hash)` for the column that places the rows, `vindex: <name> (<type>)` for secondary (lookup) vindexes. Read with `SHOW VSCHEMA TABLES` and `SHOW VSCHEMA VINDEXES ON keyspace.table` (up to 300 tables per keyspace). Tables that vtgate only knows through schema tracking have no vindex and show none.
- **Show keyspaces and shards** (a button on the form): the server version, every keyspace with its shards in key-range order (`-80`, `80-`), and the tablets serving each shard by type (primary, replica, rdonly; not-serving ones counted), from `SHOW VSCHEMA KEYSPACES`, `SHOW VITESS_SHARDS` and `SHOW VITESS_TABLETS`. Where the server refuses `SHOW VITESS_TABLETS`, the panel says so; where it refuses `SHOW VSCHEMA KEYSPACES` (older Vitess), the keyspaces come from `SHOW DATABASES` and the shard names.
- **Keyspace picker:** **List keyspaces** fills it, with "(sharded: -80, 80-)" or "(unsharded)".
- **Tablet type:** primary (the default), replica or rdonly. The connection asks vtgate for `keyspace@replica` or `keyspace@rdonly`, so the SQL Editor and Notebooks read from replicas; a write there is refused with a note that writes need primary. dbt always uses the primary.
- **Workload:** OLTP (vtgate's default: a tablet returns at most its row limit, 10,000 rows by default, and stops a bigger result with "Row count exceeded") or OLAP (`SET workload = 'olap'`: results are streamed with no row limit). The "Row count exceeded" error comes with that advice.
- **Query timeout (ms):** `SET query_timeout = <ms>` on each connection; the tablet ends a statement that runs longer (0 keeps the server's own limit). A single statement can also use `SELECT /*vt+ QUERY_TIMEOUT_MS=5000 */ ...`.
- **Stop:** see "How queries run".
- **PlanetScale:** the form's **Server** choice. It fills in `aws.connect.psdb.cloud`, port 3306 and TLS with a checked certificate (always on: PlanetScale accepts TLS only), and its help points to the user name and password made on the console's Connect page.
- **AI help text** for the SQL assistant: keyspaces, vindexes and scatter queries, `VEXPLAIN PLAN`, `SHOW VITESS_SHARDS`, the OLTP row limit and OLAP, `QUERY_TIMEOUT_MS`, `@replica`, and that foreign and unique keys hold within one shard.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.vitess-<version>.zip` from this repository's `dist/` folder, and switch it on. The driver is inside the extension.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core on Python (the v1 engine), then the adapter `dbt-mysql`. Copy `dbt-macros/vitess.sql` into the project's `macros/` folder (see dbt below).
3. **Connections → Add**, pick Vitess / PlanetScale, fill in the form and press **Test Connection** (and **Show keyspaces and shards** if you like).

## The form

| Field | Default | Notes |
|---|---|---|
| Server | Vitess | Vitess (a vtgate you run) or PlanetScale. |
| Host | `localhost` | vtgate's host. PlanetScale: `aws.connect.psdb.cloud` or the host the console shows. |
| Port | `3306` | vtgate's MySQL port (`--mysql_server_port`; vttestserver: its `PORT` + 3). |
| User / Password | `root` / empty | vtgate's MySQL auth, if it has one (vttestserver takes any user). PlanetScale: the user name and `pscale_pw_...` password from the console. |
| Keyspace | empty | **List keyspaces** fills a picker. PlanetScale: the database name. dbt builds models here. |
| Tablet type | primary | primary, replica or rdonly. |
| Workload | OLTP | OLTP or OLAP. |
| Query timeout (ms) | 0 | 0 for the server's own limit. |
| Use TLS | Off | Vitess only; PlanetScale always uses TLS. **Trust the server certificate** for a self-signed vtgate certificate. |

The user name and password go to Studio's keystore and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`.

## dbt

- `profiles.yml` is written from the connection: `type: mysql`, `server`, `port`, `username` and `password` as `env_var` references (the password with an empty default), `schema` (the keyspace, without a tablet type), `ssl_disabled` and `threads: 4`.
- dbt-mysql 1.7.0 is the newest release and asks for dbt-core 1.7 (Python 3.8 to 3.11). There is no Vitess adapter.
- Copy `dbt-macros/vitess.sql` into the project's `macros/` folder. In an **unsharded** keyspace dbt-mysql works as on MySQL (one MySQL holds the keyspace); the macros only list relations under the keyspace name and write views in place. In a **sharded** keyspace dbt-mysql is wrong without them:
  - dbt-mysql builds a table with `CREATE TABLE ... AS SELECT`, which vtgate sends to every shard as it is. Each shard then builds the model from its own rows only: a `GROUP BY carrier` model over 8 flights gave 8 rows (AA and UA twice, one per shard) instead of 6, and the table had no vindex. With the macros the table is created empty from the query, gets a vindex in the vschema, and is filled with `INSERT ... SELECT`, which vtgate plans over all shards and routes row by row: 6 rows, each on the shard its vindex picks.
  - The vindex comes from the model's config: `{{ config(vindex="xxhash(customer_id)") }}` or `vindex="hash(id)"`; without it the first column with `xxhash`. The keyspace's vindex of that type is made on first use.
  - dbt-mysql lists relations from `information_schema`, which answers with the shard's database name (`vt_demo_-80`), so it never found the models it had built (an incremental model was rebuilt from scratch every run). The macros list them under the keyspace name.
  - A rename carries the vindexes to the new name and drops the old vschema entry; dbt's temporary and backup tables get the run's own suffix in sharded keyspaces, so an interrupted run never blocks the next.
  - Views: written in place with `CREATE OR REPLACE VIEW`. In a sharded keyspace vtgate routes views only when its tablets run with `--queryserver-enable-views`; without it a view is created but reads fail with "table not found" (materialize such models as tables). vtgate learns a changed view definition through schema tracking, a few seconds later.
- Limits that stay: a model's sources must be in its own keyspace (the empty `CREATE TABLE ... AS SELECT` runs on that keyspace's shards; a view across keyspaces is refused by vtgate). A sharded table built earlier without the macros has no vindex: drop it once and let dbt rebuild it. dbt-mysql's statements are not one atomic transaction across shards (vtgate's default transaction mode commits shard by shard). Incremental models, seeds and snapshots were not tested.
- A dbt project cloned or imported with a `mysql` profile may be matched to Studio's own MySQL connection rather than this one (not tested); a `server` ending in `.psdb.cloud` reads back as PlanetScale.

## Rosetta layers

The Rosetta CLI gets `jdbc:mysql://<host>:<port>/<keyspace>?sslMode=<mode>` (`DISABLED`, or `REQUIRED` / `VERIFY_IDENTITY` with TLS; PlanetScale always `VERIFY_IDENTITY`), with the user and password as `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. It needs MySQL Connector/J in its drivers folder. Not tested with the Rosetta CLI.

## How queries run

- One connection per connection setting (tablet type, workload and timeout included), reused between statements. Several statements in one run show the last result. Big integers and decimals come back as text, not rounded.
- vtgate turns literals into bind variables, so `SELECT 1` names its column `:vtg1`; give literals an alias.
- **Stop** sends `KILL QUERY <vtgate connection id>` from a second connection. vtgate accepts it only when it runs with `--allow-kill-statement`; then the statement really ends on its tablets. A default vtgate refuses KILL (`VT07001`); Stop then closes the connection, so Studio stops waiting at once and says so, and the statement may run on its tablets until the query timeout (the Query timeout field, or the tablet's own limit, 30 s in vttestserver). Closing the connection does not end it on the tablet: that was checked. The next statement opens a new connection.
- Notebooks: Studio's row cap is put on the query itself, so an `ORDER BY` keeps its order.

## Tested

- 29 unit tests with a stand-in driver: the session settings, tablet types, the dbt profile, the JDBC URL, both kinds of Stop, the keyspace tree with vindexes, the topology panel and the PlanetScale form.
- Live, against `vitess/vttestserver:mysql80` (Vitess with MySQL 8.0.43; keyspaces `demo` with 2 shards and `analytics` unsharded), 14 of 14 checks pass on both a default vtgate (Stop closes the connection) and one with `--allow-kill-statement --queryserver-enable-views` (Stop by `KILL QUERY`): Test Connection, typed rows, a notebook cell with a scatter aggregate, an error, the Data tree, the keyspace picker, vindexes in the Data tree, the topology panel, `@replica` reads and refused writes, the OLTP row limit and OLAP, the query timeout, Stop and `dbt debug`.
- dbt-mysql 1.7.0 (dbt-core 1.7.20) with the macros: `dbt debug`, `dbt run` (three tables in the sharded keyspace, one an aggregate; run twice) and `dbt test` (5 tests) pass; a table and a view in the unsharded keyspace too; a view in the sharded keyspace on a vtgate with `--queryserver-enable-views`.
- **Not tested: PlanetScale.** The PlanetScale settings (host, TLS, user and password, `@replica`) follow PlanetScale's documentation; no PlanetScale account was used. Which `SHOW VITESS_` commands PlanetScale answers, and whether it accepts `KILL QUERY`, is not known; the extension copes with refusals. Also not tested: TLS to a self-managed vtgate, the Rosetta CLI.
- No free public Vitess or PlanetScale server was found that works without signing up.

## Logo

`assets/logo.svg` is a neutral mark drawn for this extension. It is not the Vitess or PlanetScale logo.

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run build:vendor              # rebuild vendor/mysql2.js from .build/package.json (needs npm)
npm run pack -- vitess            # from the repository root: builds dist/rosetta-studio.vitess-<version>.zip
```

`vendor/mysql2.js` is `mysql2` and its dependencies in one file, built with esbuild from the versions pinned in `.build/package-lock.json`. Their licenses are listed in `vendor/LICENSES.md`.
