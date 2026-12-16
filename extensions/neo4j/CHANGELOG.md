# Changelog

## 0.1.0

- Neo4j connection: tile, form (an optional `neo4j://`, `neo4j+s://`, `neo4j+ssc://`, `bolt://`, `bolt+s://` or `bolt+ssc://` connection URI, or host, port 7687 and encryption on or off; user name and password, or no sign-in; database with a "List databases" picker from `SHOW DATABASES`; direct `bolt://` connection and read-only sessions under Advanced settings), test, SQL Editor and Notebooks, Data tree. Also Neo4j AuraDB (`neo4j+s://`) and Memgraph (direct connection, no sign-in).
- Queries are Cypher, sent as typed. Several statements separated by `;` run in order in one session and the last result is shown; `:use <database>` switches the database and `:auto` is accepted.
- Results: integers exact (text outside JavaScript's safe range), nodes, relationships and paths as JSON text, temporal values as ISO text, points as text, byte arrays as base64. Statements without `RETURN` answer with one row of counts (nodes created, properties set...). Up to 10,000 rows; Studio's notebook row cap becomes a `LIMIT` on a statement that ends in `RETURN`, and the rows read are capped in any case.
- Stop: each query carries a unique id in its transaction metadata; Stop ends it on the server with `SHOW TRANSACTIONS` and `TERMINATE TRANSACTIONS` (Memgraph's spelling too), closes the session and answers "Query cancelled" at once.
- Data tree: node labels as tables in the schema `nodes`, relationship types as tables in `relationships`, property keys as columns with their types from `db.schema.nodeTypeProperties()` / `db.schema.relTypeProperties()` (sampled from 100 nodes or relationships where those are missing), keys from uniqueness and key constraints, and counts. The Data tree menu's SQL (select rows, count, distinct values, count by value) runs as the matching Cypher.
- A password in a pasted connection URI moves to the keystore; the saved URI never holds it.
- Bundled official Neo4j JavaScript driver (`neo4j-driver` 6.3.2) in `vendor/neo4j-driver.js`.
- No dbt profile (no dbt adapter for Neo4j) and no Rosetta JDBC URL.
