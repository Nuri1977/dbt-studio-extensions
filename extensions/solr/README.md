# Apache Solr for Rosetta Studio

Adds **Apache Solr** as a database connection: a SolrCloud cluster or a standalone server, self-managed or the `solr` Docker image, with no sign-in or with the Basic Authentication plugin.

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **Apache Solr** | `solr` | Solr's HTTP API, with Node's `http` and `https`: Solr SQL (`/solr/<collection>/sql`), or requests such as `GET /<collection>/select?q=...` | None (no maintained adapter) | `jdbc:solr://host:9983?collection=x` (Solr's JDBC driver, through ZooKeeper) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs Solr SQL and requests in the SQL Editor and Notebooks (with **Stop**), shows collections and their fields in the Data tree, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.solr-<version>.zip` from this repository's `dist/` folder, and switch it on. It has no driver to bundle: it talks to Solr with Node's own `http` and `https`.
2. **Connections → Add**, pick Apache Solr, fill in the form and press **Test Connection**. It asks `GET /solr/admin/info/system` that the server is Solr, and in SolrCloud runs `SELECT 1` through Solr SQL on the default collection (or the first one).

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | Without `http://` (it is taken off if pasted). |
| Port | `8983` | |
| Base path | `/solr` | Change it only when a proxy serves Solr under another path. |
| Use HTTPS | Off | On for a Solr set up with SSL. **Trust the server certificate** accepts a self-signed certificate. |
| Sign in with | No sign-in | **User name and password** for the Basic Authentication plugin (`security.json`). |
| Default collection | (empty) | Where a SQL statement goes when its `FROM` names no collection; also used for the JDBC URL. |

**List collections** shows the collections and aliases (SolrCloud) or the cores (standalone).

The user name and password go to Studio's keystore (`db-user-<name>`, `db-password-<name>`), where the Rosetta CLI reads them; they are never written into `main.conf` as text. Only the secrets of the chosen sign-in are kept. With the Rule-Based Authorization plugin, the user needs the `read` permission (and `collection-admin-read` and `schema-read` for the Data tree); a refused request reads `The user may not do this: ...`.

Not in 0.1.0: Kerberos, JWT and client-certificate sign-ins, and connecting through ZooKeeper.

## dbt

There is no maintained dbt adapter for Solr on PyPI, so the connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Rosetta layers

With a default collection set, the Rosetta CLI gets `jdbc:solr://<host>:<port + 1000>?collection=<collection>`, the URL form of Solr's JDBC driver (`org.apache.solr.client.solrj.io.sql.DriverImpl`, in `solr-solrj`), which connects through ZooKeeper; the embedded ZooKeeper of `solr -c` listens on the Solr port + 1000. Without a default collection there is no URL. Not tested with the Rosetta CLI.

## How queries run

Results are tabular, in Solr's own query languages: Solr SQL, or Solr's request parameters and JSON Request API. There is no translation from another SQL dialect.

### Solr SQL (the default)

A statement goes to `POST /solr/<collection>/sql` (`stmt=<statement>`), and the result-set tuples become rows, with the column order Solr sends. The collection is the default collection, else the first collection the statement reads `FROM`, else the first collection on the server. Column types come from the collection's schema (`pint`, `string`, `pdate` and so on); computed columns get `long`, `double`, `string` or `boolean` from their values. Whole numbers past 2^53 (a `plong` such as `_version_`) are kept as text, every digit.

Solr SQL needs SolrCloud and, on Solr 9, the sql module: start Solr with `SOLR_MODULES=sql` (or `-Dsolr.modules=sql`). Without it, a statement gets a message that says so, and requests still work.

What to know about Solr SQL (seen on 9.11):

- Quote names with backticks (`` `my-collection` ``); double quotes do not work. Names are not case sensitive.
- A `SELECT` without `LIMIT` reads through the `/export` handler, which needs docValues on every field it returns, and `SELECT *` without `LIMIT` fails. So the extension adds `LIMIT 10000` to a top-level `SELECT` that has none.
- `SELECT *` also answers Solr's internal fields (`_version_`, `_root_` and so on) and `score`; the `_query_` pseudo column is left out.
- `WHERE field = '(a OR b)'` and `WHERE _query_ = 'field:[10 TO *]'` pass Lucene query syntax through; `GROUP BY` with `COUNT(*)`, `COUNT(DISTINCT x)`, `SUM`, `AVG`, `MIN`, `MAX`, `HAVING`, `ORDER BY` and `LIMIT` work. `AVG` of an integer field is a whole number.
- Errors come from the result set's `EXCEPTION` tuple; the extension shows the part that says what went wrong, without the statement repeated and without the parser's list of expected tokens.

Several statements separated by `;` run in turn, and the grid shows the last one.

### Requests

A statement whose first line is `GET <path>` or `POST <path>` is a request, with an optional JSON body on the lines after it. The path is relative to the base path (a leading `/solr` is taken off), and the rest of the line is the path, so a query string may hold spaces:

```
GET /flights/select?q=dep_delay:[10 TO *]&fl=id,carrier,dep_delay&sort=dep_delay desc

POST /flights/query
{"query": "*:*", "limit": 0, "facet": {"carriers": {"type": "terms", "field": "carrier", "facet": {"avg_delay": "avg(dep_delay)"}}}}
```

Answers become rows: documents (with the `fl` or `fields` order kept, and multi-valued fields as JSON text), JSON Facet API buckets (one row per bucket, with its metrics), `facet.field` counts (field, value, count), groups, stats, a real-time get, terms, schema field lists, and collection and alias lists. Anything else is one row of its top-level keys.

Only these run: the read handlers of a collection (`select`, `query`, `get`, `export`, `terms`, `sql`, `tvrh`, `spell`, `suggest`, `browse`, `admin/luke`, `admin/ping` and other read-only admin handlers), `GET` on its `schema` and `config`, `/admin/info/*` and `/admin/metrics`, the Collections API actions `LIST`, `LISTALIASES`, `CLUSTERSTATUS`, `COLSTATUS` and `OVERSEERSTATUS`, the Cores API `STATUS`, and these writes: `POST /<collection>/update` (documents) and `POST /<collection>/schema` (fields) on one collection named in full, and Collections API `CREATE` and `DELETE` of one collection by name. A list, a wildcard or a dot name is refused for writes, and so is everything else (`/stream`, config changes, `RELOAD`, the security endpoints); use the Solr Admin UI or curl for those.

### Notebooks

Studio caps a notebook cell with `SELECT * FROM (<cell>) AS rs_result LIMIT n`. Solr SQL runs such a subquery but drops its `ORDER BY` (seen on 9.11), so the extension unwraps it: a `SELECT` without `LIMIT` gets `LIMIT n`, and anything else (a `SELECT` with its own limit, a request) is cut to n rows as it is read.

### Stop

**Stop** aborts the request and the grid reads `Query cancelled` at once. Solr has no way to stop a running SQL statement from outside, and in tests on 9.11 dropping the connection did not stop a SQL statement or a slow `/select` on the server, nor did the task-management API (`canCancel` with `queryUUID`) find a running `/select` to cancel. So Solr finishes the work it was given; the grid is free again at once.

### Data tree

- SolrCloud: the collections (`/admin/collections?action=LIST`) are tables and the aliases (`LISTALIASES`) are views with the fields of the first collection behind them, under the schema `collections`. A standalone server shows its cores under `cores`.
- Columns are the schema's fields (`/solr/<collection>/schema`) in schema order, then the fields that the index holds from a dynamic field pattern (from `admin/luke`), with Solr's field types; multi-valued fields read `type[]`. Solr's own fields (`_version_`, `_root_`, `_nest_path_`, `_text_`) are left out. The unique key is the primary key.

## Tested

- 33 unit tests with a stand-in for the HTTP API: sign-in headers and the base path, the JDBC URL, Solr SQL through `/sql` (the collection it goes to, the added `LIMIT`, types from the schema, big numbers, `EXCEPTION` tuples), the notebook row cap, request parsing and which requests run, documents, facets, groups and stats as rows, the Data tree for SolrCloud and a standalone server, the collection list, errors, the form and the keystore, and Stop.
- Live, against `solr:9` (9.11.0) in Docker, SolrCloud (`solr-foreground -c`) with `SOLR_MODULES=sql`:
  - no sign-in: 15 of 15 checks pass (a collection created, given fields and filled through requests, Test Connection, typed rows with a `plong` past 2^53, a notebook cell that keeps its `ORDER BY`, a clear error, the Data tree, the collection list, `COUNT(DISTINCT)` with backtick names and `_query_`, a `/select` request with `fl` order and a multi-valued field, a JSON Facet API request, refused writes, the unique key as primary key, and Stop for a slow SQL statement and a slow `/select`);
  - with the Basic Authentication plugin (`solr auth enable`, blocking unknown users): the same 15 of 15. No sign-in, a wrong password, HTTPS against the HTTP port, a closed port and a wrong base path each get a clear error.
  - a standalone server (`solr-precreate`): Test Connection, the cores and their dynamic fields in the Data tree, a `/select` request, and the message for Solr SQL without the sql module.
- Not tested: the JDBC URL with the Rosetta CLI, and Solr behind HTTPS. No free public Solr server for testing was found: the sites listed as using Solr are search front ends, not open Solr endpoints.

## Logo

`assets/logo.svg` is a plain tile with the letters SR drawn for this extension. It is not the Apache Solr logo.

## Development

```
npm test                               # from this folder: node --test tests/*.test.js
npm run pack -- solr                   # from the repository root: builds dist/rosetta-studio.solr-<version>.zip
```
