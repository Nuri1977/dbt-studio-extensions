# Changelog

## 0.1.0

- MongoDB connection: tile, form (an optional `mongodb://` or `mongodb+srv://` connection string, or hosts and port; no sign-in or user name, password and authentication database; database with a "List databases" picker; TLS; direct connection and a Data tree filter under Advanced settings), test, SQL Editor and Notebooks, Data tree.
- Queries are mongosh-style commands (`db.<collection>.find(...)`, `aggregate`, `countDocuments`, `distinct`, `db.getCollectionNames()`, `show dbs`, `use`, ...) or a JSON command document run with `db.command`. Arguments are read by the extension's own literal parser (relaxed JSON, regular expressions, extended JSON, `ObjectId()`, `ISODate()`, `NumberLong()`, `NumberDecimal()` and the other shell helpers), never evaluated.
- Writes: insert, update, replace, delete, `createIndex`, `createCollection`, `createView` and `drop`, answered with counts.
- Rows are flattened documents (nested values as JSON text); ObjectId as hex, dates as ISO text, int64 and Decimal128 exact. Up to 10,000 rows; Studio's notebook row cap becomes a limit.
- Stop: each command carries a unique `comment`; Stop ends it on the server with `killOp` and answers "Query cancelled" at once.
- Data tree: collections as tables and views as views, with fields inferred from a `$sample` of 100 documents and `_id` as the primary key; `admin`, `config`, `local` and `system.*` left out.
- A password in a pasted connection string moves to the keystore; the saved string never holds it.
- Bundled official MongoDB Node.js driver (`mongodb` 6.22.0) in `vendor/mongodb.js`.
- No dbt profile (no dbt adapter for MongoDB) and no Rosetta JDBC URL (MongoDB's JDBC driver reaches only Atlas SQL).
- Tested against MongoDB 8 (`mongo:8` Docker image).
