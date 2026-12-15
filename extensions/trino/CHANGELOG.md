# Changelog

## 0.1.0

- Trino connection, also for Starburst Enterprise, Starburst Galaxy and Presto: tile, form, test, SQL Editor and Notebooks queries with Stop (the query is cancelled on the server too), Data tree of the connection's catalog.
- Talks to the coordinator over the Trino (or Presto) HTTP client protocol with Node's own `http` and `https`: no driver, no dependencies.
- Sign-in with a user name only, a user name and password, a JSON Web Token, or OAuth 2.0 in the browser (Trino's external authentication; not for Presto).
- Catalog and schema pickers in the form (`SHOW CATALOGS`, `SHOW SCHEMAS`), a system role, session properties, a schema filter for the Data tree, a CA certificate file or no certificate check.
- dbt support: `dbt-trino` (`type: trino`) profiles, for the v1 (Python) engine.
- Rosetta CLI JDBC URL (`jdbc:trino://`, or `jdbc:presto://` for Presto).
