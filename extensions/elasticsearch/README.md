# Elasticsearch for Rosetta Studio

Adds **Elasticsearch** as a database connection: a self-managed cluster, an Elastic Cloud deployment, or the `elasticsearch` Docker image.

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **Elasticsearch** | `elasticsearch` | The REST API, with Node's `http` and `https`: Elasticsearch SQL (`/_sql`), or requests in the Kibana Dev Tools form | None (no maintained adapter) | `jdbc:es://host:9200/` (Elastic's JDBC driver, paid licence on the cluster) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs Elasticsearch SQL and Dev Tools requests in the SQL Editor and Notebooks (with **Stop**), shows indices, aliases and data streams in the Data tree, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.elasticsearch-<version>.zip` from this repository's `dist/` folder, and switch it on. It has no driver to bundle: it talks to Elasticsearch with Node's own `http` and `https`.
2. **Connections → Add**, pick Elasticsearch, fill in the form and press **Test Connection** (it runs `SELECT 1` through the SQL API).

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | Without `https://` (it is taken off if pasted). Elastic Cloud: the deployment's Elasticsearch endpoint. |
| Port | `9200` | Elastic Cloud endpoints use 443 (or 9243). |
| Use HTTPS | Off | Elastic Cloud needs it, and so does Elasticsearch 8 as it installs by default. **Trust the server certificate** accepts the self-signed certificate Elasticsearch 8 makes on first start. |
| Sign in with | User name and password | **No sign-in** for a node with security switched off; **User name and password** (basic auth, e.g. `elastic`); **API key**: the encoded key as Kibana or `POST /_security/api_key` gives it, or `id:api_key`, which is encoded on save. Sent as `Authorization: ApiKey <key>`. |

**List indices** shows the cluster's indices, aliases and data streams (names starting with a dot left out).

The user name, password and API key go to Studio's keystore (`db-user-<name>`, `db-password-<name>`, `db-token-<name>`), where the Rosetta CLI reads them; they are never written into `main.conf` as text. Only the secret of the chosen sign-in is kept.

## dbt

There is no maintained dbt adapter for Elasticsearch: none is published on PyPI (`dbt-elasticsearch` and similar names do not exist there, checked December 2026). So the connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Rosetta layers

The Rosetta CLI gets `jdbc:es://<host>:<port>/`, or `jdbc:es://https://<host>:<port>/` with HTTPS, as Elastic's JDBC documentation gives it. The user and password come from `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`; with an API key, the URL carries `?apiKey=${db-token-<name>}` (the driver's `apiKey` property).

It needs Elastic's JDBC driver (`org.elasticsearch.xpack.sql.jdbc.EsDriver`, Maven `org.elasticsearch.plugin:x-pack-sql-jdbc`) in the CLI's drivers folder. **Elastic's JDBC client requires a Platinum subscription** (or Enterprise, or a trial) on the cluster: on the free Basic licence the server refuses it (`current license is non-compliant for [jdbc]`, seen on 8.17.0). Studio's own queries do not use JDBC and work on Basic.

## How queries run

### Elasticsearch SQL

- Each statement is one `POST /_sql?format=json` request; the extension follows the cursor's pages (1,000 rows each) and closes the cursor (`POST /_sql/close`) when it stops early. Several statements in one run go one after another; the last result is shown.
- A result shows at most **10,000 rows**.
- Columns keep Elasticsearch's SQL types (`long`, `keyword`, `text`, `datetime`, ...). Whole numbers past 2^53 (`long`, `unsigned_long`) stay text so no digit is lost; dates stay the text Elasticsearch sent; objects and arrays are JSON text.
- Name an index alone (`SELECT * FROM orders`); quote names with dashes or dots (`"logs-2026.01"`). A catalog or cluster prefix does not work in Elasticsearch SQL.

### Dev Tools requests

The editor also takes requests the way Kibana's Dev Tools console writes them: a method line, then an optional JSON body. Several requests in one run go one after another; the last answer is shown. Lines starting with `#` or `//` are comments.

```
GET /orders/_search
{
  "query": { "match": { "customer": "ada" } }
}
```

- Search hits become rows: `_id`, `_index`, `_score`, then the top-level `_source` fields (nested objects and arrays as JSON text).
- A search with `size: 0` and one bucket aggregation becomes a row per bucket (key, `doc_count`, the metrics under it); other aggregations become one row of metric values.
- `_count`, `_cat/*` (asked for as JSON), ES|QL (`POST /_query`), SQL and other answers become rows too.
- `_bulk` and `_msearch` take one JSON document a line. A `_bulk` with failed actions is shown as an error.

