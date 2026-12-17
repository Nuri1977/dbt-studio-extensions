# Changelog

## 0.1.0

- Apache Ignite 2.x connection (self-managed or the `apacheignite/ignite` Docker image): tile, form with TLS and two sign-ins (none, user and password), a schema, schema and cache pickers, test, SQL Editor and Notebooks queries with Stop, Data tree (SQL tables under their schemas with their columns; the SYS views on request).
- Talks to the client connector with Ignite's thin client binary protocol (1.6.0), written in the extension with Node's own `net` and `tls`, so it bundles no driver: SQL fields queries with cursor paging (1,024 rows a page, 10,000 rows at most, the cursor closed after them), every binary value of SQL results read into grid cells (including `DATE` as Ignite 2.17 sends it, through its optimized marshaller), and column types from the values.
- Ignite SQL as it is; several statements run in turn. Studio's notebook wrapper is taken off, so the cell's `ORDER BY` holds.
- Stop drops the connection and runs `KILL QUERY` for the query, found by its mark in `SYS.SQL_QUERIES`.
- Errors without Java class names, SQL states and the repeated statement; a cluster that asks for a sign-in, a wrong password, a TLS mismatch and a self-signed certificate each get their own message.
- No dbt profile: there is no maintained dbt adapter for Ignite.
- Rosetta CLI JDBC URL for Ignite's JDBC thin driver.
- Tested live on Ignite 2.17.0 in Docker: in memory, with authentication and native persistence, and with TLS on the client connector.
