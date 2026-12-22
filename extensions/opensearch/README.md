# OpenSearch for Rosetta Studio

Adds **OpenSearch** as a database connection: a self-managed cluster, the `opensearchproject/opensearch` Docker image, or a managed domain that signs in with a user name and password.

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **OpenSearch** | `opensearch` | The REST API, with Node's `http` and `https`: OpenSearch SQL (`/_plugins/_sql`), PPL (`/_plugins/_ppl`), or requests in the Dev Tools form | None (no maintained adapter) | `jdbc:opensearch://host:9200` (the OpenSearch JDBC driver) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs OpenSearch SQL, PPL and Dev Tools requests in the SQL Editor and Notebooks (with **Stop**), shows indices, aliases and data streams in the Data tree, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.opensearch-<version>.zip` from this repository's `dist/` folder, and switch it on. It has no driver to bundle: it talks to OpenSearch with Node's own `http` and `https`.
2. **Connections → Add**, pick OpenSearch, fill in the form and press **Test Connection**. It asks `GET /` that the server is OpenSearch, then runs `SELECT 1` through the SQL plugin.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | Without `https://` (it is taken off if pasted). A managed domain: its endpoint. |
| Port | `9200` | A managed domain endpoint uses 443. |
| Use HTTPS | On | OpenSearch installs with the security plugin on, which serves HTTPS. Turn it off for a node started with `DISABLE_SECURITY_PLUGIN=true`. **Trust the server certificate** accepts a self-signed certificate (such as the demo certificate of a default install). |
| Sign in with | User name and password | **No sign-in** for a node with the security plugin off; **User name and password** (basic auth), for the security plugin's internal users (e.g. `admin`) and for fine-grained access control on a managed domain. |

**List indices** shows the cluster's indices, aliases and data streams (names starting with a dot, and the plugins' own `top_queries-*` and `security-auditlog-*` indices, left out).

The user name and password go to Studio's keystore (`db-user-<name>`, `db-password-<name>`), where the Rosetta CLI reads them; they are never written into `main.conf` as text. Only the secrets of the chosen sign-in are kept.

