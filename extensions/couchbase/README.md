# Couchbase for Rosetta Studio

Adds **Couchbase Server** as a database connection: a self-managed cluster or the `couchbase/server` Docker image.

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **Couchbase** | `couchbase` | The REST APIs, with Node's `http` and `https`: **SQL++ (N1QL)** through the Query service (`POST /query/service`) | None | None |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs SQL++ in the SQL Editor and Notebooks (with **Stop**), and shows buckets, scopes and collections in the Data tree with fields inferred from the documents.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.couchbase-<version>.zip` from this repository's `dist/` folder, and switch it on. It has no SDK to bundle: it talks to Couchbase with Node's own `http` and `https`.
2. **Connections → Add**, pick Couchbase, fill in the form and press **Test Connection** (it runs `SELECT 1` on the Query service).

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | A node that runs the Query service, without `http://` (a scheme, port or path pasted with it is taken off). |
| Use TLS | Off | Switches to HTTPS and to the TLS ports. **Trust the server certificate** accepts the cluster's self-signed certificate. |
| Query port | `8093` (TLS `18093`) | Where SQL++ runs. |
| Management port | `8091` (TLS `18091`) | Where the Data tree reads buckets, scopes and collections. |
| User, Password | `Administrator` | A cluster user (basic auth). Queries need the Query roles on the collections; the Data tree uses the management API when the user may read it, and `system:keyspaces` otherwise. |
| Bucket, Scope | empty | Optional. With a bucket, every statement runs with `query_context` `` default:`bucket`.`scope` `` (scope `_default` when empty), so a collection can be named alone (`SELECT * FROM flights`), and the Data tree shows only that bucket (and scope). **List buckets** and **List scopes** fill the pickers. |
| Queries see writes made just before | On | Sends `scan_consistency: request_plus`, so a `SELECT` sees an `INSERT` run just before it. Switch it off for the faster default (`not_bounded`) on busy clusters. |

The user and password go to Studio's keystore (`db-user-<name>`, `db-password-<name>`), the way Studio's own forms keep them.

## dbt and Rosetta

There is no dbt adapter for Couchbase Server's Query service, so the connection has no dbt badge and no dbt profile (`capabilities.dbt: false`). There is no free JDBC driver for the Query service that the Rosetta CLI could use, so the extension gives no JDBC URL.

## How queries run

- The query language is Couchbase's own **SQL++ (N1QL)**. Each statement is one `POST /query/service` request with a JSON body (`statement`, `client_context_id`, and `query_context` and `scan_consistency` when set). Several statements in one run go one after another; the last result is shown.
- Collections are addressed `` `bucket`.`scope`.`collection` ``; a bucket alone means its `_default` collection. A query needs an index on the collection (`CREATE PRIMARY INDEX ON ...`); without one, the error says so.
- Columns follow the answer's `signature`. `SELECT *` gives each row as `{ alias: document }`; that level is taken off, so the document's fields are the columns. `SELECT RAW` and other scalar rows show in one column, `value`. Nested objects and arrays are JSON text; whole numbers past 2^53 stay text so no digit is lost.
- A `SELECT` (or `WITH ... SELECT`) without a top-level `LIMIT` gets `LIMIT 10001`, and a result shows at most **10,000 rows**. Writes without `RETURNING` show `status`, `mutationCount` and `elapsedTime`.
- The Data tree's menu writes `` SELECT * FROM `demo.travel`.flights `` (Studio quotes the `bucket.scope` schema as one name). After `FROM`, `JOIN`, `INTO`, `UPDATE` and the like, such a name is split back into `` `demo`.`travel`.flights ``. A field whose name has a dot (`` f.`a.b` ``) is not touched.

### Notebooks

Studio caps a notebook cell with `SELECT * FROM (<cell>) AS rs_result LIMIT n`. SQL++ would run it, but would show every row as `{ rs_result: ... }`, so the extension unwraps it: a `SELECT` without `LIMIT` gets `LIMIT n+1` and is cut to n rows, and anything else (a `SELECT` with its own limit, `INFER`, a write) runs as written and is cut to n rows.

### Stop

Every statement carries a `client_context_id` of its own. **Stop** runs `DELETE FROM system:active_requests WHERE clientContextID = "<id>"`, which ends the statement on the server (it answers with status `stopped`), and drops the request; the grid reads `Query cancelled`. Tested live: a statement that runs for over a minute ends within a second and is gone from `system:active_requests`.

### Data tree

- Buckets come from `GET /pools/default/buckets` (memcached buckets left out), scopes and collections from `GET /pools/default/buckets/<bucket>/scopes`. Without access to the management API (a user without the role, or a closed port), they come from `system:keyspaces` through the Query service. The `_system` scope is left out.
- Each collection is a table under the schema `bucket.scope`. Its columns are the top-level fields that `INFER` finds in a sample of 200 documents, with their JSON types (`string`, `number`, `object`, `array`, or `string|number` for a mixed field); a field missing from some documents is nullable. An empty collection has no columns. There are no primary or foreign keys (each document is keyed by `META().id`).

## Tested

- 32 unit tests with a stand-in for the REST APIs: what Studio is given, sign-in, TLS options, query_context and scan consistency, result tables (`SELECT *`, RAW, typed signatures, big numbers), writes, errors, statement splitting, the row cap and notebook cells, Data tree names, Stop, the Data tree from the management API and from `system:keyspaces`, INFER flavors, the pickers and the form.
- Live, against Couchbase Server **8.0.2 Community** (`couchbase/server:community`) in Docker, one node with the Data, Index and Query services: **14 of 14** checks pass (check data in a new scope and collection with a primary index, Test Connection, typed rows with a whole number past 2^53, a notebook cell, a clear error, the Data tree with inferred fields, both pickers, `SELECT *`, a Data tree query, a collection named alone with the connection's bucket and scope, a write in a notebook cell, and Stop with nothing left running).
- Not tested: TLS. Couchbase Server 8.0.2 Community in Docker did not listen on 18091 or 18093, so HTTPS is unit-tested only. Couchbase Capella (needs an account) is not tested.
- No free public Couchbase Server that needs no sign-up was found.

## Logo

`assets/logo.svg` is a neutral database mark drawn for this extension. It is not Couchbase's logo.

## Development

```
npm test                               # from this folder: node --test tests/*.test.js
npm run pack -- couchbase              # from the repository root: builds dist/rosetta-studio.couchbase-<version>.zip
```
