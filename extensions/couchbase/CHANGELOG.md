# Changelog

## 0.1.0

- Couchbase Server connection (self-managed, Docker): tile, form with TLS, separate Query and management ports, user and password, optional bucket and scope (the query_context) with pickers, and scan consistency request_plus by default; test, SQL Editor and Notebooks queries with Stop, Data tree.
- Talks to the REST APIs with Node's own `http` and `https`, so it bundles no SDK. SQL++ (N1QL) runs through the Query service; `SELECT *` rows show the document's fields as columns, nested values as JSON text, and whole numbers past 2^53 keep every digit.
- Stop deletes the statement from `system:active_requests` by its `client_context_id` and drops the request.
- Data tree: buckets, scopes and collections from the management API (or `system:keyspaces`), fields inferred with `INFER`.
- No dbt profile and no Rosetta JDBC URL: there is no dbt adapter and no free JDBC driver for the Query service.
- Tested live on Couchbase Server 8.0.2 Community in Docker.
