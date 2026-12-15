# Changelog

## 0.1.0

- Dremio connection: tile, form (Dremio Software or Dremio Cloud, host, port, project ID, HTTPS, user name and password or personal access token, default context with a "List spaces and sources" picker, where dbt builds tables and views, Data tree filter), test, SQL Editor and Notebooks queries with Stop (job cancel), Data tree with tables, views and columns.
- Queries through Dremio's REST API with no driver. 64-bit integers and decimals come back as exact text; lists, structs and maps as JSON. At most 10,000 rows per statement.
- Notebooks: Studio's row cap is put on the query itself, so an ORDER BY keeps its order.
- dbt support: `dbt-dremio` (`type: dremio`) profiles for Software and Cloud, for the v1 (Python) engine. Saving the form stores the login, the space and the space folder in Studio's keystore; the password reference has an empty default.
- Rosetta CLI JDBC URL (`jdbc:arrow-flight-sql://`, Arrow Flight SQL JDBC).
- Tested against Dremio OSS 26.0.5, with dbt-dremio 1.11.0.
