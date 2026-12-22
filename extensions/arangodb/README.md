# ArangoDB for Rosetta Studio

Adds **ArangoDB** as a database connection: the `arangodb` Docker image, a self-hosted single server, a cluster through one of its coordinators, or ArangoGraph.

| Tile | Type | Queries run through | Query language | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|---|
| **ArangoDB** | `arangodb` | ArangoDB's HTTP API, with Node's own `http`/`https` modules (no driver, nothing bundled) | AQL | none | none |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs AQL in the SQL Editor and Notebooks (with **Stop**), shows a **Server info** line, and lists document collections, edge collections, views and named graphs in the Data tree.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.arangodb-<version>.zip` from this repository's `dist/` folder, and switch it on. Nothing else is installed.
2. **Connections → Add**, pick ArangoDB, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host / Port | `localhost` / `8529` | The HTTP port. A pasted URL (`https://abc123.arangodb.cloud:8529`) fills Host, Port and TLS at once. |
| Use TLS (https) / Trust the server certificate | Off | On for a server with an `ssl://` endpoint and for ArangoGraph. "Trust the server certificate" accepts a self-signed certificate without checking it. |
| Sign in with | User name and password | **User name and password** (HTTP basic auth; user `root` by default), **JSON Web Token (JWT)** (sent as `Authorization: bearer <token>`; a user token from `POST /_open/auth` lasts an hour by default), or **No sign-in** for a server started with `--server.authentication false`. |
| Database | empty | Where queries run, and the only database in the Data tree. Empty: queries run in `_system`, and the Data tree shows every database the login may use. **List databases** fills a picker from `GET /_api/database/user`. |

The user name, password and token go to Studio's keystore as on other connections; the secrets of a sign-in that is not chosen are not saved.

**Test Connection** asks `GET /_api/version` (signed in), refuses an HTTP server that is not ArangoDB, and checks that the connection's database is there and readable. When it passes, and when **Server info** is pressed, one line shows what the server is:

```
Connected. ArangoDB 3.12.14 (Enterprise) · single server · RocksDB · database demo
```

The role is `single server`, `cluster coordinator`, `DB-Server` or `Agent`; on a coordinator the database's replication factor is added.

## Writing queries

Queries are AQL, sent as typed to `POST /_db/<database>/_api/cursor`:

```
FOR f IN flight_board SORT f.dep_time RETURN { flight: f.flight_no, carrier: f.carrier, origin: f.origin, dest: f.dest, departs: f.dep_time, status: f.status }
FOR f IN flight_board COLLECT carrier = f.carrier AGGREGATE seats = SUM(f.seats) RETURN { carrier, seats }
FOR v, e IN 1..2 OUTBOUND "airports/SKP" GRAPH "flight_network" RETURN { to: v._key, city: v.city, via: e.flight_no }
FOR v IN OUTBOUND SHORTEST_PATH "airports/SKP" TO "airports/LHR" GRAPH "flight_network" RETURN v._key
FOR d IN flights_view SEARCH ANALYZER(d.status == "delayed", "identity") RETURN d
```

- Several queries separated by `;` run one after another; the last result is shown.
- A query that changes data and returns nothing (`INSERT`, `UPDATE`, `REPLACE`, `REMOVE`, `UPSERT`) answers with one row: `writesExecuted`, `writesIgnored`.
- SQL is not translated, except the statements Studio's Data tree menu writes (below). Plain SQL fails with ArangoDB's syntax error, prefixed with a reminder that the editor runs AQL.
- Bind parameters (`@name`) are not available: write literal values.

## Results

- Rows that are objects give one column per attribute, in the order they first appear; any other value (`RETURN v._key`, `RETURN 1`) goes in a column named `value`.
- Nested objects and arrays are JSON text. Integers are exact: a number when it fits JavaScript's safe range, text outside it (`9007199254740993`), as ArangoDB keeps 64-bit integers.
- Each column's type is AQL's type of its values (`STRING`, `INTEGER`, `DOUBLE`, `BOOLEAN`, `ARRAY`, `OBJECT`); mixed types are joined with `|`.
- The rows are read a batch at a time (up to 1,000 per batch) with the cursor id, up to 10,000 rows; a cursor left with rows is deleted. Notebooks: Studio's row-cap wrapper is taken off the cell and the rows read are capped at its limit (the query is streamed, so the server stops there too).

## Stop

Each query carries a marker comment at its end. **Stop** finds the query by that marker in `GET /_db/<database>/_api/query/current`, kills it with `DELETE /_db/<database>/_api/query/<id>`, deletes an open cursor (`DELETE /_api/cursor/<id>`), drops the HTTP request and answers "Query cancelled". Error messages never show the marker.

## Data tree

- Each database is a schema (only the connection's database when one is set).
- **Collections** (tables): their attributes come from a sample of 100 documents, with types and whether every sampled document has them; the row count is the collection's count. `_key` is shown as the key (`STRING (document key)`); `_id` and `_rev` come first. A collection with no documents still shows its system attributes.
- **Edge collections** (tables) add `_from` and `_to`, marked `STRING (edge from: airports)` and as references to the `_id` of the vertex collections that the named graphs give them, so the tree shows where edges point.
- **Views** (arangosearch and search-alias, shown as views): attributes sampled through the view; the linked fields carry their analyzers (`STRING (indexed: identity, text_en)`).
- **Named graphs** (shown as views named `<graph> (graph)`): one column per edge definition (`flights` — `EDGES airports -> airports`) and per orphan collection.
- System collections (`_` names) are left out; up to 300 collections per database.
- The Data tree menu's statements run as AQL in that database: **select rows** (`SELECT * FROM demo.flights LIMIT 100`) becomes `FOR d IN flights LIMIT 100 RETURN d`; a column list, **count rows**, **distinct values** and **count by value** become the matching `FOR ... COLLECT ... RETURN`. On a graph, **select rows** returns the edges of its edge collections.

## dbt

There is no dbt adapter for ArangoDB, so this connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Rosetta

No JDBC URL is offered: this extension connects over the HTTP API only.

## Tested

- 24 unit tests with a stand-in for the network (sign-in headers, exact 64-bit integers, the statement splitter, write detection, the row cap, the Data tree's SQL, result columns and types, the cursor's batches and its deletion, graph rows, errors without the marker, network and TLS messages, Stop by `query/current` and between batches, Server info, the Data tree with edge references, views and graphs, the database picker) and 5 for the form.
- Live, against the `arangodb:3.12` Docker image (ArangoDB 3.12.14), 17 of 17 checks pass in each of four setups: user and password in database `demo`; user and password with no database (`_system`, and every database in the Data tree); a JWT from `/_open/auth`; TLS with a self-signed certificate. The checks: Test Connection, typed rows with an exact 64-bit integer, arrays and objects from a traversal, a notebook cell, an error, the Data tree, the database picker, Server info, the notebook cap and reading 2,500 rows over three batches, several queries and write stats, a shortest path and a search view, the Data tree with `_key`, `_from`/`_to` references, a view and a graph, the Data tree menu (rows, count, count by value, a graph's edges), Stop on `FOR i IN 1..2000000000 FILTER i % 7 == 3 COLLECT WITH COUNT INTO n RETURN n` (killed on the server within about a second), a JWT, and SQL, a missing collection and a wrong password.
- Not tested against a cluster or ArangoGraph. No free public ArangoDB server that takes connections without sign-up is known.

## Logo

`assets/logo.svg` is a plain tile drawn for this extension. It is not ArangoDB's logo.

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run pack -- arangodb          # from the repository root: builds dist/rosetta-studio.arangodb-<version>.zip
```
