# Changelog

## 0.1.0

- ArangoDB connection: tile, form (host, port 8529, TLS on or off with "trust the server certificate", a pasted URL fills all three; sign in with user and password, a JWT, or no sign-in; database with a "List databases" picker), Test Connection, a **Server info** button, SQL Editor and Notebooks, Data tree.
- Talks to ArangoDB's HTTP API with Node's own `http`/`https` modules: no driver and nothing bundled.
- Test Connection asks `/_api/version`, refuses a server that is not ArangoDB and checks the database. After it, and on **Server info**, one line shows the version, license, role, storage engine and database.
- Queries are AQL, sent as typed to `/_api/cursor` and read a batch at a time with the cursor id, up to 10,000 rows. Several queries separated by `;` run in order and the last result is shown; a write that returns nothing answers with its write stats. Studio's notebook row cap caps the rows read and deletes the cursor.
- Results: object attributes as columns, other values in a `value` column; 64-bit integers exact; nested objects and arrays as JSON text; AQL types per column.
- Stop: each query carries a marker comment; Stop kills it on the server (`/_api/query/current`, `DELETE /_api/query/<id>`), deletes its cursor and drops the request.
- Data tree: each database a schema; collections and edge collections with sampled attributes, types and counts, `_key` as the key, `_from`/`_to` marked and referencing the vertex collections of the named graphs; arangosearch and search-alias views with their indexed fields; named graphs with their edge definitions. The Data tree menu's SQL runs as AQL.
- Clear messages for SQL typed by mistake, a missing collection or database, a wrong sign-in or an expired token, a server that is not reachable, and TLS set the wrong way round.
- No dbt profile (no dbt adapter for ArangoDB) and no Rosetta JDBC URL.
