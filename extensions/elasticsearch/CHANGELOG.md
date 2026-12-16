# Changelog

## 0.1.0

- Elasticsearch connection (self-managed, Elastic Cloud, Docker): tile, form with HTTPS and three sign-ins (none, user and password, API key), test, SQL Editor and Notebooks queries with Stop, Data tree (indices as tables, aliases and data streams as views), index list.
- Talks to the REST API with Node's own `http` and `https`, so it bundles no driver. SQL runs through the Elasticsearch SQL API with its cursor pages; requests in the Kibana Dev Tools form (`GET /index/_search` and a JSON body) run too, with hits, aggregations and other answers shown as rows. Only reads and the common index and document writes run; a DELETE never runs on a wildcard, a list or `_all`.
- Stop cancels the running task (found by its `X-Opaque-Id`) and drops the request.
- No dbt profile: there is no maintained dbt adapter for Elasticsearch.
- Rosetta CLI JDBC URL (Elastic's JDBC driver, which needs a Platinum or Enterprise licence on the cluster).
- Tested live on Elasticsearch 8.17.0 in Docker on the free Basic licence.