**What runs.** Reads run on anything: every `GET` and `HEAD`, and `POST` to `_search`, `_msearch`, `_count`, `_sql`, `_query`, `_mget`, `_field_caps`, `_validate`, `_explain`, `_analyze`, `_async_search`, `_pit`, `_eql`, `_terms_enum`, `_refresh` and similar. Of the writes, only those you would expect from the console on your own data run, and only on **one index named in full** (no `*` or `?` wildcard, no comma list, no `_all`, no index whose name starts with a dot):

| Write | Requests |
|---|---|
| Create an index, add to its mapping | `PUT /<index>`, `PUT` or `POST /<index>/_mapping` |
| Documents | `PUT`/`POST /<index>/_doc[/<id>]`, `PUT /<index>/_create/<id>`, `POST /<index>/_update/<id>`, `DELETE /<index>/_doc/<id>` |
| Many documents | `POST /_bulk`, `POST`/`PUT /<index>/_bulk`, `POST /<index>/_update_by_query`, `POST /<index>/_delete_by_query` |
| Aliases | `POST /_aliases`, `PUT`/`DELETE /<index>/_alias/<name>` |
| Delete an index | `DELETE /<index>` (one index by its full name) |

Everything else (cluster settings, security, snapshots, ILM, templates, `_reindex`, closing or force-merging indices, licences) is refused with a message; use Kibana Dev Tools or `curl` for those.

### Notebooks

Studio caps a notebook cell with `SELECT * FROM (<cell>) AS rs_result LIMIT n`, which Elasticsearch SQL cannot run. The extension unwraps it: a `SELECT` without `LIMIT` or `TOP` gets `LIMIT n` (which also lets `ORDER BY` an aggregate run), and anything else (a `SELECT` with its own limit, `SHOW`, `DESCRIBE`, a Dev Tools request) is cut to n rows as it is read.

### Stop

Every request carries an `X-Opaque-Id` header with an id of its own. **Stop** looks the running task up (`GET /_tasks`), cancels it (`POST /_tasks/<id>/_cancel`) and drops the request; the grid reads `Query cancelled`. Tested live: the task cancel alone ends a running SQL query within about a second, and so does dropping the connection alone (Elasticsearch cancels a search whose HTTP connection closes), so Stop also works for a user without the `monitor` and `manage` cluster privileges the tasks API needs.

### Data tree

From `GET /_resolve/index/*` and the indices' `_mapping`:

- Indices are tables, aliases and data streams are views (an alias or data stream has the fields of the indices behind it). Names starting with a dot (system and hidden indices, data stream backing indices) are left out.
- Columns are the mapped fields with dot paths (`address.city`), multi-fields (`customer.keyword`), `nested` fields and their children, and runtime fields, with Elasticsearch's field types. Plain object fields are not columns themselves.
- The schema is the cluster's name (Elasticsearch SQL's catalog, from `SELECT DATABASE()`). There are no primary or foreign keys.

## OpenSearch

OpenSearch is not supported: its SQL plugin answers at `/_plugins/_sql` with other request and answer formats, and it has not been tested. Test Connection against it says that the server has no Elasticsearch SQL API.

## Tested

- 28 unit tests with a stand-in for the REST API: sign-in headers, the JDBC URL, SQL pages and cursors, big numbers, the notebook row cap, Dev Tools parsing and which requests run, hits and aggregations as rows, the Data tree, errors and Stop.
- Live, against `elasticsearch:8.17.0` in Docker with security on (basic auth over HTTP) and the free Basic licence: 13 of 13 checks pass (setup through Dev Tools requests, Test Connection, typed rows with a long past 2^53, a notebook cell, an error, the Data tree with an alias as a view, the index list, a Dev Tools search and aggregation, a refused wildcard DELETE, and Stop for SQL and for a search, with no task left on the cluster).
- API key sign-in, checked by hand against the same container: Test Connection passes with the encoded key and with `id:api_key`, and a wrong key gets a clear error. The live tests use an API key when `ELASTICSEARCH_API_KEY` is set.
- Not tested: HTTPS against a live cluster (unit-tested only), Elastic Cloud (needs an account), and the JDBC URL with the Rosetta CLI (the driver needs a Platinum licence). No free public Elasticsearch documented by its owner could be reached from the test machine.

## Logo

`assets/logo.svg` is a neutral database mark drawn for this extension. It is not Elastic's logo.

## Development

```
npm test                               # from this folder: node --test tests/*.test.js
npm run pack -- elasticsearch          # from the repository root: builds dist/rosetta-studio.elasticsearch-<version>.zip
```
