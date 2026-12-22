# Inlet source: MongoDB

A **MongoDB** source for [Rosetta Inlet](../core): reads the collections of a MongoDB database (a server, a replica set or a MongoDB Atlas cluster) into any Inlet destination, as tables.

It has its own driver (mongodb, bundled in `vendor/`), so it needs no Studio connection and no other extension: the connection string goes in the Inlet form and into Studio's keystore.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-mongodb-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → MongoDB**, and paste the connection string.

## Settings

| Field | Default | Notes |
|---|---|---|
| Connection string | | `mongodb://` or `mongodb+srv://` (Atlas: Connect → Drivers) with the user and password in it. Its user needs read access to the database. Kept in Studio's keystore. |
| Database | the string's | The database to read, when the connection string names none or another one. |
| Collections | every one | Only these. `system.*` collections are always left out. Views are read like collections. |
| Documents sampled for the columns | 1000 | The columns are the top-level fields found in a random sample of this many documents. |
| Documents per query | 5000 | At most 10000. |

## Streams

- One stream per collection, keyed by `_id`, with the database as the namespace.
- Columns are the top-level fields in the sample. Nested documents and arrays arrive as JSON; a field whose type changes between documents arrives as JSON too, so nothing is lost. ObjectIds arrive as their hex text, dates as timestamps, 64-bit and decimal numbers exactly.
- A date or number field named like `updated_at` or `modified_at` is offered as the cursor; any field can be picked.
- Full refresh pages by `_id`. Incremental reads documents past the saved cursor up to the cursor's maximum at the start of the sync, sorted by the cursor, and saves a checkpoint only for cursor values whose documents have all been read.
- A field that appears only in documents outside the sample is not read. Discover the streams again (or raise the sample size) when new fields appear.

## Tests

- `npm test`: type mapping and command literals, no server needed.
- `tests/live.js` (`npm run test:live` at the repository root): a full sync into a DuckDB warehouse with the source's own driver: discover (nested documents, arrays, a 64-bit `_id`), first sync with 2,500 documents paged by ObjectId, a view, incremental with one document changed and one added, dedup on `_id`, overwrite and append, a sync with nothing new, and a reset. Passed on MongoDB 7.0. Settings are in the file's header.
