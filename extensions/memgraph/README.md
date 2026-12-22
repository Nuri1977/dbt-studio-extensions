# Memgraph for Rosetta Studio

Adds **Memgraph** as a database connection: the `memgraph/memgraph` or `memgraph/memgraph-mage` Docker image, a self-hosted server, an HA cluster through its coordinators, or Memgraph Cloud.

| Tile | Type | Queries run through | Query language | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|---|
| **Memgraph** | `memgraph` | the official Neo4j JavaScript driver ([`neo4j-driver`](https://www.npmjs.com/package/neo4j-driver) 6.3.2) over Bolt, bundled | Memgraph's Cypher | none | none |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs Cypher in the SQL Editor and Notebooks (with **Stop**), shows a **Server info** line, and lists node labels, edge types, indexes, constraints, triggers and streams in the Data tree.

The Neo4j extension also reaches Memgraph over Bolt. This one is made for Memgraph: it checks the server is Memgraph, shows its version, storage mode and memory, reads Memgraph's own `SHOW ... INFO` statements for the Data tree, connects with `bolt://` (no routing) by default and needs no sign-in by default.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.memgraph-<version>.zip` from this repository's `dist/` folder, and switch it on. The driver is bundled; nothing else is installed.
2. **Connections → Add**, pick Memgraph, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Connection URI | empty | Optional: `bolt://`, `bolt+s://` or `bolt+ssc://` and the host (one server, or Memgraph Cloud: `bolt+s://<instance>:7687`), or `neo4j://` / `neo4j+s://` for an HA cluster's coordinators, which route. When set, Host, Port and TLS are hidden and not used. A user name and password pasted in it move to the User and Password fields, so the saved URI never holds the password. |
| Host / Port | `localhost` / `7687` | The Bolt port. The URI built from them is `bolt://host:port`. |
| Use encryption (TLS) / Trust the server certificate | Off | On makes it `bolt+s://`; with a self-signed certificate that is not checked, `bolt+ssc://`. Memgraph listens without TLS unless it is started with `--bolt-cert-file` and `--bolt-key-file`. |
| Sign in with | No sign-in | Memgraph needs no sign-in until the first user is created (`CREATE USER ...`). Then: **User name and password**. |
| Database | empty | Empty is `memgraph`, the default database. Other databases exist with multi-tenancy (Enterprise); **List databases** fills a picker from `SHOW DATABASES`. |

The user name and password go to Studio's keystore as on other connections; there is no dbt profile or `main.conf` that holds them.

**Test Connection** connects afresh and asks `SHOW VERSION` and `SHOW STORAGE INFO`. A Bolt server that does not know `SHOW VERSION` (such as Neo4j) is refused with a message that says so. When it passes, and when **Server info** is pressed, one line shows what the server is:

```
Connected. Memgraph 3.15.0 · database memgraph · storage in-memory transactional · snapshot isolation · main · memory 100.11MiB of 14.14GiB
```

The storage mode is `IN_MEMORY_TRANSACTIONAL`, `IN_MEMORY_ANALYTICAL` (no transactions and no rollback, for fast bulk loads) or `ON_DISK_TRANSACTIONAL`; the replication role is `main` or `replica` (read-only).

## Writing queries

Queries are Memgraph's Cypher, sent as typed:

```
MATCH (a:Airport)-[f:FLIGHT]->(b:Airport) RETURN a.code AS origin, b.code AS dest, f.flight_no AS flight, f.dep_time AS departs ORDER BY departs
MATCH p = (:Airport {code: 'SKP'})-[:FLIGHT *BFS ..3]->(:Airport {code: 'LHR'}) RETURN p
MATCH (:Airport {code: 'SKP'})-[:FLIGHT *WSHORTEST (r, n | r.distance_km) total]->(:Airport {code: 'LHR'}) RETURN total
CREATE INDEX ON :Airport(code);
SHOW INDEX INFO
SHOW STORAGE INFO
```

- Several statements separated by `;` run one after another in one session (each in its own auto-commit transaction); the last result is shown.
- A statement that returns nothing (`CREATE`, `SET`, `DELETE`, `CREATE INDEX`...) answers with one row of the counts the server reports (`nodesCreated`, `propertiesSet`, `indexesAdded`...), or `changes: 0`.
- SQL is not translated, except the statements Studio's Data tree menu writes (below). Plain SQL fails with Memgraph's syntax error, prefixed with a reminder that the editor runs Cypher; Memgraph's long list of expected tokens is cut.
- Parameters (`$name`) are not available: write literal values.

## Results

- Columns are the `RETURN` items in order. Integers are exact: a number when it fits JavaScript's safe range, text outside it (`9007199254740993`). Floats, strings and booleans as they are.
- **Cypher results flattened to columns**: when the result has one column and every value is a node (`MATCH (a:Airport) RETURN a`), the rows are the nodes with `_id`, `_labels` and one column per property; every value an edge gives `_id`, `_type`, `_start`, `_end` and the properties. Nodes, edges and paths in any other result are JSON text (`{"labels","properties","elementId"}`, `{"type","properties",...}`, `{"length","nodes","relationships"}`); lists and maps are JSON text.
- Dates, times, datetimes and durations as ISO text (`2026-12-18`, `2026-12-18T06:10:00`, `PT1H45M`); points as the driver's text (`Point{srid=4326, x=-0.12, y=51.5}`).
- Each column's type is the Cypher type name of its most common value (`INTEGER`, `STRING`, `NODE`, `LOCAL DATETIME`...).
- At most 10,000 rows: the rest are discarded on the server. Notebooks: Studio's row-cap wrapper is taken off the cell, a `LIMIT n` is added to a last statement that ends in `RETURN` without one (not to a `UNION`), and the rows read are capped in any case.

## Stop

Each query carries a unique id in its transaction metadata. **Stop** answers "Query cancelled" at once, finds the query's transaction with `SHOW TRANSACTIONS` (by that id), ends it with `TERMINATE TRANSACTIONS "<transaction id>"`, and drops the request by closing the session. A user sees and ends their own transactions; ending other users' needs the `TRANSACTION_MANAGEMENT` privilege, which Stop does not need.

## Data tree

- Schema `nodes`: each node label is a table. Schema `relationships`: each edge type is a table. Columns are property keys with their types. Only the connection's database is shown.
- With `SHOW SCHEMA INFO` (Memgraph started with `--schema-info-enabled`), types, counts and fill factors come from Memgraph itself (`String` → `STRING`, `LocalDateTime` → `LOCAL DATETIME`, several types joined with `|`); a property is nullable when it is on fewer than all nodes of the label. Without it, labels and edge types come from the data, property keys and types from a sample of 100 nodes or edges, and counts from counting (up to 200 labels and types).
- A property under a single-property unique constraint is shown as the key; one under an existence constraint as not nullable.
- Schema `indexes`: each index from `SHOW INDEX INFO`, as `:Airport` (label), `:Airport(code)` (label and property), `[:FLIGHT]` (edge type), `[:FLIGHT](flight_no)` (edge type and property); other kinds (point, text, vector...) carry their kind in the name. Its columns are the indexed properties with their types, and its count is the number of entries.
- Schema `constraints`: each constraint from `SHOW CONSTRAINT INFO`, as `:Airport(code) UNIQUE`, `:Airport(name) EXISTS`, `:Airport(code) DATA_TYPE STRING`, with its properties as columns.
- Schema `triggers`: each trigger from `SHOW TRIGGERS`, with its event (`() CREATE`, `--> CREATE`...), phase (`BEFORE COMMIT`, `AFTER COMMIT`) and privilege context shown as its columns.
- Schema `streams`: each stream from `SHOW STREAMS` (Kafka or Pulsar), with its source, topics, transformation and whether it runs.
- These four schemas show only when the database has something in them.
- The Data tree menu's statements run as Cypher: **select rows** (`SELECT * FROM nodes.Airport LIMIT 100`) becomes `MATCH (n:Airport) RETURN n LIMIT 100` with the properties as columns; a column list, **count rows**, **distinct values** and **count by value** become the matching `MATCH ... RETURN`. On an index, constraint, trigger or stream, **select rows** shows that item's row of `SHOW INDEX INFO`, `SHOW CONSTRAINT INFO`, `SHOW TRIGGERS` (with the trigger's statement) or `SHOW STREAMS`.

## dbt

There is no dbt adapter for Memgraph, so this connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Rosetta

No JDBC URL is offered: this extension connects over Bolt only.

## Tested

- 24 unit tests with a stand-in for the driver (the URI, values, flattening, the statement splitter, the row cap, the Data tree's SQL and its listings, index and constraint names, Stop with `TERMINATE TRANSACTIONS`, Test Connection and Server info, the Data tree from `SHOW SCHEMA INFO` and from samples, property types, the picker, errors and TLS messages) and 5 for the form.
- Live, against `memgraph/memgraph` in Docker (Memgraph 3.15.0), 16 of 16 checks pass in each of three setups:
  - no sign-in, `--schema-info-enabled` (the Data tree from `SHOW SCHEMA INFO`);
  - a user with a password, schema info off (the Data tree from samples);
  - TLS with a self-signed certificate (`bolt+ssc://`), schema info off.
  The checks: Test Connection, typed rows with nodes, edges, temporal and spatial values and an exact 64-bit integer, a notebook cell, an error, the Data tree, the database picker, Server info, the notebook cap, several statements and write counts, flattened nodes and a `*BFS` path, the Data tree with keys, indexes, an edge index, a constraint and a trigger, the Data tree menu (rows, count, count by value, an index's and a trigger's row), Stop with `TERMINATE TRANSACTIONS` on `UNWIND range(1, 100000) AS a UNWIND range(1, 100000) AS b RETURN count(*)`, a connection URI, and SQL and a wrong password.
- Not tested against Memgraph Cloud, an HA cluster or multi-tenancy (Enterprise). No free public Memgraph server that takes Bolt connections without sign-up is known.

## Logo

`assets/logo.svg` is a plain tile drawn for this extension. It is not Memgraph's logo.

## Building the bundled driver

```
npm ci --prefix .build && node .build/build.mjs
```

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run pack -- memgraph          # from the repository root: builds dist/rosetta-studio.memgraph-<version>.zip
```
