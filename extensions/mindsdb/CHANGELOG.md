# Changelog

## 0.1.0

- MindsDB connection (Docker, pip or self-hosted) over MindsDB's MySQL API: tile, form, Test Connection (also checks the default project or database exists), SQL Editor and Notebooks queries in MindsDB SQL with Stop (closes the connection, as the MySQL API has no `KILL QUERY`).
- Data tree: projects, data integrations and `files`, with their tables, views, models, agents and knowledge bases and their columns; columns an integration does not describe are read from one row.
- Database picker for the default project or database.
- Integers beyond 2^53 stay exact (MindsDB labels every integer column as 32-bit).
- Rosetta CLI JDBC URL (MySQL Connector/J; not tested against MindsDB).
- No dbt profile: dbt-mindsdb 1.0.2 pins dbt-core 1.0.1 and does not load on dbt-core 1.8 or later.
- Tested live on MindsDB 26.1.0 in Docker.
