# Changelog

## 0.1.3

- Whole numbers past 2^53 (a BIGINT such as 9007199254740993) now show exactly in query results and notebooks. Before, they came back rounded to the nearest double.

## 0.1.2

- The Db2 and Db2 for i tiles and saved connections now show the IBM DB2 logo.

## 0.1.1

- Saving the form now puts the user name and password in Studio's keystore, where Studio reads them before a dbt or Rosetta command. Before, every dbt command failed with "Env var required but not provided: db-user-<name>" until the login was added by hand.

## 0.1.0

- IBM Db2 (LUW and z/OS) and IBM Db2 for i connections: tile, form, test, SQL Editor and Notebooks queries with Stop, Data tree.
- dbt support: `ibm-dbt-db2` (`type: db2`) and `dbt-db2fori` (`type: db2_for_i`) profiles.
- Rosetta CLI JDBC URLs (`jdbc:db2://` and `jdbc:as400://`).
