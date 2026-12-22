# NebulaGraph for Rosetta Studio

Adds **NebulaGraph** 3.x as a database connection: a self-hosted cluster, the Docker images (`vesoft/nebula-metad`, `nebula-storaged`, `nebula-graphd`), or a managed cluster that gives you the graph service's host and port.

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **NebulaGraph** | `nebulagraph` | the graph service (graphd) over Thrift, with a client built into the extension | none | none |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs nGQL (with openCypher `MATCH`) in the SQL Editor and Notebooks (with **Stop**), and shows its graph spaces, tags and edge types in the Data tree.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.nebulagraph-<version>.zip` from this repository's `dist/` folder, and switch it on. Nothing else is installed: the extension talks to graphd with its own small Thrift client (`thrift.js`), written with Node's `net` and `tls` modules.
2. **Connections → Add**, pick NebulaGraph, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host / Port | `localhost` / `9669` | The graph service, graphd. Not the meta service (9559) or the storage service (9779). |
| Use TLS / Trust the server certificate | Off | For a graphd started with `--enable_graph_ssl`. The second box accepts a certificate that is not checked (self-signed). |
| User / Password | `root` / empty | A new cluster has the user `root` with the password `nebula`. A cluster started without `--enable_authorize` accepts any password. |
| Space | empty | The graph space queries start in (`USE <space>` before each run). **List spaces** fills a picker from `SHOW SPACES`. Empty: write `USE <space>;` in the query. |

The user name and password go to Studio's keystore as on other connections; there is no dbt profile or `main.conf` that holds them.

## Writing queries

Queries are nGQL, NebulaGraph's own language, which includes openCypher `MATCH`. They are sent as typed:

```
MATCH (a:airport)-[f:flight]->(b:airport) RETURN a.airport.city AS from_city, f.carrier AS carrier, b.airport.city AS to_city, f.price AS price ORDER BY price DESC
GO FROM "SFO" OVER flight YIELD dst(edge) AS destination, properties(edge).price AS price
LOOKUP ON airport WHERE airport.city == "Boston" YIELD id(vertex) AS vid
FETCH PROP ON airport "SFO", "JFK" YIELD properties(vertex)
FIND SHORTEST PATH FROM "SFO" TO "BOS" OVER flight YIELD path AS p
GO FROM "SFO" OVER flight YIELD dst(edge) AS d | GROUP BY $-.d YIELD $-.d AS d, count(*) AS n
USE demo; SHOW TAGS
```

- Several statements separated by `;` go to graphd in one request, in the run's session, and the last one's result is shown (as NebulaGraph's console does). `USE <space>` in the text changes the space for the statements after it.
- Comments are `#`, `//` and `/* */`. (`--` is an edge pattern in nGQL, as in `MATCH (a)--(b)`, not a comment.)
- Read vertex properties as `v.tag.prop` (`a.airport.city`), edge properties as `e.prop`, the vertex ID with `id(v)` and the ends of an edge with `src(e)` and `dst(e)`.
- A `MATCH` or `LOOKUP` that reads every vertex of a tag needs an index on that tag (`CREATE TAG INDEX airport_index ON airport()`, then `REBUILD TAG INDEX airport_index`), or a `LIMIT`; NebulaGraph says so, and the error here adds how to make one.
- A statement that returns nothing (`INSERT`, `CREATE TAG`, `USE`...) answers with one row: `status` `OK`, the space and the server's latency in microseconds.
- SQL is not translated, except the statements Studio's Data tree menu writes for a tag or an edge type (below). Plain SQL fails with NebulaGraph's syntax error, prefixed with a reminder that the editor runs nGQL. Console commands (`:sleep`, `:play`...) do not run.
- Each run signs in with a session of its own and signs it out at the end.

## Results

