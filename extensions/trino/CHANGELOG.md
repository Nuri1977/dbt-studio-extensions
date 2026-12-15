# Changelog

## 0.1.3

- The connection tile and the saved connection now show Trino's own logo, from the Trino project's logo set.

## 0.1.2

- Notebooks: a SQL cell's ORDER BY is kept. Studio wraps the query in a subquery with LIMIT, and Trino drops an ORDER BY inside a subquery; the LIMIT now goes on the query itself.

## 0.1.1

- Saving the form now puts the user name, password or token, the catalog and the schema in Studio's keystore, where Studio reads them before a dbt or Rosetta command. Before, every dbt command failed with "Env var required but not provided: db-user-<name>" until the login was added by hand.
- The dbt profile always sets `cert` (`true`, a CA file, or `false` with `suppress_cert_warning`). Without it dbt-trino printed its certificate-validation warning on every command, and Studio showed a passing `dbt debug` as "Command failed".

## 0.1.0

- Trino connection, also for Starburst Enterprise, Starburst Galaxy and Presto: tile, form, test, SQL Editor and Notebooks queries with Stop (the query is cancelled on the server too), Data tree of the connection's catalog.
- Talks to the coordinator over the Trino (or Presto) HTTP client protocol with Node's own `http` and `https`: no driver, no dependencies.
- Sign-in with a user name only, a user name and password, a JSON Web Token, or OAuth 2.0 in the browser (Trino's external authentication; not for Presto).
- Catalog and schema pickers in the form (`SHOW CATALOGS`, `SHOW SCHEMAS`), a system role, session properties, a schema filter for the Data tree, a CA certificate file or no certificate check.
- dbt support: `dbt-trino` (`type: trino`) profiles, for the v1 (Python) engine.
- Rosetta CLI JDBC URL (`jdbc:trino://`, or `jdbc:presto://` for Presto).
