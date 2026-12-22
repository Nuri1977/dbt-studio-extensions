# PolarDB-X for Rosetta Studio

Adds **PolarDB-X**, Alibaba's distributed MySQL-compatible database, as a database connection: the open-source release (the `polardbx/polardb-x` Docker image or a Kubernetes cluster from the PolarDB-X operator) or a managed instance. PolarDB-X speaks the MySQL protocol.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **PolarDB-X** | `polardbx` | [`mysql2`](https://www.npmjs.com/package/mysql2) 3.27, pure JavaScript, bundled | [`dbt-mysql`](https://pypi.org/project/dbt-mysql/) (`mysql`) plus the macros in `dbt-macros/` | `jdbc:mysql://host:3306/<database>` (MySQL Connector/J) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its tables and views in the Data tree with how each table is spread over the cluster, writes the dbt project's `profiles.yml` and its fix macros, and gives the Rosetta CLI a JDBC URL.

## What is special about PolarDB-X here

- **Database modes.** Each PolarDB-X database is in AUTO mode (`CREATE DATABASE d MODE='auto'`: MySQL partitioning syntax, `BROADCAST` and `SINGLE` tables, table groups) or in the older DRDS mode (`DBPARTITION BY ... TBPARTITION BY ...`). **List databases** shows the mode next to each database (`demo (AUTO)`), and the form says what the chosen database's mode means.
- **How tables are spread, in the Data tree.** Each column of a table carries these column properties:
  - `database_mode`: `auto` or `drds`;
  - `polardbx_table`: `partitioned`, `broadcast` (a full copy on every data node) or `single` (one data node);
  - `partition_by`: for example `KEY(id), 4 partitions`, `RANGE COLUMNS(dep_date), 3 partitions`, or in DRDS mode `DBPARTITION BY HASH(id), 8 databases; TBPARTITION BY HASH(id), 2 tables each`. A table without a primary key is partitioned by a hidden row id, shown as `KEY(hidden row id)`;
  - `partition_key: true` on the columns the partitioning uses;
  - `table_group`: the AUTO-mode table group (tables of one group join on the data nodes);
  - `global_index`: the global secondary indexes on that column.
  They are read from `information_schema.PARTITIONS_META` (AUTO mode), `SHOW RULE` (DRDS mode) and `SHOW GLOBAL INDEX`. The tables PolarDB-X keeps for global indexes are not listed.
- **Check server.** A button on the form: the product and the versions of the compute node (CN), data node (DN), CDC and metadata store (GMS) from `POLARDB_VERSION()`, the compute nodes (`SHOW MPP`), the data nodes and whether they are healthy (`SHOW STORAGE`), and the chosen database's mode. A server that hides these statements still answers with its version.
- **Help for the SQL assistant**: partitioning clauses of both modes, `BROADCAST` / `SINGLE`, table groups, global secondary indexes, `EXPLAIN` / `EXPLAIN SHARDING` / `SHOW TOPOLOGY`, and that PolarDB-X has no temporary tables.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.polardbx-<version>.zip` from this repository's `dist/` folder, and switch it on. The driver is inside the extension.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core on Python (the v1 engine), then the adapter `dbt-mysql`.
3. **Connections → Add**, pick PolarDB-X, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | The compute node, or the load balancer in front of the compute nodes. |
| Port | `3306` | 3306 on a managed instance and with the Kubernetes operator; **8527** for the all-in-one Docker image. |
| User / Password | `polardbx_root` / empty | The Docker image's login is `polardbx_root` / `123456`. |
| Use TLS | Off | With **Trust the server certificate** for a self-signed one. |
| Database | empty | **List databases** fills a picker with each database's mode (`information_schema`, `performance_schema`, `mysql`, `sys`, `polardbx`, `__cdc__` and `metadb` left out). dbt builds models here. |

The user name and password go to Studio's keystore and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`.

## dbt

