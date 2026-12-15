# Changelog

## 0.1.4

- Whole numbers past 2^53 (a BIGINT such as 9007199254740993) now show exactly in query results and notebooks. Before, they came back rounded to the nearest double.

## 0.1.3

- The connection tile and the saved connection now show Teradata's own logo mark, from Teradata's Covalent icon set.

## 0.1.2

- Notebooks: Studio caps a notebook query with LIMIT, which Teradata does not have; the query is rewritten to TOP.

## 0.1.1

- Saving the form now puts the user name and password in Studio's keystore, where Studio reads them before a dbt or Rosetta command. Before, every dbt command failed with "Env var required but not provided: db-user-<name>" until the login was added by hand.

## 0.1.0

- Teradata (Vantage) connection: tile, form, test, SQL Editor and Notebooks queries with Stop, Data tree from the DBC views.
- TD2 and LDAP sign-in, TLS modes with a CA file, `encryptdata`, extra teradatasql settings.
- dbt support: `dbt-teradata` (`type: teradata`) profiles, on the v1 (Python) engine.
- Rosetta CLI JDBC URLs (`jdbc:teradata://`).
