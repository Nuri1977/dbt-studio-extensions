# Cloud MySQL for Rosetta Studio

Adds **Cloud MySQL** as a database connection: managed MySQL in a cloud, with what the cloud services need on top of plain MySQL.

- **Amazon RDS for MySQL** and **Aurora MySQL** (cluster, reader, custom and instance endpoints)
- **Google Cloud SQL for MySQL** (public or private IP, or the Cloud SQL Auth Proxy on this computer)
- **Azure Database for MySQL Flexible Server**
- **Other**: any MySQL server reached over TLS

The MySQL protocol itself is nothing new. This extension adds the cloud parts: a provider choice that sets the SSL mode (`VERIFY_IDENTITY` or `VERIFY_CA`) and the CA to check the server against (Amazon's RDS CA bundle is included), sign-in with **AWS IAM**, **Google IAM** or **Microsoft Entra** tokens instead of a password (sent with the `mysql_clear_password` plugin, only over TLS), a **server check** that shows the TLS session, which cloud service the server looks like, whether it takes only TLS, whether it is a read-only replica and which plugin the user signs in with, host-name notes (Aurora reader/writer endpoints, the retired Azure `user@server` form, an IP address with `VERIFY_IDENTITY`) and errors that say what to change.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **Cloud MySQL** | `cloudmysql` | [`mysql2`](https://www.npmjs.com/package/mysql2) 3.27, pure JavaScript, bundled | [`dbt-mysql`](https://pypi.org/project/dbt-mysql/) (`mysql`) | `jdbc:mysql://host:3306/<database>?sslMode=...` (MySQL Connector/J) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows the tables and views of every user database in the Data tree, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.cloudmysql-<version>.zip` from this repository's `dist/` folder, and switch it on. The driver and the Amazon RDS CA bundle are inside the extension.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core, then the adapter `dbt-mysql` (1.7.0 needs dbt-core 1.7 and Python 3.8 to 3.11).
3. For token sign-in: the AWS CLI is needed only for SSO profiles; Google IAM needs the Google Cloud CLI (`gcloud auth login`), Microsoft Entra the Azure CLI (`az login`).
4. **Connections → Add**, pick Cloud MySQL, choose the provider, fill in the form and press **Test Connection**, then **Check server**.

## Providers and TLS

Picking a provider sets the SSL mode, the CA and the sign-in choices; every value can be changed afterwards.

| Provider | Host | SSL mode | CA certificates | Sign-in |
|---|---|---|---|---|
| Amazon RDS / Aurora MySQL | `<instance>.<id>.<region>.rds.amazonaws.com`; Aurora `<cluster>.cluster-<id>...` (writer), `.cluster-ro-...` (reader) | `VERIFY_IDENTITY` | **Amazon RDS CA bundle** (included, `certs/aws-rds-global-bundle.pem`) | Password, AWS IAM token |
| Google Cloud SQL for MySQL | The instance's IP; `127.0.0.1` with the Cloud SQL Auth Proxy | `VERIFY_CA` | **A CA file**: the instance's `server-ca.pem` | Password, Google IAM token |
| Azure Flexible Server | `<server>.mysql.database.azure.com` | `VERIFY_IDENTITY` | **Public root certificates** (Azure's chain to DigiCert and Microsoft roots that Node already trusts) | Password, Microsoft Entra token |
| Other | The name on the server's certificate | `VERIFY_IDENTITY` | Public roots, or a CA file | All four |

- **SSL modes** with the mysql client's names: `DISABLED`, `REQUIRED` (encrypted, certificate not checked), `VERIFY_CA` (the chain is checked, not the host name), `VERIFY_IDENTITY` (chain and host name). `PREFERRED` is not offered: a cloud connection should not fall back to plain TCP without saying so. TLS 1.2 or newer.
- **`VERIFY_IDENTITY` needs a name.** The driver (mysql2) checks the certificate's names only for a host name, not for an IP address, so an IP with `VERIFY_IDENTITY` is refused with a note: connect by the endpoint name, or use `VERIFY_CA`.
- **Cloud SQL** with its own per-instance CA: the server certificate names the instance (`project:instance`), not the IP address, so use `VERIFY_CA` with the instance's `server-ca.pem`. With the **Cloud SQL Auth Proxy** on this computer, connect to `127.0.0.1` with SSL mode `DISABLED`: the proxy encrypts and checks the server itself.
- `VERIFY_CA` against the public roots is refused (it would accept any server with a public certificate).
- Errors name what to change: a certificate not signed by the chosen CA (with the CA's name), a host name not on the certificate, a server that takes only TLS (`require_secure_transport`, on by default on Azure and on RDS with that parameter), a user with `caching_sha2_password` that needs TLS, a firewall or security group that does not let this computer in.

### Host notes

The form reads the host name and says:

- an Aurora **reader** endpoint (`.cluster-ro-`) is read-only and spreads connections over the Aurora Replicas: dbt needs the cluster (writer) endpoint; a custom endpoint may lead to readers only;
- a host name of another cloud than the one picked;
- on Azure, a user typed as `user@server` with a password: Flexible Server takes the plain user name; that form was only for **Single Server**, which Azure retired;
- an IP address with `VERIFY_IDENTITY` (see above); on AWS, an IP address instead of the endpoint name (an IAM token is signed for the name);
- on Cloud SQL, `127.0.0.1`: the Auth Proxy, so SSL mode `DISABLED` is right.

## Sign-in

| Sign-in | User | Where the token comes from | Lifetime |
|---|---|---|---|
| Password | The database user | Studio's keystore | |
| AWS IAM token | A user created `IDENTIFIED WITH AWSAuthenticationPlugin AS 'RDS'`; the IAM policy must allow `rds-db:connect` for it | Signed by the extension (AWS Signature Version 4, presigned `Action=connect&DBUser=<user>` for `rds-db`, no AWS SDK) | 15 minutes |
| Google IAM token | The IAM user or service account added to the instance, its name cut at the `@`; flag `cloudsql_iam_authentication` on | `gcloud sql generate-login-token` | about 1 hour |
| Microsoft Entra token | The Entra user or group added to the server (an Entra admin is set) | `az account get-access-token --resource-type oss-rdbms` | about 1 hour |

- The services ask for a token in **clear text** (the `mysql_clear_password` plugin). The extension allows that plugin only for a token sign-in, and a token sign-in only over TLS (or, for Google IAM, through the Auth Proxy on this computer). A password sign-in for a token user gets a clear error that says to pick the token sign-in, rather than sending the password in clear text.
- A token is fetched for **every new connection**, because tokens expire: Test Connection, the database picker, the server check, the query connection and the second connection that **Stop** opens each get a fresh one. Open connections stay open after their token expires, as on the services.
- **AWS credentials**, in this order: the access key in the form (its secret access key and session token are kept in Studio's keystore only, never in the saved connection, and are not copied into notebook exports); the `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` / `AWS_SESSION_TOKEN` environment variables (when no profile is named); the named profile (or `AWS_PROFILE`, or `default`) of `~/.aws/credentials` (`AWS_SHARED_CREDENTIALS_FILE`); and, for a profile without keys (IAM Identity Center / SSO, a role, `credential_process`), `aws configure export-credentials --profile <p> --format process`. The **region** is the form's, else the one in the RDS host name, else `AWS_REGION` / `AWS_DEFAULT_REGION`.
- `gcloud` and `az` are run only when that sign-in is chosen, with fixed arguments and no shell (on Windows through the shell, as `.cmd` files need). Their path can be set in the form when they are not on `PATH`. A missing CLI, or one that is not signed in, comes back as a clear error.
- When a token is refused, the error says what the service needs (`AWSAuthenticationPlugin` and the policy, `cloudsql_iam_authentication`, an Entra admin and `CREATE AADUSER`).

## Server check

**Check server** connects and shows:

- the server version and version comment, and which cloud service it looks like, from variables anyone can read (`aurora_version` for Aurora, a `basedir` under `/rdsdbbin/` for RDS, a version ending in `-google` or `cloudsql_iam_authentication` for Cloud SQL, `aad_auth_only` for Azure);
- the TLS session of this connection (`Ssl_version`, `Ssl_cipher`) and the SSL mode;
- whether the server takes only TLS (`require_secure_transport`);
- whether the server is **read-only** (`read_only` or `innodb_read_only`): an Aurora reader or a read replica, where dbt cannot build;
- the plugin the user signs in with (`SHOW CREATE USER CURRENT_USER()`), and whether that is a token plugin (`AWSAuthenticationPlugin`, `aad_auth`, ...).

## dbt

- `profiles.yml` is written from the connection:

  ```yaml
  type: mysql
  server: <endpoint>
  port: 3306
  username: '{{ env_var("db-user-<name>") }}'
  password: '{{ env_var("db-password-<name>", "") }}'   # a token sign-in: db-token-<name>
  schema: <database>        # MySQL has no schemas inside a database
  threads: 4
  ```

- **TLS and dbt.** `dbt-mysql` 1.7.0 has no TLS settings in its profile. `mysql-connector-python`, which it uses, turns TLS on whenever the server offers it (every cloud server does, and a server with `require_secure_transport` insists), but it **does not check the server's certificate or name**: dbt runs are encrypted, not verified. Studio's own connection (queries, Data tree, server check) does verify.
- **Tokens and dbt.** `dbt-mysql` has no IAM or Entra sign-in of its own, and Studio cannot run code of an extension right before a dbt command. So with a token sign-in the profile reads the password from `db-token-<name>`, which Studio sets from its keystore before every dbt command, and the form's **Get a token for dbt** button fetches a fresh token and stores it there. `mysql-connector-python` answers the server's `mysql_clear_password` request with it over TLS. An RDS token lasts 15 minutes and a Google or Entra token about an hour: press the button again before a dbt run after that. dbt opens a new connection for each thread, so a run that takes longer than the token's life can fail when it opens one.
- `dbt-mysql` runs on the v1 (Python) engine only.
- A dbt project that is cloned or imported with a `mysql` profile becomes a Cloud MySQL connection with the provider read from the host name; the password is asked for.

## Rosetta layers

The Rosetta CLI gets `jdbc:mysql://<host>:<port>/<database>?sslMode=<mode>`; the user and password are `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. MySQL Connector/J reads its CA from a Java trust store, not from a PEM file, so:

- with the **public roots** (Azure) the URL keeps the SSL mode, and Java's own trust store checks the server;
- with a **CA file** or the **Amazon bundle** the URL says `sslMode=REQUIRED` (encrypted, not checked). To have Connector/J check the server, import the CA into a trust store (`keytool -importcert -alias rds -file <ca.pem> -keystore rds-truststore.p12 -storetype PKCS12`) and use `sslMode=VERIFY_IDENTITY&trustCertificateKeyStoreUrl=file:<path>` in your own Rosetta configuration.

Token sign-in is not passed to the Rosetta CLI: use a password user for it.

## How queries run

- One connection per connection setting, reused between statements and closed after five idle minutes or when the extension is switched off. **Test Connection** always opens a fresh connection (with a fresh token).
- Dates, times, timestamps, `DECIMAL` and 64-bit integers come back as the text the server sends, so nothing is shifted into this computer's time zone or rounded. Binary values are `0x...` hex, JSON as JSON text. Repeated column names get `_2`, `_3`. Several statements in one run show the last result.
- **Stop** sends `KILL QUERY <thread>` from a second connection (which signs in with its own token). Any user may stop its own statements, on the cloud services too.
- Notebooks: the row cap is put on the query itself, so an `ORDER BY` keeps its order.
- The Data tree reads `information_schema`: tables and views of every user database, primary keys, foreign keys and `AUTO_INCREMENT` columns. `mysql`, `sys`, `information_schema` and `performance_schema` are left out, also in the database picker.
- The connection identifies itself as `program_name=Rosetta Studio` (visible in `performance_schema.session_connect_attrs`).

## Tested

There are no cloud accounts behind these tests and no free public managed MySQL server that needs no sign-up. The live tests ran against a stand-in: **Percona Server for MySQL 8.0.46** (`percona/percona-server:8.0`) with TLS on, a server certificate from a test CA made for the name `localhost`, `require_secure_transport=ON` (as the clouds), and a user that signs in through PAM with `auth_pam_compat`, which makes the server ask for `mysql_clear_password` the way RDS IAM and Entra users do (see `scripts/live/cloudmysql/`):

- **19 of 19 live tests**: Test Connection with `VERIFY_IDENTITY` and the CA file; typed rows (`BIGINT` 9007199254740993 exact, `DECIMAL(10,2)`, `DATE`); a notebook cell with `ORDER BY`; a clear error; the Data tree; the database picker; the server check (TLSv1.3 and cipher, TLS-only, not read-only, `caching_sha2_password`; read-only seen with `super_read_only`); `VERIFY_IDENTITY` refusing `127.0.0.1` and a host name not on the certificate, `VERIFY_CA` taking both; the Amazon bundle and the public roots refused with the CA's name; `REQUIRED` connecting; plain TCP refused with the TLS hint (for a `caching_sha2_password` and a `mysql_native_password` user); token sign-in through stand-in `gcloud` and `az` programs (a fresh run of the CLI for every new connection, the clear-text token over TLS, the token button, the check seeing the token plugin, a refused token with its hint, a missing CLI); a password sign-in for a token user refused with the hint; an **AWS IAM token signed by the extension** sent and taken (the stand-in's PAM check accepts it by its shape for this user, not by its signature); `dbt debug` with the password profile and with the token profile (`db-token-<name>`); **Stop** of `SLEEP(20)` in about 1.5 seconds, also for a token user (its second connection got its own token).
- dbt-core 1.7.20 with `dbt-mysql` 1.7.0 (`mysql-connector-python` 26.10): `dbt debug`, `dbt run` (a view and a table) and `dbt test` (3 tests) with the profile the extension writes, over TLS (the server refuses anything else); `dbt run` also with the token profile.
- The AWS IAM token signer against AWS's documented Signature Version 4 examples (the signing key and a presigned GET), and byte for byte against tokens made by botocore 1.45.1 (`generate_db_auth_token`; the same signer as the Cloud PostgreSQL extension).
- 36 unit tests with a stand-in driver and stand-in CLIs.

**Not tested** (no accounts): a real Amazon RDS for MySQL or Aurora MySQL server (the bundled CA against its certificates, an IAM token accepted by `AWSAuthenticationPlugin`, the platform detection, Aurora reader endpoints, `innodb_read_only` on a reader), Google Cloud SQL for MySQL (its `server-ca.pem`, a login token from `gcloud sql generate-login-token`, the Auth Proxy, the `-google` version), Azure Flexible Server (the public roots against its certificate, an Entra token with `aad_auth`, the `aad_auth_only` variable), MySQL 8.4 and 5.7, the AWS CLI's `export-credentials` for SSO profiles (only with a stand-in), Windows (the `.cmd` CLIs through the shell), and the Rosetta CLI itself (only the JDBC URL's form was checked).

## Bundled CA certificates

`certs/aws-rds-global-bundle.pem` is Amazon's public RDS certificate bundle for all commercial regions, as AWS publishes it for clients to download (`https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem`; the same file as in the Cloud PostgreSQL extension, fetched 2026-12-17, 114 certificates, SHA-256 `90a6f1a7978a1b1b096dca6c57511ca48d3b8cf052f8e704baf358f34ea2f21b`). The bundle covers RDS for MySQL and Aurora MySQL as well as the PostgreSQL engines. Replace the file with a newer download to update it. GovCloud and China regions publish their own bundles: pick them as a CA file.

## Logo

`assets/logo.svg` is a plain mark made for this extension (a cloud outline and "MY" on a rounded square), not a logo of any cloud service or of MySQL.

## Development

```
npm test                         # from this folder: node --test tests/*.test.js
npm run build:vendor             # rebuild vendor/mysql2.js from .build/package.json (needs npm)
npm run pack -- cloudmysql       # from the repository root: builds dist/rosetta-studio.cloudmysql-<version>.zip
```

`vendor/mysql2.js` is `mysql2` and its dependencies in one file, built with esbuild from the versions pinned in `.build/package-lock.json` (the same build as the MariaDB and TiDB extensions). Their licenses are listed in `vendor/LICENSES.md`.
