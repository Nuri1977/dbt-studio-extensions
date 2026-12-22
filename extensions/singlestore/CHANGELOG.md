# Changelog

## 0.1.1

- The note under the form now names the right dbt adapter, dbt-singlestore.
- Checked in the Rosetta Studio 1.8.2 desktop app.

## 0.1.0

- SingleStore connection (Helios, self-managed or the Dev Image): tile, form (host, port, user, password, Use TLS, database with a "List databases" picker), test, SQL Editor and Notebooks queries with Stop (`KILL QUERY` from a second connection), Data tree with tables and views of every user database and their primary keys.
- Queries through the pure-JavaScript `mysql2` driver, bundled in `vendor/mysql2.js`.
- dbt support: `dbt-singlestore` profiles (`type: singlestore`), for the v1 (Python) engine.
- Rosetta CLI JDBC URL (`jdbc:singlestore://`, SingleStore JDBC driver).
- Unit tested only; the live test waits for a SingleStore server (see README).
