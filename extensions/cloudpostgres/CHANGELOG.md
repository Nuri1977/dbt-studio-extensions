# Changelog

## 0.1.0

- Cloud PostgreSQL connection for managed PostgreSQL: Amazon RDS and Aurora PostgreSQL, Google Cloud SQL for PostgreSQL, Azure Database for PostgreSQL Flexible Server, or any PostgreSQL over TLS. Tile, form (provider, host, port, database with a "List databases" picker, sign-in, user, SSL mode, CA certificates, schema with a "List schemas" picker), Test Connection, SQL Editor and Notebooks queries with Stop (`pg_cancel_backend` from a second connection), Data tree with tables and views of every user schema, primary keys, foreign keys and identity columns.
- Provider defaults: `verify-full` with the included Amazon RDS CA bundle (AWS), `verify-ca` with the instance's `server-ca.pem` (Cloud SQL), `verify-full` with the public roots (Azure). Errors name the CA that was tried, a host name missing from the certificate, a server that takes only TLS, a firewall or security group.
- Sign-in with tokens, fetched for every new connection: AWS IAM (RDS auth token signed in the extension with AWS Signature Version 4; credentials from the form and keystore, the AWS_* variables, `~/.aws/credentials` profiles, or `aws configure export-credentials` for SSO profiles), Google IAM (`gcloud auth print-access-token`), Microsoft Entra (`az account get-access-token --resource-type oss-rdbms`). The AWS secret key and session token are kept in Studio's keystore only.
- Server check: version and cloud service (RDS, Aurora with `aurora_version()`, Cloud SQL, Azure), the TLS session (`pg_stat_ssl`), a read-only replica (Aurora reader), `rds_iam` membership.
- Host notes: Aurora writer, reader and custom endpoints, a host name of another cloud, the retired Azure Single Server `user@server` form, an IP instead of an RDS endpoint, the Cloud SQL Auth Proxy.
- dbt support: `dbt-postgres` profiles with `sslmode` and `sslrootcert`; with a token sign-in `pass` reads `db-token-<name>`, filled by the form's "Get a token for dbt" button.
- Rosetta CLI JDBC URL (`jdbc:postgresql://` with `sslrootcert`, or Java's trust store for the public roots).
- Queries through the pure-JavaScript `pg` driver (node-postgres 8.23.1), bundled in `vendor/pg.js`.
- Tested against PostgreSQL 17.12 with TLS and a test CA (`postgres:17-alpine`), with dbt-core 1.12.8 and dbt-postgres 1.11.0. Not tested against the cloud services themselves.
