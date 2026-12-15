# Apache Druid

Adds [Apache Druid](https://druid.apache.org) as a database connection in Rosetta DBT Studio.

- **Connect** to the Router (port 8888) or a Broker (8082), with no sign-in or with a user name and password (the `druid-basic-security` extension), over HTTP or HTTPS.
- **SQL Editor and Notebooks**: queries go over the Druid SQL API. Stop cancels a running query on the server. `INSERT INTO ... PARTITIONED BY` and `REPLACE INTO ... OVERWRITE ...` run as SQL-based ingestion tasks (they need the `druid-multi-stage-query` extension on the cluster) and are followed until the task ends. `SET` statements, such as `SET sqlTimeZone = 'Europe/Skopje';`, may come before a query.
- **Data tree**: datasources (schema `druid`), lookups and views, with their columns. `sys` and `INFORMATION_SCHEMA` are hidden.
- **Rosetta CLI**: a JDBC URL for the Avatica driver, `jdbc:avatica:remote:url=http://host:8888/druid/v2/sql/avatica/`.

## dbt

There is no maintained dbt adapter for Apache Druid, so this connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Notes

- Results show at most 10,000 rows.
- BIGINT values that JavaScript cannot hold exactly (above 9007199254740991) are shown as text, exact.
- Every datasource has the time column `__time`; filtering on it lets Druid skip segments.

## Install

**Settings → Extensions → Install from file**, pick `dbt-studio.druid-<version>.zip` from this repository's `dist/` folder, and switch it on.

## Tests

```
node --test tests/
```

Tested against Apache Druid 34.0.0 (the official Docker cluster: coordinator, broker, historical, middlemanager, router).
