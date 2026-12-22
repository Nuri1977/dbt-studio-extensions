# Neo4j for Rosetta Studio

Adds **Neo4j** as a database connection: a self-hosted server or cluster (such as the `neo4j` Docker image), or Neo4j AuraDB with its `neo4j+s://` URI. Other servers that speak Bolt work too where they understand the same Cypher; **Memgraph** is tested.

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **Neo4j** | `neo4j` | the official Neo4j JavaScript driver ([`neo4j-driver`](https://www.npmjs.com/package/neo4j-driver) 6.3.2) over Bolt, bundled | none | none |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs Cypher in the SQL Editor and Notebooks (with **Stop**), and shows its node labels and relationship types in the Data tree.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.neo4j-<version>.zip` from this repository's `dist/` folder, and switch it on. The driver is bundled; nothing else is installed.
2. **Connections → Add**, pick Neo4j, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Connection URI | empty | Optional: `neo4j://`, `neo4j+s://`, `neo4j+ssc://`, `bolt://`, `bolt+s://` or `bolt+ssc://` and the host (AuraDB: `neo4j+s://xxxxxxxx.databases.neo4j.io`). When set, Host, Port and encryption are hidden and not used. A user name and password pasted in it move to the User and Password fields, so the saved URI never holds the password. |
| Host / Port | `localhost` / `7687` | The Bolt port. The URI built from them is `neo4j://host:port` (with routing). |
| Use encryption (TLS) / Trust the server certificate | Off | On makes it `neo4j+s://`; with a self-signed certificate that is not checked, `neo4j+ssc://`. The Docker image and Memgraph listen without TLS by default. |
| Sign in with | User name and password | User (`neo4j` when empty) and Password, or **No sign-in** (Memgraph's default, or Neo4j with `NEO4J_AUTH=none`). |
| Database | `neo4j` | Where queries run. **List databases** fills a picker from `SHOW DATABASES` (`system` left out). Empty: the server's default database (Memgraph: `memgraph`). |
| Advanced: Direct connection | Off | `bolt://` instead of `neo4j://`: one server, no routing table. Needed for Memgraph, which does not route outside its HA setup. |
| Advanced: Read-only sessions | Off | Sessions open in read mode: a cluster sends them to its readers, and writes are refused. |

The user name and password go to Studio's keystore as on other connections; there is no dbt profile or `main.conf` that holds them.

## Writing queries

Queries are Cypher, sent as typed:

```
MATCH (p:Person)-[:ACTED_IN]->(m:Movie) WHERE m.released >= 2000 RETURN p.name AS actor, m.title AS movie ORDER BY movie LIMIT 25
MATCH p = shortestPath((:Person {name: 'Tom Hanks'})-[*..4]-(:Person {name: 'Kevin Bacon'})) RETURN p
CREATE (:Person {name: 'Ada', born: date('1815-12-10')});
MATCH (n:Person) RETURN count(n)
SHOW INDEXES
:use system
SHOW DATABASES
```

- Several statements separated by `;` run one after another in one session (each in its own auto-commit transaction, so `CALL { ... } IN TRANSACTIONS` works); the last result is shown.
- `:use <database>` on a line of its own switches the database for the statements after it. `:auto` before a statement is accepted and does nothing more (every statement already runs in an auto-commit transaction). Other Neo4j Browser commands (`:param`, `:play`...) are refused with a message, so parameters are written as literal values.
- A statement that returns nothing (`CREATE`, `SET`, `DELETE`, `CREATE INDEX`...) answers with one row: its kind (`write`, `schema`...) and the counts the server reports (`nodesCreated`, `propertiesSet`, `indexesAdded`...).
- SQL is not translated, except the statements Studio's Data tree menu writes for a label or relationship type (below). Plain SQL fails with Neo4j's syntax error, prefixed with a reminder that the editor runs Cypher.

## Results

- Columns are the `RETURN` items in order. Integers are exact: a number when it fits JavaScript's safe range, text outside it (`9007199254740993`). Floats, strings and booleans as they are.
- Nodes are JSON text `{"labels":[...],"properties":{...},"elementId":"..."}`; relationships `{"type","properties","elementId","startNodeElementId","endNodeElementId"}`; paths `{"length","nodes":[...],"relationships":[...]}`; lists and maps JSON text.
- Dates, times, datetimes and durations as ISO text (`2026-01-02`, `2026-01-02T10:00:00Z[Europe/London]`, `PT1H30M`); points as the driver's text (`Point{srid=4326, x=-0.12, y=51.5}`); byte arrays as base64.
- Each column's type is the Cypher type name of its most common value (`INTEGER`, `STRING`, `NODE`, `ZONED DATETIME`...).
- At most 10,000 rows: the rest are discarded on the server. Notebooks: Studio's row-cap wrapper is taken off the cell, a `LIMIT n` is added to a last statement that ends in `RETURN` without one (not to a `UNION`), and the rows read are capped in any case.
- **Stop** answers at once: each query carries a unique id in its transaction metadata, and Stop finds its transaction with `SHOW TRANSACTIONS` and ends it with `TERMINATE TRANSACTIONS` (Neo4j 4.3 and later, Community included: a user sees and ends their own transactions; on Memgraph its own `SHOW TRANSACTIONS` / `TERMINATE TRANSACTIONS "id"`), then closes the session.

## Data tree

- Schema `nodes`: each node label is a table. Schema `relationships`: each relationship type is a table. Only the connection's database is shown.
- Columns are the property keys with their types, from `db.schema.nodeTypeProperties()` and `db.schema.relTypeProperties()` (`String` → `STRING`, `Long` → `INTEGER`, `StringArray` → `LIST<STRING>`, several types joined with `|`). A property is not nullable when every node with that label (every combination of labels) has it. Where these procedures are missing or not allowed, the labels come from `db.labels()` (or the data) and the property keys from a sample of 100 nodes or relationships.
- A property under a single-property uniqueness or key constraint (`SHOW CONSTRAINTS`) is shown as the key.
- Each table carries its count (`rowCount`, from Neo4j's count store), for up to 200 labels and types.
- The Data tree menu's statements run as Cypher: **select rows** (`SELECT * FROM nodes.Person LIMIT 100`) becomes `MATCH (n:Person) RETURN n LIMIT 100`, shown with `elementId` and each property as columns (relationships also with their start and end node ids); a column list, **count rows**, **distinct values** and **count by value** become the matching `MATCH ... RETURN`.

## Neo4j AuraDB and Memgraph

- **AuraDB**: put the instance's `neo4j+s://` URI under Connection URI, user `neo4j` and the generated password; database `neo4j`. Not tested here: it needs an account.
- **Memgraph**: host, port 7687, **No sign-in** (or the user you created), Database empty, and **Direct connection** under Advanced settings. Tested with `memgraph/memgraph` 3.15.0 (Docker): all live checks pass, including Stop and the Data tree (Memgraph's `db.schema.nodeTypeProperties()` spells types `Int`, `List[Any]`...; they are shown the same way as Neo4j's).

## dbt

There is no dbt adapter for Neo4j: nothing named `dbt-neo4j` is on PyPI, and no maintained community adapter exists. So this connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Rosetta

No JDBC URL is offered: this extension connects over Bolt only and does not give the Rosetta CLI a Neo4j source.

## Tested

- 21 unit tests with a stand-in for the driver (values, rows, the statement splitter, the row cap, the Data tree's SQL, `:use`, Stop with `TERMINATE TRANSACTIONS` and Memgraph's spelling, the Data tree from the schema procedures and from samples, the picker, errors) and 5 for the form.
- Live, against `neo4j:5-community` in Docker (Neo4j 5.26.35): 14 of 14 checks pass (Test Connection, typed rows with nodes, relationships, temporal and spatial values and an exact 64-bit integer, a notebook cell, an error, the Data tree with types and counts and its SQL menu, the database picker, several statements and write counts, a path, Stop with `TERMINATE TRANSACTIONS` on `UNWIND range(1, 1000000000) AS x RETURN count(x)`, a connection URI and `:use`, a wrong password).
- Live, against Memgraph 3.15.0 in Docker (direct connection, no sign-in): the same 14 of 14 checks pass.
- `NEO4J_PUBLIC=1` adds a read-only run against Neo4j's public demo server (`neo4j+s://demo.neo4jlabs.com:7687`, user, password and database `movies`). It could not be reached from the environment these tests ran in, so it has not been run.

## Logo

`assets/logo.svg` is a neutral graph mark drawn for this extension. It is not Neo4j's logo.

## Building the bundled driver

```
npm ci --prefix .build && node .build/build.mjs
```

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run pack -- neo4j             # from the repository root: builds dist/rosetta-studio.neo4j-<version>.zip
```
