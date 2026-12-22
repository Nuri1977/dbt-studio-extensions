# MongoDB for Rosetta Studio

Adds **MongoDB** as a database connection: a self-hosted server or replica set (such as the `mongo` Docker image), or MongoDB Atlas with its `mongodb+srv://` connection string.

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **MongoDB** | `mongodb` | the official MongoDB Node.js driver ([`mongodb`](https://www.npmjs.com/package/mongodb) 6.22.0), bundled | none | none |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs mongosh-style commands in the SQL Editor and Notebooks (with **Stop**), and shows its collections in the Data tree.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.mongodb-<version>.zip` from this repository's `dist/` folder, and switch it on. The driver is bundled; nothing else is installed.
2. **Connections → Add**, pick MongoDB, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Connection string | empty | Optional: `mongodb://...` or `mongodb+srv://...` (Atlas). When set, Host and Port are hidden and not used. A user name and password pasted in it move to the User and Password fields, so the saved string never holds the password. |
| Host / Port | `localhost` / `27017` | One or more hosts separated by commas (`host` or `host:port`). |
| Sign in with | No sign-in | Or **User name and password** (SCRAM): User, Password and the authentication database (`admin` when empty, unless the connection string names an `authSource`). |
| Database | empty | Where `db.<collection>` commands run. **List databases** fills a picker (`admin`, `config` and `local` left out). Empty: the database in the connection string, or `test`. |
| Use TLS / Trust the server certificate | Off | `mongodb+srv://` turns TLS on by itself. |
| Advanced: Direct connection | Off | Talk to the one server named, not the replica set it belongs to (for a replica set member reached through a port forward). |
| Advanced: Databases shown in the Data tree | empty | Names separated by commas; empty shows every database but `admin`, `config` and `local`. |

The user name and password go to Studio's keystore as on other connections; there is no dbt profile or `main.conf` that holds them.

## Writing queries

Studio's editor sends text; MongoDB does not run SQL, so the editor takes what mongosh takes:

```
db.orders.find({ status: 'paid', total: { $gt: 10 } }, { _id: 0, customer: 1, total: 1 }).sort({ total: -1 }).limit(20)
db.orders.aggregate([{ $match: { ordered: { $gte: ISODate('2026-01-01') } } }, { $group: { _id: '$customer', n: { $sum: 1 } } }])
db.orders.countDocuments({ customer: /^a/i })
db.orders.distinct('status')
db.getCollectionNames()
show dbs
use shop
{ "listCollections": 1, "nameOnly": true }
```

- **Reads**: `find` / `findOne` with `.sort()`, `.skip()`, `.limit()`, `.project()`, `.hint()`, `.collation()`, `.maxTimeMS()`, `.count()`; `aggregate`, `countDocuments`, `estimatedDocumentCount`, `distinct`; `db.getCollectionNames()`, `db.getCollectionInfos()`, `db.stats()`, `db.<collection>.getIndexes()`, `show dbs`, `show collections`, `use <database>`, `db.getSiblingDB('x')`, `db.getCollection('name')`.
- **Commands**: a JSON command document on its own (`{ "ping": 1 }`) runs with `db.command`; also `db.runCommand({...})` and `db.adminCommand({...})`. A command that answers with a cursor shows its first batch.
- **Writes**: `insertOne`, `insertMany`, `updateOne`, `updateMany`, `replaceOne`, `deleteOne`, `deleteMany` (a filter is required; `{}` matches everything), `createIndex`, `db.createCollection()`, `db.createView()` and `db.<collection>.drop()`. They answer with one row of counts. `db.dropDatabase()` is not offered.
- **Values** are literals, read by the extension's own parser and never evaluated (no `eval`, `Function` or `vm`): objects with bare or quoted keys, arrays, strings in single, double or back quotes, numbers, `true` / `false` / `null`, regular expressions (`/^a/i`), extended JSON (`{ "$oid": "..." }`, `{ "$date": "..." }`), and the helpers `ObjectId()`, `ISODate()`, `new Date()`, `Date.now()`, `NumberLong()`, `NumberInt()`, `NumberDecimal()`, `Timestamp()`, `UUID()`, `BinData()`, `MinKey()`, `MaxKey()`. Variables, functions and arithmetic are refused with a message.
- Several commands run one after another, separated by `;` or line breaks; the last result is shown.

## Results

- Rows are the documents, flattened: top-level fields are columns (`_id` first, then in the order they first appear). Nested documents and arrays are shown as JSON text.
- ObjectId as its hex text, dates as ISO text, int64 (`NumberLong`) and `Decimal128` as exact text, binary as base64 (UUIDs as UUID text). Each column's type is its most common BSON type.
- At most 10,000 rows. Notebooks: Studio's row cap is taken off the cell and applied to the command (a find gets `.limit(n)`, an aggregation a closing `$limit` stage, except one that writes with `$out` / `$merge`).
- **Stop** answers at once: each command runs with a unique `comment`, and Stop ends the server operation with `killOp` on what `currentOp` lists for that comment, and closes the cursor. That needs the `inprog` and `killop` privileges (the root user has them); without them the operation finishes on its own on the server.

## Data tree

Each database (`admin`, `config` and `local` left out) is a schema; its collections are tables and its views are views (`system.*` collections left out). Fields are inferred from a `$sample` of 100 documents: each field's most common BSON type (from `$type` on the server), nullable when some documents lack it or hold null, `_id` first as the primary key.

## dbt

There is no dbt adapter for MongoDB: the `dbt-mongodb` package on PyPI is a name reserved by dbt Labs with no functionality (0.0.1.dev2, "Reserved namespace for a future dbt Labs project"), and no maintained community adapter exists. So this connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Rosetta

No JDBC URL is offered. MongoDB's JDBC driver (Atlas SQL, Maven `org.mongodb:mongodb-jdbc`) documents `jdbc:mongodb://...`, but it connects only to Atlas SQL endpoints, not to a `mongod` or a self-hosted replica set, and its required `database` setting can only be passed as a connection property, not in the URL. The Rosetta CLI does not list MongoDB among its databases either.

## Tested

- 29 unit tests with a stand-in for the driver (the command reader, values, rows, the notebook cap, writes, Stop, the Data tree, the picker, the form).
- Live, against `mongo:8` in Docker (server 8.3.18) with a root user: 14 of 14 checks pass (Test Connection, typed rows, a notebook cell, an error, the Data tree with a view, the database picker, aggregate / count / distinct / a command document, writes, Stop with `killOp`, a connection string, a wrong password).
- Not tested against MongoDB Atlas, which needs an account. No free public MongoDB server with published read-only credentials was found.

## Logo

`assets/logo.svg` is a neutral database mark drawn for this extension. It is not MongoDB's logo.

## Building the bundled driver

```
npm ci --prefix .build && node .build/build.mjs
```

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run pack -- mongodb           # from the repository root: builds dist/rosetta-studio.mongodb-<version>.zip
```
