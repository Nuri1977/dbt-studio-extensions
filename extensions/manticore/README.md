# Manticore Search for Rosetta Studio

Adds **Manticore Search**, the open-source search database (full-text search, faceting, vector search), as a database connection: a `searchd` server, a node of a replication cluster, or the `manticoresearch/manticore` Docker image. Studio talks to Manticore's **MySQL protocol** port.

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **Manticore Search** | `manticore` | [`mysql2`](https://www.npmjs.com/package/mysql2) 3.27, pure JavaScript, bundled | none (browse and query only, see [dbt](#dbt)) | none |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs SQL (full-text `MATCH`, `FACET`, KNN, `CALL PQ`) in the SQL Editor and Notebooks (with **Stop**), and shows every table in the Data tree with its columns.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.manticore-<version>.zip` from this repository's `dist/` folder, and switch it on. The driver is inside the extension.
2. **Connections → Add**, pick Manticore Search, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | The server running `searchd`. |
| Port | `9306` | The SQL (MySQL protocol) port. Manticore's other ports are HTTP / JSON API (9308) and the binary API (9312); typing 9308 gives an error that says so. |
| User / Password | empty | Manticore takes any user, an empty one too, unless authentication is switched on in the server's configuration. |
| Use TLS | Off | Only when the server has an SSL certificate set up for its MySQL listener. |

There is no database field: Manticore has no schemas and one database, `Manticore`, which the extension always signs in to (Manticore refuses a MySQL sign-in without a database name). **List tables** shows the server's tables with their kind (`rt`, `plain`, `percolate`, `distributed`, `template`). The user name and password also go to Studio's keystore, as Studio's own forms do. The form shows a few lines of Manticore's own SQL to copy into the editor.

## The Data tree

Manticore's `information_schema` lists tables but no columns, so the Data tree reads `SHOW TABLES` and then `DESCRIBE <table>` for each one. Every table shows under the one database, `Manticore` (`Manticore`.`products` also works in queries).

- **Real-time and plain tables**: every column with its Manticore type and its properties in parentheses, such as `text (indexed stored)` for a full-text field, `string (indexed attribute)`, `float_vector (knn)`, `mva` for a `multi` set of numbers, `uint`, `json`. The document `id` is marked as the key. The properties are also a column property (`properties`).
- **Percolate tables**: the columns of their stored queries (`id`, `query`, `tags`, `filters`), which is what `SELECT * FROM` such a table answers.
- **Distributed tables**: `DESCRIBE` lists their agents, so the columns of the first local table are shown; with remote agents only, the columns of an empty `SELECT * ... LIMIT 0`, with the MySQL wire type as their type.
- A table that cannot be described (a template table) shows with no columns.

## Search SQL

Everything Manticore's SQL offers runs as written, for example (with the demo table `studio_demo`):

```sql
-- Full-text search with relevance and highlighted snippets
SELECT id, title, brand, price, WEIGHT() AS score, HIGHLIGHT() AS snippet
FROM studio_demo WHERE MATCH('wireless') ORDER BY score DESC LIMIT 10;

-- Facets: each FACET is an extra result set (the grid shows the last one)
SELECT * FROM studio_demo WHERE MATCH('wireless | headphones') LIMIT 5 FACET brand FACET category;

-- Which stored queries of a percolate table match a new document
CALL PQ('studio_demo_alerts', '{"title": "wireless headphones", "price": 89}', 1 AS docs_json);

-- Relevance details of the last search
SELECT id FROM studio_demo WHERE MATCH('headphones'); SHOW META;
```

Two Manticore rules to know: a `SELECT` without `LIMIT` returns **20 rows**, and more than 1000 rows (or an offset past 1000) needs `OPTION max_matches=<n>` after the `LIMIT`. The form and the assistant's dialect notes say so; the notes also cover `MATCH`, the table kinds, `FACET`, KNN, the clause order, and what Manticore does not have (CTEs, views, `CREATE TABLE AS SELECT`, most subqueries).

## How queries run

- One connection per connection setting, reused between statements. Several statements in one run, and a `SELECT` with `FACET`, show the last result set. Document ids and other 64-bit integers come back as the text Manticore sent, not rounded. Manticore's `float` is 32-bit, so a price stored as 59.99 reads back as 59.990002.
- **Stop** sends `KILL <connection id>` (the `ConnID` of `SHOW THREADS`) from a second connection. Manticore ends the statement within a moment and answers with the rows found so far and no error, so Studio shows "Query cancelled". Manticore keeps a `KILL` that reaches a connection between statements and cuts short that connection's next statement, so the connection that was stopped is closed and the next query opens a new one; Stop pressed after a statement has already answered does nothing. On a server without `KILL` (older releases), Stop closes the connection, which also ends the statement.
- **Notebooks**: Studio caps a notebook cell with `SELECT * FROM (<query>) AS rs_result LIMIT n`, which Manticore cannot read (its only subquery form needs an `ORDER BY` inside and takes no alias). The cap goes on the query itself instead: `LIMIT n` before any `OPTION` or `FACET`, and `max_matches=n` in the query's `OPTION` clause when n is above 1000 (Studio asks for up to 100 001 rows), so a cell can show more than Manticore's 20 or 1000 rows. A cell that has its own `LIMIT`, and `SHOW`, `DESCRIBE`, `CALL` and other statements, run as written.
- Why the MySQL protocol and not the HTTP JSON API (port 9308): the MySQL protocol gives typed columns, several statements per run and `KILL`, with a pure-JavaScript driver; the HTTP API would add nothing the form or the grid can use.

## dbt

There is no dbt profile for this connection, and the tile does not offer dbt. No dbt adapter for Manticore Search exists on PyPI (`dbt-manticore`, `dbt-manticoresearch` and `dbt-manticore-search` are not published). The dbt-mysql adapter cannot build models on Manticore either: its models need views, `CREATE TABLE ... AS SELECT` and `RENAME TABLE`, which Manticore does not have.

## Tested

- 25 unit tests with a stand-in driver: the descriptor, settings, results, pooling, Stop with `KILL` and its fallback, a late Stop, errors, the Data tree (rt, percolate, distributed with a local or only remote agents, a template table), the table list, the notebook row cap with `OPTION` and `FACET`, and the form.
- Live, against `manticoresearch/manticore:latest` (Manticore 32.1.3) in Docker: 13 of 13 checks pass (check data, Test Connection, typed rows with a 64-bit integer, a set of numbers and JSON, a notebook cell with `ORDER BY`, an error, the Data tree, the table list with each kind, `DESCRIBE` columns of rt, percolate and distributed tables, `MATCH` with `WEIGHT()` and `HIGHLIGHT()`, `FACET` and `SHOW META`, KNN and `CALL PQ`, a 5000-row notebook cell, and Stop on a join of hundreds of millions of matches, with the next statement not cut short).
- Not tested: TLS, a server with authentication switched on, plain tables (built by the indexer, not in real-time mode), and a replication cluster.
- No free public Manticore server that takes MySQL connections was found.

## Logo

`assets/logo.svg` is a neutral search mark drawn for this extension. It is not Manticore's logo.

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run build:vendor              # rebuild vendor/mysql2.js from .build/package.json (needs npm)
npm run pack -- manticore         # from the repository root: builds dist/rosetta-studio.manticore-<version>.zip
```

`vendor/mysql2.js` is `mysql2` and its dependencies in one file, built with esbuild from the versions pinned in `.build/package-lock.json`. Their licenses are listed in `vendor/LICENSES.md`.
