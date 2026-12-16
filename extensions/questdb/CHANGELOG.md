# Changelog

## 0.1.0

- QuestDB connection (open source, Enterprise or Docker): tile, form (host, port 8812, database, user, password, SSL mode, dbt port), test, SQL Editor and Notebooks queries with Stop, Data tree with tables, views and materialized views.
- Queries through the pure-JavaScript `pg` driver over the PostgreSQL wire protocol, bundled in `vendor/pg.js`. Big integers, decimals and timestamps come back as text.
- **Stop** sends the PostgreSQL cancel request from a second socket; QuestDB ends the statement with "cancelled by user".
- The Data tree shows QuestDB's own type names (from `table_columns()`) and marks the designated timestamp.
- Notebook row cap put on `SELECT` / `WITH` queries; `SHOW` statements and bare table names keep Studio's wrapper.
- dbt support: `dbt-questdb` profiles (`type: questdb`, the HTTP port 9000) written from QuestDB's documentation; not run, since the adapter is a QuestDB Enterprise wheel that is not on PyPI.
- Rosetta CLI JDBC URL (`jdbc:postgresql://`, PostgreSQL JDBC driver).
- Neutral database mark drawn for this extension, not QuestDB's logo.
- Tested against QuestDB 10.3.0 (`questdb/questdb:latest`, Docker).
