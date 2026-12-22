# Inlet source: MongoDB

A **MongoDB** source for [Rosetta Inlet](../core): reads the collections of a MongoDB database (a server, a replica set or a MongoDB Atlas cluster) into any Inlet destination, as tables.

It reads through a MongoDB connection saved in dbt Studio, so the login stays in Studio's keystore. That connection type comes from this repository's **MongoDB** extension (`dbt-studio.mongodb`), so install that too.

## Install

1. Install and switch on **Rosetta Inlet** (`dbt-studio.inlet`) and the **MongoDB** extension (`dbt-studio.mongodb`), and save a MongoDB connection in Studio.
2. **Settings → Extensions → Install from file**, pick `dbt-studio.inlet-source-mongodb-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → MongoDB**, and pick your saved connection.

## Settings

| Field | Default | Notes |
|---|---|---|
| Studio MongoDB connection | none | Required. Its user needs read access to the database. |
| Database | the connection's | Another database on the same server, if you want. |
| Collections | every one | Only these. `system.*` collections are always left out. Views are read like collections. |
| Documents sampled for the columns | 1000 | The columns are the top-level fields found in a random sample of this many documents. |
| Documents per query | 5000 | At most 10000, which is what the MongoDB extension returns for one command. |

## Streams

- One stream per collection, keyed by `_id`, with the database as the namespace.
- Columns are the top-level fields in the sample. Nested documents and arrays arrive as JSON; a field whose type changes between documents arrives as JSON too, so nothing is lost. ObjectIds arrive as their hex text, dates as timestamps, 64-bit and decimal numbers exactly.
- A date or number field named like `updated_at` or `modified_at` is offered as the cursor; any field can be picked.
- Full refresh pages by `_id`. Incremental reads documents past the saved cursor up to the cursor's maximum at the start of the sync, sorted by the cursor, and saves a checkpoint only for cursor values whose documents have all been read.
- A field that appears only in documents outside the sample is not read. Discover the streams again (or raise the sample size) when new fields appear.

## Tests

- `npm test`: type mapping and command literals, no server needed.
- `tests/live.js` (`npm run test:live` at the repository root): a full sync into a DuckDB warehouse through the MongoDB extension's own connector: discover (nested documents, arrays, a 64-bit `_id`), first sync with 2,500 documents paged by ObjectId, a view, incremental with one document changed and one added, dedup on `_id`, overwrite and append, a sync with nothing new, and a reset. Passed on MongoDB 7.0. Settings are in the file's header.
