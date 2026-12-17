# Changelog

## 0.1.0

- OpenSearch connection (self-managed, Docker, or a managed domain that signs in with a user and password): tile, form with HTTPS and two sign-ins (none, user and password), test, SQL Editor and Notebooks queries with Stop, Data tree (indices as tables, aliases and data streams as views), index list.
- Talks to the REST API with Node's own `http` and `https`, so it bundles no driver. Three query languages: OpenSearch SQL through the SQL plugin (`/_plugins/_sql`, JDBC format), PPL through the PPL plugin (`/_plugins/_ppl`) for a statement that starts with `source=`, and requests in the Dev Tools form (`GET /index/_search` and a JSON body), with hits, aggregations and other answers shown as rows. `EXPLAIN` before a SQL or PPL statement shows the plugin's plan. Only reads and the common index and document writes run; a DELETE never runs on a wildcard, a list or `_all`.
- Stop cancels the running task (found by its `X-Opaque-Id`, which the SQL and PPL plugins pass on to their searches) and drops the request.
- Test Connection tells an Elasticsearch server and a server without the SQL plugin apart from OpenSearch.
- No dbt profile: there is no maintained dbt adapter for OpenSearch.
- Rosetta CLI JDBC URL for the OpenSearch JDBC driver.
- Tested live on OpenSearch 2.19.9 in Docker, with the security plugin off and on (HTTPS with the demo certificate, user `admin`).
