# Changelog

## 0.1.0

- Azure Cosmos DB for NoSQL connection (Azure account or the Linux emulator): tile, form with endpoint URI, account key (with the emulator's well-known key one click away), optional database with a picker, and a self-signed certificate choice for HTTPS; test, SQL Editor and Notebooks queries with Stop, Data tree.
- Talks to the Cosmos DB REST API with Node's own `http`, `https` and `crypto`; every request is signed with the master key (HMAC-SHA256), so it bundles no SDK.
- Cosmos DB SQL: the container is read from `FROM` (`demo.flights` or a container of the connection's database), continuation pages are followed up to the row cap, documents are flattened into columns without the system properties, and a query Azure's gateway refuses across partitions runs on the container's single partition key range.
- Stop drops the request and reads no more pages.
- Data tree: databases and containers, with `id` and the partition key as key columns and properties sampled from documents.
- No dbt profile and no Rosetta JDBC URL.
- Tested live on the Cosmos DB Linux emulator (vnext-preview, EN20261202); real Azure accounts not tested.
