# Changelog

## 0.1.0

- SAP HANA connection (SAP HANA Cloud, SAP HANA 2.0, SAP HANA Express): tile, form (host, port, user, password, optional tenant database, Use TLS with trust-the-certificate, schema with a "List schemas" picker), test, SQL Editor and Notebooks queries with Stop (`ALTER SYSTEM CANCEL SESSION` from a second connection, or closing the connection when SAP HANA refuses the cancel), Data tree with tables and views of every user schema (`SYS.TABLE_COLUMNS`, `SYS.VIEW_COLUMNS`), with primary keys (`SYS.CONSTRAINTS`), foreign keys (`SYS.REFERENTIAL_CONSTRAINTS`) and identity columns.
- Queries through SAP's pure-JavaScript driver `hdb` (2.30.1), bundled in `vendor/hdb.js`. Integers beyond 2^53, `DECIMAL`, dates, times and timestamps come back as text; binary values as `0x...` hex; `NCLOB` as text.
- Several statements in one run go one after the other (SAP HANA takes one per call); SQLScript blocks (`DO BEGIN ... END`, `CREATE PROCEDURE ... END`) stay whole.
- The schema is set with `SET SCHEMA` when the connection opens; empty means the user's own schema.
- Notebooks: Studio's row cap is put on the query itself, so an ORDER BY keeps its order.
- dbt support: `dbt-saphanacloud` profiles (`type: saphanacloud`), for the v1 (Python) engine.
- Rosetta CLI JDBC URL (`jdbc:sap://`, SAP's ngdbc driver, with `databaseName`, `encrypt`, `validateCertificate` and `currentschema`).
- Unit tested only; the live test waits for an SAP HANA server (see README).