A user that is not an admin needs read access to the indices, the SQL and PPL permissions (the security plugin's `sql_full_access` and `ppl_full_access` roles, or `cluster:admin/opensearch/ppl` and `cluster:admin/opensearch/sql`), and, for Stop to end the query on the cluster, the `cluster:monitor/tasks/lists` and `cluster:admin/tasks/cancel` permissions.

Not in 0.1.0: IAM (AWS Signature Version 4) sign-in for Amazon OpenSearch Service and OpenSearch Serverless, JWT, and client certificates.

## dbt

There is no maintained dbt adapter for OpenSearch on PyPI, so the connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Rosetta layers

The Rosetta CLI gets `jdbc:opensearch://<host>:<port>`, or `jdbc:opensearch://https://<host>:<port>` with HTTPS, the URL form of the OpenSearch JDBC driver (`org.opensearch.jdbc.Driver`, Maven `org.opensearch.driver:opensearch-sql-jdbc`). The user and password come from `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. The driver goes through the same SQL plugin. Not tested with the Rosetta CLI.

## How queries run

Each statement of a run (split on `;`, outside strings and comments) is sent on its own; the last result is shown. A run may mix SQL and PPL statements.

### OpenSearch SQL (the default)

- One `POST /_plugins/_sql?format=jdbc` per statement. Columns keep the plugin's types (`long`, `integer`, `keyword`, `text`, `double`, `timestamp`, ...); a column given an alias (`COUNT(*) AS n`) is named by its alias.
- Quote names with `` `backticks` `` (`` SELECT * FROM `logs-2026.12` ``). **"Double quotes" make a string in OpenSearch SQL, not a name.** Name an index alone; a backticked pattern such as `` `logs-*` `` reads several.
- A text field with a `keyword` sub-field is sorted, grouped and compared by its own name (`ORDER BY customer`); SQL cannot name `customer.keyword`, so the Data tree does not list multi-fields.
- Full-text search: `WHERE MATCH(customer, 'ada')`, `MATCH_PHRASE`, `MULTI_MATCH`, `QUERY_STRING`, and `SCORE()`.
- A result shows at most **10,000 rows** (the plugin's `plugins.query.size_limit`, 10,000 by default, applies to each query). The extension does not ask for cursor pages: with `fetch_size` the plugin sends a `GROUP BY` or a `LIMIT` to its legacy engine, which gives other column types (seen on 2.19.9).
- Whole numbers past 2^53 (`long`, `unsigned_long`) stay text so no digit is lost; objects and arrays are JSON text.

### PPL

A statement that starts with `source=` (or `search source=`), and the PPL commands `describe <index>` and `show datasources`, go to `POST /_plugins/_ppl`:

```
source=flights | where dep_delay > 15 | stats count() as late, avg(dep_delay) as avg_delay by carrier | sort - avg_delay
```

PPL takes no comments, so `--` and `/* */` comments are taken out before it is sent. `DESCRIBE TABLES LIKE ...` stays SQL. On 2.19.9 a PPL `eval` before `stats` makes the plugin aggregate in memory over at most 10,000 documents (the size limit), so such a count can come out low on a big index.

### EXPLAIN

`EXPLAIN <sql>` or `EXPLAIN source=...` sends the statement to the plugin's `_explain` endpoint and shows its plan as one row (`plan`, JSON text).

### Dev Tools requests

The editor also takes requests the way the Dev Tools console of OpenSearch Dashboards writes them: a method line, then an optional JSON body. Several requests in one run go one after another; the last answer is shown. Lines starting with `#` or `//` are comments.

```
GET /flights/_search
{
  "query": { "range": { "dep_delay": { "gt": 15 } } }
}
```

- Search hits become rows: `_id`, `_index`, `_score`, then the top-level `_source` fields (nested objects and arrays as JSON text).
- A search with `size: 0` and one bucket aggregation becomes a row per bucket (key, `doc_count`, the metrics under it); other aggregations become one row of metric values.
- `_count`, `_cat/*` (asked for as JSON) and other answers become rows too. `_bulk` and `_msearch` take one JSON document a line; a `_bulk` with failed actions is shown as an error.

**What runs.** Reads run on anything: every `GET` and `HEAD`; `POST` to `_search`, `_msearch`, `_count`, `_mget`, `_field_caps`, `_validate`, `_explain`, `_analyze`, `_pit`, `_refresh` and similar; and `POST` to the SQL and PPL plugins (`/_plugins/_sql`, `/_plugins/_ppl`, their `_explain`, `/_plugins/_sql/close`) and `/_plugins/_asynchronous_search`. Of the writes, only those you would expect from the console on your own data run, and only on **one index named in full** (no `*` or `?` wildcard, no comma list, no `_all`, no index whose name starts with a dot):

| Write | Requests |
|---|---|
| Create an index, add to its mapping | `PUT /<index>`, `PUT` or `POST /<index>/_mapping` |
| Documents | `PUT`/`POST /<index>/_doc[/<id>]`, `PUT /<index>/_create/<id>`, `POST /<index>/_update/<id>`, `DELETE /<index>/_doc/<id>` |
| Many documents | `POST /_bulk`, `POST`/`PUT /<index>/_bulk`, `POST /<index>/_update_by_query`, `POST /<index>/_delete_by_query` |
| Aliases | `POST /_aliases`, `PUT`/`DELETE /<index>/_alias/<name>` |
| Delete an index | `DELETE /<index>` (one index by its full name) |

Everything else (cluster settings, the security, ML and other plugins' APIs, snapshots, templates, `_reindex`, closing indices) is refused with a message; use Dev Tools in OpenSearch Dashboards, or `curl`, for those.

### Notebooks

Studio caps a notebook cell with `SELECT * FROM (<cell>) AS rs_result LIMIT n`. OpenSearch SQL runs such a subquery only for simple SELECTs, and PPL not at all, so the extension unwraps it: a SQL `SELECT` without `LIMIT` gets `LIMIT n`, a PPL `source=` pipeline gets `| head n`, and anything else (a `SELECT` with its own limit, `SHOW`, `DESCRIBE`, `EXPLAIN`, a Dev Tools request) is cut to n rows as it is read.

### Stop

Every request carries an `X-Opaque-Id` header with an id of its own, and the SQL and PPL plugins pass it on to the searches they run. **Stop** looks the running task up (`GET /_tasks`), cancels it (`POST /_tasks/<id>/_cancel`) and drops the request; the grid reads `Query cancelled`.

Tested live on 2.19.9: the task cancel ends a running SQL query, PPL query and Dev Tools search within about a second, with no task left on the cluster. Dropping the connection alone ends a Dev Tools search (OpenSearch cancels a search whose HTTP connection closes) but **not** a SQL or PPL query, which keeps running on the cluster until it is done. So for a user without the tasks permissions, Stop frees the grid at once, but a SQL or PPL query goes on running on the server.

### Data tree

From `GET /_resolve/index/*`, the indices' `_mapping` and `GET /`:

- Indices are tables, aliases and data streams are views (an alias or data stream has the fields of the indices behind it). Names starting with a dot (system and hidden indices, data stream backing indices) and the plugins' `top_queries-*` and `security-auditlog-*` indices are left out.
- Columns are the mapped fields with dot paths (`address.city`) and `nested` fields and their children, with OpenSearch's field types. Plain object fields are not columns themselves, and multi-fields are left out (see above).
- The schema is the cluster's name (`cluster_name` from `GET /`). There are no primary or foreign keys.

## Elasticsearch

An Elasticsearch server is told apart at Test Connection (`GET /` names no `opensearch` distribution) and gets a message to use the Elasticsearch connection instead. OpenSearch and Elasticsearch share most of the REST API, but their SQL lives at different endpoints with different formats.

## Tested

- 32 unit tests with a stand-in for the REST API: sign-in headers, the JDBC URL, SQL and PPL through their plugins, the choice between them, EXPLAIN, big numbers, the notebook row cap, Dev Tools parsing and which requests run, hits and aggregations as rows, plugin errors, the Data tree, the form and the keystore, and Stop.
- Live, against `opensearchproject/opensearch:2` (2.19.9) in Docker:
  - security plugin off (HTTP, no sign-in): 16 of 16 checks pass (setup through Dev Tools requests, Test Connection, typed rows with a long past 2^53, a SQL notebook cell, an error, the Data tree with an alias as a view, the index list, PPL with a `| head` notebook cell, EXPLAIN for SQL and PPL, `MATCH`, a Dev Tools search, a refused wildcard DELETE, and Stop for SQL, PPL and a Dev Tools search, with no task left on the cluster);
  - security plugin on (HTTPS with the demo certificate and **Trust the server certificate**, user `admin`): the same 16 of 16. A wrong password, an untrusted certificate and HTTP against the HTTPS port each get a clear error.
- Not tested: a managed domain (needs an account) and the JDBC URL with the Rosetta CLI. OpenSearch Playground is a Dashboards site without a public REST endpoint, and it could not be reached from the test machine; no free public OpenSearch REST endpoint without sign-up was found.

## Logo

`assets/logo.svg` is a plain tile with the letters OS drawn for this extension. It is not the OpenSearch project's logo.

## Development

```
npm test                               # from this folder: node --test tests/*.test.js
npm run pack -- opensearch             # from the repository root: builds dist/rosetta-studio.opensearch-<version>.zip
```
