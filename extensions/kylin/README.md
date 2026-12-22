# Apache Kylin

Adds [Apache Kylin](https://kylin.apache.org) as a database connection in Rosetta Studio.

- **Connect** to a Kylin server (port 7070) with a user name and password (Kylin's own users or LDAP), over HTTP or HTTPS. Every query runs in a project; "List projects" fills it in.
- **SQL Editor and Notebooks**: queries go over the Kylin REST API (`POST /kylin/api/query`). Queries that match a built model answer from its indexes; others go to query push-down. A script runs statement by statement and shows the last result.
- **Data tree**: the project's tables and columns, read the way Kylin's JDBC driver reads them (`GET /kylin/api/query/tables_and_columns`). Primary keys of the project's models are marked.
- **Rosetta CLI**: a JDBC URL for the Kylin JDBC driver, `jdbc:kylin://host:7070/project`.

## dbt

There is no maintained dbt adapter for Apache Kylin, so this connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Notes

- Results show at most 10,000 rows.
- Kylin sends every value as text. Integers come back as numbers when JavaScript holds them exactly; a BIGINT beyond 9007199254740991 and every DECIMAL stay exact text.
- Stop drops the request in Studio. Kylin's REST API has no way to cancel a query by a client id, so the query ends on the server at its own timeout.
- Kylin 5 answers a query that no model covers only when query push-down can read the table; on the standalone image that needs an internal table, or the error is "Table ... is not an internal table".

## Install

**Settings → Extensions → Install from file**, pick `rosetta-studio.kylin-<version>.zip` from this repository's `dist/` folder, and switch it on.

## Tests

```
node --test tests/
```

Tested against Apache Kylin 5.0.2 (the official standalone image, project learn_kylin with the SSB sample).
