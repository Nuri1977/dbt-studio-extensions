# Cloud PostgreSQL for Rosetta Studio

Adds **Cloud PostgreSQL** as a database connection: managed PostgreSQL in a cloud, with what the cloud services need on top of plain PostgreSQL.

- **Amazon RDS for PostgreSQL** and **Aurora PostgreSQL** (cluster, reader, custom and instance endpoints)
- **Google Cloud SQL for PostgreSQL** (public or private IP, or the Cloud SQL Auth Proxy on this computer)
- **Azure Database for PostgreSQL Flexible Server**
- **Other**: any PostgreSQL server reached over TLS

Studio's own PostgreSQL connection already speaks the protocol. This extension adds the cloud parts: a provider choice that sets TLS defaults (`verify-full`) and the CA to check the server against (Amazon's RDS CA bundle is included), sign-in with **AWS IAM**, **Google IAM** or **Microsoft Entra** tokens instead of a password, a **server check** that shows the TLS session, which cloud service the server looks like and whether it is a read-only replica, host-name notes (Aurora reader/writer endpoints, the retired Azure `user@server` form) and errors that say what to change.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **Cloud PostgreSQL** | `cloudpostgres` | [`pg`](https://www.npmjs.com/package/pg) (node-postgres) 8.23, pure JavaScript, bundled | [`dbt-postgres`](https://pypi.org/project/dbt-postgres/) (`postgres`) | `jdbc:postgresql://host:5432/<database>?sslmode=...&sslrootcert=...` (PostgreSQL JDBC driver) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows the tables and views of every user schema in the Data tree, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.cloudpostgres-<version>.zip` from this repository's `dist/` folder, and switch it on. The driver and the Amazon RDS CA bundle are inside the extension.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core, then the adapter `dbt-postgres`.
3. For token sign-in: the AWS CLI is needed only for SSO profiles; Google IAM needs the Google Cloud CLI (`gcloud auth login`), Microsoft Entra the Azure CLI (`az login`).
4. **Connections → Add**, pick Cloud PostgreSQL, choose the provider, fill in the form and press **Test Connection**, then **Check server**.

## Providers and TLS

Picking a provider sets the SSL mode, the CA and the sign-in choices; every value can be changed afterwards.

| Provider | Host | SSL mode | CA certificates | Sign-in |
|---|---|---|---|---|
| Amazon RDS / Aurora | `<instance>.<id>.<region>.rds.amazonaws.com`; Aurora `<cluster>.cluster-<id>...` (writer), `.cluster-ro-...` (reader) | `verify-full` | **Amazon RDS CA bundle** (included, `certs/aws-rds-global-bundle.pem`) | Password, AWS IAM token |
| Google Cloud SQL | The instance's IP; `127.0.0.1` with the Cloud SQL Auth Proxy | `verify-ca` | **A CA file**: the instance's `server-ca.pem` | Password, Google IAM token |
| Azure Flexible Server | `<server>.postgres.database.azure.com` | `verify-full` | **Public root certificates** (Azure's chain to DigiCert and Microsoft roots that Node and libpq already trust) | Password, Microsoft Entra token |
| Other | The name on the server's certificate | `verify-full` | Public roots, or a CA file | All four |

- **SSL modes** as in libpq: `disable`, `require` (encrypted, certificate not checked), `verify-ca` (the chain is checked, not the host name), `verify-full` (chain and host name).
- **Cloud SQL** with its own per-instance CA: the server certificate names the instance (`project:instance`), not the IP address, so `verify-full` cannot match; use `verify-ca` with the instance's `server-ca.pem`. Instances that use Google's shared CA (CAS) have the DNS name on the certificate, and `verify-full` with that name works. With the **Cloud SQL Auth Proxy** on this computer, connect to `127.0.0.1` with SSL mode `disable`: the proxy encrypts and checks the server itself.
- `verify-ca` against the public roots is refused (it would accept any server with a public certificate); libpq refuses it the same way.
- Errors name what to change: a certificate not signed by the chosen CA (with the CA's name), a host name not on the certificate (connect by the endpoint name, not its IP), a server that takes only TLS (`rds.force_ssl`, `require_secure_transport`), a firewall or security group that does not let this computer in.

### Host notes

The form reads the host name and says:

- an Aurora **reader** endpoint (`.cluster-ro-`) is read-only and spreads connections over the replicas: dbt needs the cluster (writer) endpoint; a custom endpoint may lead to readers only;
- a host name of another cloud than the one picked;
- on Azure, a user typed as `user@server`: Flexible Server takes the plain user name; that form was only for **Single Server**, which Azure retired;
- on AWS, an IP address instead of the endpoint name (the certificate and an IAM token are for the name);
- on Cloud SQL, `127.0.0.1`: the Auth Proxy, so SSL mode `disable` is right.

## Sign-in

| Sign-in | User | Where the token comes from | Lifetime |
|---|---|---|---|
| Password | The database user | Studio's keystore | |
| AWS IAM token | A database user with `GRANT rds_iam TO <user>`; the IAM policy must allow `rds-db:connect` for it | Signed by the extension (AWS Signature Version 4, presigned `Action=connect&DBUser=<user>` for `rds-db`, no AWS SDK) | 15 minutes |
| Google IAM token | The IAM principal added to the instance (a service account without `.gserviceaccount.com`); flag `cloudsql.iam_authentication` on | `gcloud auth print-access-token` | about 1 hour |
| Microsoft Entra token | The Entra user or group name added as a role (`pgaadauth_create_principal`) | `az account get-access-token --resource-type oss-rdbms` | about 1 hour |

- A token is fetched for **every new connection** (the driver asks for the password when it connects), because tokens expire. Open connections stay open after their token expires, as on the services.
- **AWS credentials**, in this order: the access key in the form (its secret access key and session token are kept in Studio's keystore only, never in the saved connection, and are not copied into notebook exports); the `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` / `AWS_SESSION_TOKEN` environment variables (when no profile is named); the named profile (or `AWS_PROFILE`, or `default`) of `~/.aws/credentials` (`AWS_SHARED_CREDENTIALS_FILE`); and, for a profile without keys (IAM Identity Center / SSO, a role, `credential_process`), `aws configure export-credentials --profile <p> --format process`. The **region** is the form's, else the one in the RDS host name, else `AWS_REGION` / `AWS_DEFAULT_REGION`.
- `gcloud` and `az` are run only when that sign-in is chosen, with fixed arguments and no shell (on Windows through the shell, as `.cmd` files need). Their path can be set in the form when they are not on `PATH`. A missing CLI, or one that is not signed in, comes back as a clear error.
- A token sign-in needs TLS (RDS and Azure refuse a token over plain TCP); Google IAM through the Auth Proxy on this computer may use `disable`.
- When a token is refused, the error says what the service needs (`rds_iam` and the policy, `cloudsql.iam_authentication`, an Entra role).

## Server check

**Check server** connects and shows, in one round trip:

- the server version, and which cloud service it looks like, from the settings the services add (`rds.*` for RDS, `apg_*` / `aurora_version()` for Aurora, `cloudsql.*` for Cloud SQL, `azure.*` for Azure);
- the TLS session of this connection (`pg_stat_ssl`: protocol, cipher, bits) and the SSL mode;
- whether the server is **read-only** (`pg_is_in_recovery()` or `transaction_read_only`): an Aurora reader or a read replica, where dbt cannot build;
- whether the user was granted `rds_iam` (then RDS lets it sign in with IAM tokens only).

## dbt

- `profiles.yml` is written from the connection:

  ```yaml
  type: postgres
  host: <endpoint>
  port: 5432
  user: '{{ env_var("db-user-<name>") }}'
  pass: '{{ env_var("db-password-<name>", "") }}'   # a token sign-in: db-token-<name>
  dbname: postgres
  schema: public
  sslmode: verify-full
  sslrootcert: <the CA file>        # the included Amazon bundle, your CA file, or `system` for the public roots
  connect_timeout: 30
  threads: 4
  ```

- **Tokens and dbt.** `dbt-postgres` has no IAM or Entra sign-in of its own, and Studio cannot run code of an extension right before a dbt command. So with a token sign-in the profile reads the password from `db-token-<name>`, which Studio sets from its keystore before every dbt command, and the form's **Get a token for dbt** button fetches a fresh token and stores it there. An RDS token lasts 15 minutes and a Google or Entra token about an hour: press the button again before a dbt run after that. A run that starts in time keeps its connections; dbt opens a new connection for each thread, so a run that takes longer than the token's life can fail when it opens one.
- `sslrootcert` of the included Amazon bundle is the file's path inside the installed extension; after the extension is updated, save the connection again so the path is rewritten. `sslrootcert: system` needs libpq 16 or newer (the psycopg2 2.9.13 tested here has libpq 17).
- `postgres` is one of the v2 (Rust) engine's built-in adapters, so dbt commands also work on the v2 engine (not tested with TLS here).
- A dbt project that is cloned or imported with a `postgres` profile becomes a Cloud PostgreSQL connection with the provider read from the host name and the CA from `sslrootcert`; the password is asked for.

## Rosetta layers

The Rosetta CLI gets `jdbc:postgresql://<host>:<port>/<database>?sslmode=<mode>&sslrootcert=<CA file>&currentSchema=<schema>`; for the public roots `sslfactory=org.postgresql.ssl.DefaultJavaSSLFactory` (Java's own trust store) instead of `sslrootcert`. The user and password are `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. Token sign-in is not passed to the Rosetta CLI: use a password user for it.

## How queries run

- One connection per connection setting, reused between statements and closed after five idle minutes or when the extension is switched off. **Test Connection** always opens a fresh connection (with a fresh token).
- The schema is the connection's search path from the start (`-c search_path=<schema>,public`).
- Dates, times, timestamps, `bigint` and `numeric` come back as the text the server sends. `bytea` is `\x...` hex, arrays and JSON as JSON. Repeated column names get `_2`, `_3`.
- **Stop** sends `pg_cancel_backend(<backend>)` from a second connection (which signs in with its own token).
- Notebooks: the row cap is put on the query itself, so an `ORDER BY` keeps its order.
- The Data tree reads `information_schema`: tables and views of every user schema, primary keys, foreign keys, serial and identity columns. Objects of extensions (`aws_commons`, `aws_s3`, `pg_cron` and the like) are left out. The database picker leaves out the databases the services keep for themselves (`rdsadmin`, `cloudsqladmin`, `azure_maintenance`, `azure_sys`) and templates.

## Tested

There are no cloud accounts behind these tests and no free public managed server that needs no sign-up. The live tests ran against a stand-in: the `postgres:17-alpine` image (PostgreSQL 17.12) with TLS on, a server certificate from a test CA made for the name `localhost`, and `pg_hba.conf` that refuses plain TCP (as RDS with `rds.force_ssl`):

- 17 of 17 live tests: Test Connection with `verify-full` and the CA file; typed rows (`bigint` 9007199254740993 exact, `numeric(10,2)`, `date`); a notebook cell with `ORDER BY`; a clear error; the Data tree; the schema and database pickers; the server check (TLSv1.3 cipher and bits, no cloud service, not read-only, a superuser not counted as an `rds_iam` member, a user granted `rds_iam` seen as one); `verify-full` refusing `127.0.0.1` (not on the certificate) with the hint and `verify-ca` taking it; the Amazon bundle and the public roots refused with the CA's name; `require` connecting; plain TCP refused with the TLS hint; token sign-in through stand-in `gcloud` and `az` programs (a fresh run of the CLI for every new connection, the token button, a missing CLI); `dbt debug` with the password profile and with the token profile (`db-token-<name>`); **Stop** of `pg_sleep(20)` in about 1.5 seconds.
- dbt 1.12.8 with `dbt-postgres` 1.11.0 (libpq 17): `dbt debug`, `dbt run` (a view and a table) and `dbt test` (5 tests) with `sslmode: verify-full` and `sslrootcert` from the profile the extension writes. `sslrootcert: system` is accepted by that libpq (and `verify-ca` with it refused, as the form does).
- The AWS IAM token signer against AWS's documented Signature Version 4 examples (the signing key and a presigned GET), and byte for byte against three tokens made by botocore 1.45.1 (`generate_db_auth_token`): plain keys, a session token, and a user name with `+@ ()*`.
- 35 unit tests with a stand-in driver and stand-in CLIs.

**Not tested** (no accounts): a real Amazon RDS or Aurora server (the bundled CA against its certificates, an IAM token accepted by RDS, the platform detection, Aurora reader endpoints), Google Cloud SQL (its `server-ca.pem`, a Google IAM token, the Auth Proxy), Azure Flexible Server (the public roots against its certificate, an Entra token), the AWS CLI's `export-credentials` for SSO profiles (only with a stand-in), Windows (the `.cmd` CLIs through the shell), the v2 dbt engine, and the Rosetta CLI itself (only the JDBC URL's form was checked).

## Bundled CA certificates

`certs/aws-rds-global-bundle.pem` is Amazon's public RDS certificate bundle for all commercial regions, as AWS publishes it for clients to download (`https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem`, fetched 2026-12-17, 114 certificates, 175 KB, SHA-256 `90a6f1a7978a1b1b096dca6c57511ca48d3b8cf052f8e704baf358f34ea2f21b`; the roots are valid until 2061 to 2126). Replace the file with a newer download to update it. GovCloud and China regions publish their own bundles: pick them as a CA file.

## Logo

`assets/logo.svg` is a plain mark made for this extension (a cloud outline and "PG" on a rounded square), not a logo of any cloud service or of PostgreSQL.

## Development

```
npm test                         # from this folder: node --test tests/*.test.js
npm run build:vendor             # rebuild vendor/pg.js from .build/package.json (needs npm)
npm run pack -- cloudpostgres    # from the repository root: builds dist/rosetta-studio.cloudpostgres-<version>.zip
```

`vendor/pg.js` is `pg` and its dependencies in one file, built with esbuild from the versions pinned in `.build/package-lock.json`. Their licenses are listed in `vendor/LICENSES.md`.
