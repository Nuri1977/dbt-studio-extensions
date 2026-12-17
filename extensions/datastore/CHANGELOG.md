# Changelog

## 0.1.0

- Google Cloud Datastore connection (Firestore in Datastore mode, or the Datastore emulator): tile, form with project id, optional database id, sign-in with Application Default Credentials, a service-account key file or the emulator host, and an optional namespace with a picker; test, SQL Editor and Notebooks queries with Stop, Data tree.
- Talks to the Datastore API over gRPC with the generated client of `@google-cloud/datastore` 11.4.2, bundled into `vendor/datastore.js` (plain JavaScript, no native parts).
- GQL with batch paging up to 10,000 rows; `FROM namespace.kind` reads another namespace; keys show as `KEY(...)` literals, nested values as JSON text, and integers past 2^53 keep every digit. Aggregation queries, with a `COUNT(*)` stand-in on the emulator.
- Stop cancels the running call and reads no further batch.
- Data tree: namespaces as schemas, kinds as tables, `__key__` and the properties as columns, with types from a sample of entities.
- No dbt profile and no Rosetta JDBC URL: there is no maintained dbt adapter and no free JDBC driver for Datastore.
- Tested live on the Datastore emulator of Google Cloud SDK 596.0.0 in Docker.
