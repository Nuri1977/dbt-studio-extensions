# Azure Cosmos DB for Rosetta Studio

Adds **Azure Cosmos DB for NoSQL** as a database connection: an Azure Cosmos DB account (NoSQL API), or the Cosmos DB Linux emulator.

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **Azure Cosmos DB** | `cosmosdb` | The Cosmos DB REST API, with Node's `http`, `https` and `crypto`, each request signed with the account key: **Cosmos DB SQL** (the NoSQL query language) | None (no maintained adapter) | None |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs Cosmos DB SQL in the SQL Editor and Notebooks (with **Stop**), and shows databases and containers in the Data tree, with each container's partition key and the properties found in its documents.

Only the **NoSQL API** is covered. The MongoDB, Cassandra, Gremlin and Table APIs of Cosmos DB, and Azure Cosmos DB for PostgreSQL, are other protocols.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.cosmosdb-<version>.zip` from this repository's `dist/` folder, and switch it on. It has no SDK to bundle.
2. **Connections → Add**, pick Azure Cosmos DB, fill in the form and press **Test Connection** (it lists the account's databases with a signed request, and checks the database on the connection when there is one).

## The form

| Field | Notes |
|---|---|
| Endpoint URI | Azure: `https://<account>.documents.azure.com:443/` (the URI on the account's **Keys** page). Emulator: `http://localhost:8081/` when it runs with `--protocol http`, `https://localhost:8081/` otherwise. Without a scheme, `https://` is assumed. |
| Account key | The primary or secondary key (base64). A read-only key is enough to browse and query. **Use the emulator's key** fills in the emulator's well-known key, which Microsoft publishes for local use (and the emulator's endpoint, when the field is empty). |
| Accept a self-signed certificate | Shown for `https://` endpoints: accepts the emulator's own certificate without checking it. Leave it off for Azure. |
| Database (optional) | With a database, a query can name a container alone (`FROM flights f`), and the Data tree shows only that database. **List databases** fills the picker. |

The account key goes to Studio's keystore as the connection's password (`db-password-<name>`).

## dbt and Rosetta

There is no maintained dbt adapter for Azure Cosmos DB for NoSQL, so the connection has no dbt badge and no dbt profile (`capabilities.dbt: false`). There is no free JDBC driver for the NoSQL API that the Rosetta CLI could use, so the extension gives no JDBC URL.

## How queries run

- The query language is Cosmos DB's own **SQL** for the NoSQL API (`SELECT * FROM flights f WHERE f.dep_delay > 10`). Each query is `POST /dbs/{db}/colls/{container}/docs` with `Content-Type: application/query+json`, `x-ms-documentdb-isquery: True` and `x-ms-documentdb-query-enablecrosspartition: True`, signed with the master key (HMAC-SHA256 over the verb, resource type, resource link and `x-ms-date`; API version `2018-12-31`).
- **Which container.** A Cosmos DB query runs against one container, and in its SQL the name after `FROM` is only an alias. The extension reads the container from `FROM`: `FROM demo.flights f` (database and container), or `FROM flights f` with the database on the connection (or when the account has one database). The database part is taken off before the query is sent. `FROM t IN demo.flights.tags` and a container named inside a subquery in `FROM` work too. A container whose name is no plain identifier (`my-coll`) is read as `ROOT`. The list of databases and containers is kept for 30 seconds and read again when a name is not in it.
- **Pages.** The extension follows `x-ms-continuation` pages (up to 1,000 documents each, `x-ms-max-item-count`) until there are no more or the row cap is reached. A result shows at most **10,000 rows**.
- **Rows.** Each document's top-level properties are the columns, in order of appearance; nested objects and arrays are JSON text; `SELECT VALUE` rows that are not objects show in one column, `value`. The properties Cosmos DB adds to every document (`_rid`, `_self`, `_etag`, `_attachments`) are left out unless the query names them; `_ts` stays. Whole numbers past 2^53 are shown as text (Azure keeps numbers as 64-bit floats; the emulator keeps the digits).
- Several queries separated by `;` run one after another; the last result is shown. Cosmos DB SQL only reads: documents are written with the REST API or an SDK, not from the editor.
- **Cross-partition queries on Azure.** Azure's gateway refuses some queries across partitions (`ORDER BY`, aggregates, `GROUP BY`, `DISTINCT`) unless a query plan made by an SDK drives them. When it does, the extension reads the container's partition key ranges: with one range (usual for a container under 50 GB with at most 10,000 RU/s), it runs the query on that range, which gives the full answer. With several, it says so and suggests filtering on the partition key. Not tested against Azure.

### Notebooks

Studio caps a notebook cell with `SELECT * FROM (<cell>) AS rs_result LIMIT n`, which Cosmos DB SQL cannot run. The extension takes the wrapper off and stops reading pages at n rows.

### Stop

Cosmos DB has no request that ends a running query. **Stop** drops the HTTP request and asks for no further pages, so the grid reads `Query cancelled` at once. On Azure each page runs for at most a few seconds, so nothing more runs after Stop. The emulator finishes a statement it has started even when the request is dropped (seen live: a 7-second query went on running after Stop, and the next query waited for it).

### Data tree

- Databases are schemas, containers are tables (`GET /dbs`, `GET /dbs/{db}/colls`).
- Columns come from `SELECT TOP 100 * FROM c` on each container: `id`, then the partition key's top-level property (both marked as key columns: a document is found by both), then the other properties in order of appearance, with their JSON types (`string`, `number`, `boolean`, `object`, `array`, or `string|number` for a mixed property), and `_ts` last. A property missing from some documents, or null in some, is nullable. An empty container shows `id` and the partition key.

## Tested

- 27 unit tests with a stand-in for the REST API: the signature against the example in Microsoft's REST documentation, signed headers, validation, endpoints, TLS, Test Connection, which container a query reads, rows, pages and the row cap, the notebook wrapper, the cross-partition fallback, errors in Azure's and the emulator's formats, a container made after the list was read, several statements, Stop, the Data tree, the picker and the form.
- Live, against the **Cosmos DB Linux emulator** (`mcr.microsoft.com/cosmosdb/linux/azure-cosmos-emulator:vnext-preview`, release EN20261202, started with `--protocol http`): **12 of 12** checks pass (Test Connection, typed rows with a 64-bit id, a notebook cell with `GROUP BY`, a clear error, the Data tree, the database picker, `SELECT *` without system properties, a container named alone and quoted as the Data tree does, 1,200 rows over two continuation pages and a cap of 7, a syntax error, key columns in the Data tree, and Stop).
- HTTPS, checked by hand against the same emulator started with `--protocol https`: the self-signed certificate is refused with a clear message, accepted with **Accept a self-signed certificate**, and an `http://` endpoint against it gets a clear message.
- The emulator does not check request signatures, so the signature is checked against Microsoft's documented example instead.
- **Not tested: a real Azure Cosmos DB account** (needs an Azure subscription), including the key check, Azure's error format and the cross-partition fallback, which are unit-tested only. No free public Cosmos DB endpoint that needs no sign-up was found.

## Logo

`assets/logo.svg` is a neutral database mark drawn for this extension. It is not Microsoft's logo.

## Development

```
npm test                               # from this folder: node --test tests/*.test.js
npm run pack -- cosmosdb               # from the repository root: builds dist/rosetta-studio.cosmosdb-<version>.zip
```
