# Changelog

## 0.1.4

- The connection tile and the saved connection now show Microsoft's SQL Server logo, the same image Studio uses for its built-in SQL Server connection.

## 0.1.3

- Notebooks: SQL cells now run. Studio caps a notebook query with LIMIT, which SQL Server does not have; the query is rewritten to TOP, or OFFSET/FETCH when it sorts.

## 0.1.2

- Saving the form now puts the user name and password in Studio's keystore, where Studio reads them before a dbt or Rosetta command. Before, every dbt command failed with "Env var required but not provided: db-user-<name>" until the login was added by hand.

## 0.1.1

- dbt profiles now use the `mssql-python` backend by default, which needs no ODBC driver on the computer. Naming an ODBC driver in the advanced settings switches the profile to `pyodbc` with that driver.
- Tested against SQL Server 2022: connection test, queries, Stop, Data tree, dbt on both backends, and the JDBC URL.

## 0.1.0

- Microsoft SQL Server connection (also Azure SQL Database and Azure SQL Managed Instance): tile, form, test, SQL Editor and Notebooks queries with Stop, Data tree with primary and foreign keys.
- Sign-in with a SQL Server login, or Microsoft Entra ID (user and password, service principal, or the default credential: environment, managed identity, `az login`).
- Queries through the pure-JavaScript `mssql` driver (12.8.4), bundled in `vendor/mssql.js`.
- dbt support: `dbt-sqlserver` (`type: sqlserver`) profiles, for the v1 (Python) engine.
- Rosetta CLI JDBC URL (`jdbc:sqlserver://`, Microsoft JDBC Driver for SQL Server).
