# Changelog

## 0.1.1

- The connection badge is now dark yellow (#C7A100), the color Rosetta Studio's ClickHouse example uses. The bright yellow (#FAFF69) made the white badge text unreadable in the desktop app.
- Tested in the Rosetta Studio 1.8.2 desktop app: connection screen, saved connection, Data tree, SQL editor, notebook SQL cell, dbt debug and dbt run.

## 0.1.0

- ClickHouse connection: tile, form (host, port, user, password, Use HTTPS with "Trust the server certificate", database with a "List databases" picker), test, SQL Editor and Notebooks queries with Stop (`KILL QUERY` by the query's id, then the request is dropped), Data tree with the tables and views of every user database from `system.columns`, with the primary key columns.
- Started from the ClickHouse example in Rosetta Studio's extension guide (`docs/extensions/examples/clickhouse`). Like the example it talks to ClickHouse's HTTP interface with Node's own `http` and `https`, so it bundles no driver.
- Exact numbers: `Int64`, `UInt64`, `Int128`, `Decimal` come back as text, not rounded. A read-only user (such as the playground's `explorer`) cannot change the settings that ask for this; the query is sent again without them, and large integers are still kept as the text the server sent.
- Several statements in one run share a session, so a `SET` applies to the statements after it; the last result is shown. A statement with its own `FORMAT` clause shows the server's text in one cell.
- Clear messages: the server version is cut from ClickHouse's errors, and network errors say what to check (wrong port, plain HTTP on a TLS port, the native port 9000).
- Notebooks: Studio's row cap is put on the query itself, so an ORDER BY keeps its order.
- dbt support: `dbt-clickhouse` (`type: clickhouse`, `driver: http`) profiles with `secure` and `verify`, for the v1 (Python) engine. Saving the form stores the login and the database in Studio's keystore; the password reference has an empty default for users without a password. An imported profile on the native ports is moved to the HTTP ports.
- Rosetta CLI JDBC URL (`jdbc:clickhouse:http(s)://`, ClickHouse JDBC driver).
- Tested against ClickHouse 25.8 (Docker), with dbt-core 1.12.8 and dbt-clickhouse 1.10.4.
