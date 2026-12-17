# Changelog

## 0.1.0

- Percona Server for MySQL connection: tile, form (host, port, user, password, database with a "List databases" picker, TLS with "Trust the server certificate", "Allow public key retrieval" without TLS), test, SQL Editor and Notebooks queries with Stop (`KILL QUERY` from a second connection), Data tree with tables and views of every user database, primary keys, foreign keys and `AUTO_INCREMENT` columns.
- Check server button: release, thread pool, user statistics, audit log, data masking, keyring, MyRocks, Performance Schema and compression dictionaries, each read on its own so a missing privilege only blanks its own line.
- Data tree marks for MyRocks tables (`engine: MyRocks`), tables encrypted at rest (`encrypted: true`) and compressed columns (`compressed: true`, with `compression_dictionary`).
- SQL assistant notes for Percona-only SQL: user statistics, data masking functions, compressed columns and compression dictionaries, MyRocks, encryption, backup locks.
- Queries through the pure-JavaScript `mysql2` driver (3.27.0), bundled in `vendor/mysql2.js`. Dates, decimals and 64-bit integers come back as text, without time zone shifts or rounding.
- Clear messages for a closed port, an unknown host, a `caching_sha2_password` first sign-in without TLS or public key retrieval, and users set up with the PAM, LDAP, Kerberos or FIDO plugins, which the driver cannot use.
- Notebooks: Studio's row cap is put on the query itself, so an ORDER BY keeps its order.
- dbt support: `dbt-mysql` profiles with `type: mysql`, for the v1 (Python) engine. dbt-mysql 1.7.0 needs dbt Core 1.7.
- Rosetta CLI JDBC URL (`jdbc:mysql://`, MySQL Connector/J).
- Tested against Percona Server 8.0.46-37 (Docker), with dbt-core 1.7.20 and dbt-mysql 1.7.0.
