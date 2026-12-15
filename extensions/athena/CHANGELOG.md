# Changelog

## 0.1.0

- Amazon Athena connection: tile, form (region, workgroup, query result location, sign-in with access keys, an AWS profile or the environment, data catalog, database with a picker, optional endpoint), test, SQL Editor and Notebooks queries with Stop (`StopQueryExecution`), Data tree from `information_schema` for the connection's database, catalog and database pickers.
- Calls the Athena API with AWS Signature V4 made by Node's own crypto (matches botocore's signature), so it bundles no AWS SDK.
- Results: every page of GetQueryResults, the header row dropped, integers as numbers, big integers and decimals kept as text.
- Notebooks: Studio's row cap is put on the query itself, so an ORDER BY keeps its order.
- dbt support: `dbt-athena-community` profiles (`type: athena`), for the v1 (Python) engine.
- Rosetta CLI JDBC URL (Athena JDBC driver 3).
- Tested without AWS on a local stand-in (the Athena API on top of Trino 484): 10 of 10 live tests and `dbt debug`. Not yet tested on real AWS.
