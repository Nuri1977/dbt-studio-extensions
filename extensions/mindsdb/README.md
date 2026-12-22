# MindsDB for Rosetta Studio

Adds **MindsDB** as a database connection: MindsDB in Docker (`mindsdb/mindsdb`), a `pip install mindsdb` server, or any self-hosted MindsDB whose MySQL API you can reach.

| Tile | Type | Queries run through | Query language | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|---|
| **MindsDB** | `mindsdb` | MindsDB's MySQL API (port 47335) with [`mysql2`](https://www.npmjs.com/package/mysql2) 3.27, pure JavaScript, bundled | MindsDB SQL (MySQL-flavoured) | none that works with current dbt Core (see below) | `jdbc:mysql://host:47335/<project>` (MySQL Connector/J, not tested) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs MindsDB SQL in the SQL Editor and Notebooks (with **Stop**), and shows MindsDB's projects and data integrations in the Data tree.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.mindsdb-<version>.zip` from this repository's `dist/` folder, and switch it on. The driver is inside the extension.
2. **Connections → Add**, pick MindsDB, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | Where MindsDB runs. |
| Port | `47335` | MindsDB's **MySQL API** port. 47334 is its HTTP port, which this extension does not use. |
| User / Password | `mindsdb` / empty | The `MINDSDB_USERNAME` and `MINDSDB_PASSWORD` MindsDB was started with. Without them MindsDB has no login: user `mindsdb`, empty password. |
| Default project or database | `mindsdb` | Where unqualified table names resolve. **List databases** fills a picker with the projects and data integrations (`information_schema` and `log` left out). Test Connection says so when it does not exist. |
| Use TLS | Off | For a MindsDB whose MySQL API has TLS on. |

The user name and password go to Studio's keystore, as with Studio's own connections.

## How queries run

- MindsDB SQL over the MySQL wire protocol, one statement per run. MindsDB plans each query and pushes parts down to its integrations, so `SELECT ... FROM demo.flights JOIN files.carriers ...` across integrations works, and `SELECT * FROM <integration> ( native query )` runs SQL in an integration's own dialect.
- One connection per connection setting, reused between statements. Dates come back as the text MindsDB sends. MindsDB labels every integer column as a 32-bit integer whatever its size, so integers are read from their text and kept as text when they are beyond 2^53 (no lost digits).
- **Stop**: MindsDB's MySQL API has no `KILL QUERY`, so Stop closes the connection the statement runs on and gives the result grid back at once. MindsDB finishes the statement on its own side; the next query opens a new connection.
- Notebooks: Studio's row cap is put on the query itself, so an `ORDER BY` keeps its order.

## The Data tree

- One entry per project (such as `mindsdb`), data integration (made with `CREATE DATABASE ... WITH ENGINE = ...`) and `files` (uploaded files), from `SHOW FULL DATABASES`.
- Inside each: tables and views, and in projects also models, agents and knowledge bases, from MindsDB's `information_schema.TABLES`. Views show as views; models, agents and knowledge bases show as tables (the Data tree has no other kinds).
- Columns come from MindsDB's `information_schema.COLUMNS`. Some integrations (DuckDB, for one) list their tables without columns; those tables are read with `SELECT * ... LIMIT 1` (at most 50 per database) to get the column names, and the types when the table has rows. Models, agents and knowledge bases are never read this way, because selecting from them runs them.
- An integration whose remote database cannot be reached is left out instead of emptying the tree.

## dbt

No dbt profile is written. The adapter [`dbt-mindsdb`](https://pypi.org/project/dbt-mindsdb/) (1.0.2, its latest release) pins `dbt-core==1.0.1`, which no longer installs on current Python, and with dbt-core 1.10 it fails to load (`No module named 'dbt.contracts.connection'`). The extension can add dbt support once a maintained adapter works with dbt Core 1.8 or later.

## Tested

- 30 unit tests with a stand-in driver, including Stop, the Data tree, the integer reading and the form.
- Live, against `mindsdb/mindsdb` (MindsDB 26.1.0) in Docker with a login set: 10 of 10 checks pass (check data in a DuckDB integration made inside MindsDB, Test Connection, typed rows with an exact 64-bit id, a notebook cell, an error, the Data tree with an integration table and a project view, the database picker, an unknown default project, and Stop).
- No free public MindsDB server was found that works without signing up.

## Logo

`assets/logo.svg` is a plain tile with initials drawn for this extension. It is not MindsDB's logo.

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run build:vendor              # rebuild vendor/mysql2.js from .build/package.json (needs npm)
npm run pack -- mindsdb           # from the repository root: builds dist/rosetta-studio.mindsdb-<version>.zip
```

`vendor/mysql2.js` is `mysql2` and its dependencies in one file, built with esbuild from the versions pinned in `.build/package-lock.json`. Their licenses are listed in `vendor/LICENSES.md`.