- Columns are the `RETURN` or `YIELD` items in order; a repeated name gets a suffix (`a_2`).
- 64-bit integers are exact: a number when it fits JavaScript's safe range, text outside it (`9007199254740993`). Doubles, strings and booleans as they are; NULL (and NaN, BAD_TYPE and the other null kinds) as an empty cell.
- Vertices, edges and paths read as NebulaGraph's console writes them: `("SFO" :airport{city: "San Francisco", ...})`, `[:flight "SFO"->"JFK" @0 {carrier: "UA", ...}]`, `<("SFO")-[:flight@0]->("SEA")-[:flight@0]->("ORD")>`. Lists `[1, "a"]`, maps `{a: 1}` and sets `{1, 2}` the same way.
- Dates `2026-12-18`, times `07:00:00.000000`, datetimes `2026-12-18T07:00:00.000000` (in the server's time zone, as its console shows them), durations as ISO 8601 (`P1DT2H`), geography as WKT (`POINT(1.5 2)`).
- Each column's type is the NebulaGraph type of its most common value (`INT64`, `DOUBLE`, `STRING`, `DATETIME`, `VERTEX`, `EDGE`, `PATH`, `LIST`...).
- At most 10,000 rows. Notebooks: Studio's row-cap wrapper is taken off the cell, a `MATCH` ending in `RETURN` without a `LIMIT` gets `LIMIT n`, a `GO`, `LOOKUP`, `FETCH PROP`, `FIND PATH` or `GET SUBGRAPH` without one gets `| LIMIT n`, and the rows read are capped in any case.

## Stop

**Stop** answers at once and frees the grid. Then, from a second connection in the run's own session, it lists the session's running queries with `SHOW LOCAL QUERIES` and ends them with `KILL QUERY (session=<id>, plan=<id>)`, and signs the session out. graphd checks for a kill between the steps of a query plan and answers "Execution had been killed"; a single long step (one big aggregation) finishes that step before it stops.

## Data tree

- Every graph space the user can read is a schema (the first 50; the chosen space always).
- Each **tag** is a table: `_vid` (the vertex ID, with the space's VID type such as `fixed_string(32)` or `int64`, as the key), then the properties from `DESCRIBE TAG` with their types (`string`, `int64`, `double`, `datetime`, `fixed_string(n)`, `geography(point)`...), not nullable where the tag says `NOT NULL`.
- Each **edge type** is a table: `_src`, `_dst` and `_rank` (the edge's key), then the properties from `DESCRIBE EDGE`.
- Column details (`columnProperties`): `kind` (vertex ID, source or destination vertex ID, edge rank, property), the `default` and `comment` where set, and the `index` names from `SHOW TAG INDEXES` / `SHOW EDGE INDEXES` (an index on the whole tag or edge type is shown on its first key column).
- Each table carries its count (`rowCount`) from the last statistics job (`SUBMIT JOB STATS`, read with `SHOW STATS`) when one has run in the space.
- The Data tree menu's statements run as openCypher: **select rows** (``SELECT * FROM `demo`.`airport` LIMIT 100``) becomes ``MATCH (v:`airport`) RETURN id(v) AS `_vid`, v.`airport`.`name` AS `name`, ... LIMIT 100``; on an edge type ``MATCH ()-[e:`flight`]->() RETURN src(e) AS `_src`, dst(e) AS `_dst`, rank(e) AS `_rank`, e.`carrier` AS `carrier`, ...``. A column list, **count rows**, **distinct values** and **count by value** become the matching `MATCH ... RETURN`. Count rows reads every vertex or edge, so it needs an index on the tag or edge type.

## dbt

There is no dbt adapter for NebulaGraph: nothing named `dbt-nebula` or `dbt-nebulagraph` is on PyPI, and no maintained community adapter exists. So this connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Rosetta

No JDBC URL is offered: this extension connects over Thrift only and does not give the Rosetta CLI a NebulaGraph source.

## Public server

No free public NebulaGraph server that needs no sign-up was found. The vendor's cloud service and playgrounds ask for an account.

## Tested

- 25 unit tests with a stand-in for graphd (the Thrift encoding, decoding of every kind of value, framing over a real socket with split and interleaved answers, values as text, the statement splitter, the row cap, the Data tree's SQL, Test Connection, queries, Stop with `KILL QUERY`, the Data tree, the picker, errors) and 4 for the form.
- Live, against NebulaGraph 3.8.0 in Docker (one metad, one storaged, one graphd with `--enable_authorize=true`): 15 of 15 checks pass (the check space with a tag, an edge type and indexes, Test Connection, typed rows with an exact 64-bit integer and a datetime, a notebook cell, an error, the Data tree with keys, types and indexes and its SQL menu, the space picker, `FETCH PROP` with a pipe and a capped `GO`, a vertex, an edge and a path as text, a write, SQL and a missing space, a wrong password, Stop, and `KILL QUERY` ending a running query).

## Logo

`assets/logo.svg` is a plain tile with the letters NG, drawn for this extension. It is not NebulaGraph's logo.

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run pack -- nebulagraph       # from the repository root: builds dist/rosetta-studio.nebulagraph-<version>.zip
```

The Thrift structures come from NebulaGraph's interface files (`src/interface/graph.thrift` and `common.thrift` in vesoft-inc/nebula, Apache License 2.0); `thrift.js` is written for this extension and reads only what Studio uses.
