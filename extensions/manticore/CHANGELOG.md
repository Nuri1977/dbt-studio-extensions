# Changelog

## 0.1.0

- Manticore Search connection (a `searchd` server or the Docker image) over the MySQL protocol: tile, form, test, table list with each table's kind. Always signs in to Manticore's one database, `Manticore`.
- SQL Editor and Notebooks: full-text `MATCH` with `WEIGHT()` and `HIGHLIGHT()`, `FACET`, KNN, `CALL PQ`, `SHOW META`. Studio's notebook row cap becomes the query's own `LIMIT` (with `max_matches` above 1000 rows), since Manticore cannot read the derived-table wrapper.
- Stop: `KILL <connection id>` from a second connection; the stopped connection is then closed so a late `KILL` cannot cut short the next statement. Without `KILL` the connection is closed.
- Data tree from `SHOW TABLES` and `DESCRIBE`: real-time, plain, percolate and distributed tables with their columns, types and properties; the document id marked as the key.
- Browse and query only: no dbt profile (no dbt adapter exists for Manticore) and no Rosetta JDBC URL.
- Tested live on Manticore 32.1.3 in Docker (13 of 13 checks).