- `profiles.yml` is written from the connection: `type: mysql`, `server`, `port`, `username` and `password` as `env_var` references (the password with an empty default), `schema` (the database), `ssl_disabled` and `threads: 4`.
- dbt-mysql needs three fixes on PolarDB-X. They are in one file, `dbt-macros/polardbx_dbt_fixes.sql`. When a dbt project's connection is set to a PolarDB-X connection, the extension writes it into the project as `macros/polardbx_dbt_fixes.sql`; a file of that name you wrote yourself is never overwritten, and the unchanged file is removed when the project moves to another kind of connection. On a Studio without the dbt extension's project steps, copy the file into the project's `macros/` folder yourself.
  1. **Views.** PolarDB-X cannot `RENAME TABLE` a view ("Unknown table '...__dbt_tmp'"), and dbt-mysql builds a view as `<model>__dbt_tmp` and renames it. The macro writes the view in place with `CREATE OR REPLACE VIEW`.
  2. **Tables.** `CREATE TABLE ... AS SELECT` with `COUNT()` and `GROUP BY` fails on PolarDB-X 2.4.0 ("Failed to execute the DDL task. Caused by: Index 3 out of bounds for length 3"). The macro puts the model's query in a derived table (`select * from ( ... ) as dbt_polardbx_model`), which works. A failed `CREATE TABLE ... AS SELECT` leaves an empty table behind on that build.
  3. **Incremental models.** PolarDB-X has no temporary tables ("Do not support temporary table"), and dbt-mysql loads new rows into one. The macro's incremental materialization uses an ordinary `<model>__dbt_tmp` table and drops it at the end of the run.
- A table model has no primary key, so PolarDB-X partitions it by a hidden row id (the Data tree shows `KEY(hidden row id)`).
- Tested with dbt-mysql 1.7.0 (dbt-core 1.7.20).

## Rosetta layers

The Rosetta CLI gets `jdbc:mysql://<host>:<port>/<database>?sslMode=<mode>` (`DISABLED`, or `REQUIRED` / `VERIFY_IDENTITY` with TLS), with the user and password as `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. It needs MySQL Connector/J in its drivers folder. Not tested against PolarDB-X.

## How queries run

- One connection per connection setting, reused between statements. Several statements in one run are split by the extension (at semicolons outside strings, quoted names, comments and hints) and sent one by one on that connection, and the last result is shown: PolarDB-X answers a multi-statement packet with packets out of order. So `USE other_db; SHOW RULE` works in one run. Line comments in front of a statement are left out, because PolarDB-X refuses `-- note` followed by `USE ...`; block comments stay, so hints such as `/*+TDDL: ... */` reach the server.
- **Stop** sends `KILL QUERY <connection id>` from a second connection. A stopped distributed query ends with `ERR_USER_CANCELED` (PXC-8002, "Query was canceled"); a stopped `SLEEP()` ends with a normal result, as in MySQL. Both read as cancelled, the statements after it in the run are not sent, and the connection stays usable.
- Big integers and decimals come back as text, not rounded. Error messages lose PolarDB-X's trace prefix (`[1cbad8...][10.0.0.5:3306][demo]ERR-CODE: [PXC-4006][ERR_TABLE_NOT_EXIST]`), so the grid shows "Table 'x' doesn't exist."
- Notebooks: Studio's row cap is put on the query itself, so an `ORDER BY` keeps its order.
- The Data tree reads `information_schema` on its own connection: tables of every user database with primary and foreign keys from `TABLES`, `COLUMNS` and `KEY_COLUMN_USAGE`. PolarDB-X lists views only in `information_schema.VIEWS` and has no columns for them in `COLUMNS`, so a view's columns come from `DESC` run inside the view's database (up to 200 views).

## Tested

- 28 unit tests with a stand-in driver, including the dbt profile and macros, statement splitting, Stop, the Data tree layouts of both modes and Check server.
- Live, against the `polardbx/polardb-x` all-in-one image (PolarDB V2.0 Distributed Edition: CN 2.4.0.5.4.19, DN 2.4.0.8.4.19) in Docker: 14 of 14 checks pass (Test Connection, typed rows, a notebook cell, an error, the Data tree, the database picker and its modes, partition layout and global index in the Data tree, view columns, Check server, several statements in one run, Stop of `SLEEP()` and of a distributed join, `dbt debug`).
- dbt-mysql 1.7.0 (dbt-core 1.7.20) with the macros: `dbt debug`, `dbt run` twice (a view, a table and an incremental model, so the second run rebuilds the table and merges the increment) and `dbt test` (4 tests) pass. Without the macros the view model fails.
- Not tested: a managed instance, TLS, a multi-node cluster, the Rosetta CLI.
- No public PolarDB-X server was used. The vendor offers short-lived free instances ("PolarDB-X Zero"); they were not tried.

## Logo

`assets/logo.svg` is a neutral database mark drawn for this extension. It is not PolarDB-X's logo.

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run build:vendor              # rebuild vendor/mysql2.js from .build/package.json (needs npm)
npm run pack -- polardbx          # from the repository root: builds dist/rosetta-studio.polardbx-<version>.zip
```

`vendor/mysql2.js` is `mysql2` and its dependencies in one file, built with esbuild from the versions pinned in `.build/package-lock.json`. Their licenses are listed in `vendor/LICENSES.md`.
