# HEAVY.AI

Adds [HEAVY.AI](https://www.heavy.ai) (HeavyDB, formerly OmniSci and MapD) as a database connection in Rosetta Studio.

- **Connect** to a HeavyDB server on its HTTP port (6278) with a user name and password, over HTTP or HTTPS. A connection works in one database; "List databases" fills it in, and an empty Database means the user's default one (heavyai, or omnisci on older servers).
- **SQL Editor and Notebooks**: queries go over HeavyDB's own Thrift API (Thrift JSON over HTTP, as HEAVY.AI's JavaScript connector sends it). A script runs statement by statement in one session and shows the last result. **Stop** asks the server to interrupt the query; an optional query timeout does the same.
- **Data tree**: the database, its tables and views, and their columns with HeavyDB's types (`TEXT ENCODING NONE`, `DECIMAL(10,2)`, `TIMESTAMP(3)`, `GEOMETRY(POINT, 4326)`, `INTEGER[]`).

The Thrift client (generated from HeavyDB's Thrift IDL) and the parts of the Apache Thrift library it needs are bundled in `vendor/heavyai-thrift.js`; see `vendor/LICENSES.md`. `.build/` rebuilds it (`npm run build:vendor`). Nothing to install, no Java, nothing native.

## dbt

There is no dbt adapter for HEAVY.AI, so this connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Notes

- Use the HTTP port (6278 by default), not the binary Thrift port (6274) or Immerse (6273). Behind a proxy that serves HeavyDB under a path, set **HTTP path** in the advanced settings.
- A HeavyDB session belongs to one database and a query cannot name a table of another database, so the Data tree shows the connection's database. Tables may be named bare or as `database.table`.
- HeavyDB has no primary or foreign keys; the Data tree shows none.
- Results show at most 10,000 rows. Integers come back as numbers when JavaScript holds them exactly; a BIGINT beyond 9007199254740991 stays exact text. HeavyDB sends DECIMAL as a double, shown as text with the column's scale. DATE, TIME and TIMESTAMP are text in UTC, with the timestamp's fractional digits. Arrays are lists, geometry is WKT text.
- Stop needs the server's runtime query interrupt (`enable-runtime-query-interrupt`, on by default). When a server cannot interrupt, Stop still answers at once and drops the request, and the query ends on the server.
- Each request signs in and out again (`connect` / `disconnect`).
- OmniSciDB 5 cannot sort (ORDER BY) rows that carry `TEXT ENCODING NONE`, array or geometry columns, and takes one row per `INSERT ... VALUES`; the error says so.

## Install

**Settings → Extensions → Install from file**, pick `rosetta-studio.heavyai-<version>.zip` from this repository's `dist/` folder, and switch it on.

## Tests

```
node --test tests/
```

Tested against OmniSciDB 5.10.2, the open-source CPU image (`omnisci/core-os-cpu`), which has the same engine and Thrift API as HEAVY.AI.
