# Apache Pinot

Adds [Apache Pinot](https://pinot.apache.org) as a database connection in Rosetta Studio.

- **Connect** to a Broker (port 8099; 8000 in the quickstart) for queries and to the Controller (port 9000) for tables and schemas, with no sign-in, a user name and password (basic auth) or an access token (Bearer), over HTTP or HTTPS.
- **SQL Editor and Notebooks**: queries go to the Broker (`POST /query/sql`). The multi-stage engine is on by default, so joins, subqueries and window functions work; it can be switched off in the form. Stop cancels the query on the Broker where the cluster allows it (`pinot.broker.enable.query.cancellation`), and otherwise drops the request. `SET` statements, such as `SET timeoutMs = 5000;`, may come before a query.
- **Data tree**: every table with its columns from the Controller's schemas: dimensions, metrics, date-time and complex fields. Multi-value columns show as `STRING_ARRAY` and so on, and upsert primary keys are marked.
- **Rosetta CLI**: a JDBC URL for the Pinot JDBC driver, `jdbc:pinot://controller:9000?useMultistageEngine=true`.

## dbt

There is no maintained dbt adapter for Apache Pinot, so this connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Notes

- Pinot answers a query with no LIMIT with only 10 rows on its single-stage engine. Studio adds `LIMIT 10000` to a SELECT that has none, so the grid shows what the query asks for, up to 10,000 rows.
- LONG values that JavaScript cannot hold exactly (above 9007199254740991) are shown as text, exact. BIG_DECIMAL is shown as exact text.
- Pinot SQL has no INSERT, UPDATE or DELETE: data comes from ingestion.

## Install

**Settings → Extensions → Install from file**, pick `rosetta-studio.pinot-<version>.zip` from this repository's `dist/` folder, and switch it on.

## Tests

```
node --test tests/
```

Tested against Apache Pinot 1.3.0 (the official quickstart image, batch tables such as baseballStats and dimBaseballTeams).
