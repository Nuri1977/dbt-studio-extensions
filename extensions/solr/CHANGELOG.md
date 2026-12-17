# Changelog

## 0.1.0

- Apache Solr connection (SolrCloud or a standalone server, self-managed or the `solr` Docker image): tile, form with base path, HTTPS and two sign-ins (none, user and password), test, SQL Editor and Notebooks queries with Stop, Data tree (collections or cores as tables with their schema fields, aliases as views), collection list.
- Talks to Solr's HTTP API with Node's own `http` and `https`, so it bundles no driver. Two query forms: Solr SQL (Parallel SQL on Apache Calcite) through the collection's `/sql` handler, with the result-set tuples shown as rows, and requests such as `GET /<collection>/select?q=...` or `POST /<collection>/query` with a JSON body, with documents, facets, groups, stats and lists shown as rows. Only reads and the common writes (documents through `/update` and fields through `/schema` on one collection named in full, creating or deleting one collection by name) run.
- A SQL `SELECT` without `LIMIT` gets one, and Studio's notebook wrapper is taken off, so the inner `ORDER BY` holds.
- Stop drops the request at once. Solr has no way to stop a running SQL statement or `/select` from outside, so the server finishes the work.
- Test Connection tells a server that is not Solr, a wrong base path, a server that asks for a sign-in and a server without the sql module apart.
- No dbt profile: there is no maintained dbt adapter for Solr.
- Rosetta CLI JDBC URL for Solr's JDBC driver (through ZooKeeper), when a default collection is set.
- Tested live on Solr 9.11.0 in Docker (SolrCloud with the sql module), with and without the Basic Authentication plugin, and on a standalone server.
