# Live database tests

Every extension has two kinds of tests:

- **Unit tests** (`tests/*.test.js`), run by `npm test` and in CI. They need no database.
- **Live tests** (`tests/live.js`), run by `npm run test:live`. They talk to a real server.

A live test does what a person does in DBT Studio with that connection:

1. creates a small check table (`live_orders`, two rows, one of them a 64-bit id that must come back exact),
2. presses **Test Connection**,
3. runs a query and checks the typed rows,
4. runs a notebook cell (Studio wraps it in its row-cap query),
5. runs a bad query and checks the error is clear,
6. finds the check table in the Data tree (schema extraction),
7. calls the connection form's pickers (catalogs, schemas, projects...),
8. runs `dbt debug` with the profile the extension writes, when a dbt adapter exists for that database and is installed,
9. drops what it created.

When a database is not configured or not reachable, its tests are **skipped**, never failed.
Settings come only from environment variables. No password is stored in a test.

## Running

```sh
npm run test:live                    # every extension, settings from your shell
npm run test:live -- trino hive      # only these
npm run test:live:local              # settings for the local servers below
node --test extensions/trino/tests/live.js   # one extension, full output
```

For `dbt debug`, put dbt and the adapter on `PATH`, or point `LIVE_DBT` (or `<PREFIX>_DBT`,
such as `DB2_DBT`) at the `dbt` program of a virtualenv that has the adapter.
Without it that one test is skipped.

## Local servers (Docker)

`compose.yml` has one profile per database. Start one, run its tests, stop it:

```sh
set -a; . scripts/live/local.env; set +a   # the containers read their passwords from here too
docker compose -f scripts/live/compose.yml --profile trino up -d
npm run test:live:local -- trino
docker compose -f scripts/live/compose.yml --profile trino down -v
```

| Extension | Profile | First start | Notes |
|---|---|---|---|
| Trino | `trino` | ~20 s | memory catalog |
| StarRocks | `starrocks` | ~1 min | all-in-one image |
| Apache Doris | `doris` | ~1 min | FE + BE, MySQL port 9031 here |
| Materialize | `materialize` | ~20 s | emulator image |
| Dremio | `dremio` | ~1 min | then run `node scripts/live/setup.mjs dremio` once (makes the first user and the `studio_live` space) |
| Exasol | `exasol` | ~3 min | needs `privileged` |
| Apache Spark | `spark` | ~40 s | Thrift server on 10001 |
| Apache Hive | `hive` | ~1 min | HiveServer2 |
| Apache Impala | `impala` | ~1 min | quickstart cluster (HMS, catalogd, statestored, impalad) |
| Apache Druid | `druid` | ~2 min | small cluster; ingestion takes up to 2 min |
| Apache Pinot | `pinot` | ~2 min | batch quickstart, reads its `baseballStats` table |
| Apache Cassandra | `cassandra` | ~1 min | |
| Apache Kylin | `kylin` | ~5 min | standalone image, needs ~10 GB of memory |
| CrateDB | `cratedb` | ~20 s | PostgreSQL port on 5435 here |
| Greenplum | `greenplum` | ~1 min | single node, user `gpadmin`, port 5434 here |
| RisingWave | `risingwave` | ~20 s | single node |
| Amazon Athena | `trino` | ~20 s | no AWS: run `node scripts/live/athena-trino-shim.cjs` too (the Athena API on 127.0.0.1:4599, SQL on Trino). It does not check AWS keys, IAM, S3, Glue or Athena's own SQL; `dbt run` needs real AWS |
| Firebolt | `firebolt` | ~30 s | Firebolt Core, from ghcr.io |
| SingleStore | `singlestore` | ~1 min | Dev Image from ghcr.io; pulling it means agreeing to the SingleStore Free Tier License Agreement. Set `SINGLESTORE_PASSWORD` |
| SQL Server | `sqlserver` | ~30 s | Developer edition: you accept its license by setting `SQLSERVER_ACCEPT_EULA=Y` yourself |
| IBM Db2 | `db2` | ~5 min | Community edition: you accept its license by setting `DB2_ACCEPT_LICENSE=accept` yourself; needs Python with `ibm_db` (`DB2_PYTHON`) |
| ClickHouse | `clickhouse` | ~10 s | HTTP port 8123 |
| MariaDB | `mariadb` | ~10 s | |
| CockroachDB | `cockroachdb` | ~10 s | single node, insecure |
| YugabyteDB | `yugabytedb` | ~1 min | YSQL on 5433 |
| TimescaleDB | `timescaledb` | ~10 s | PostgreSQL 17 image |
| Vertica | `vertica` | ~2 min | Community Edition; needs an open-file limit of 32768 or more (if Docker refuses the `ulimits` setting, raise the limit on the host first) |
| TiDB | `tidb` | ~15 s | single TiDB server, MySQL port 4000, user `root` |
| OceanBase | `oceanbase` | ~3 min | Community Edition in mini mode, tenant `test`, user `root@test`; needs about 6 GB of memory |
| Databend | `databend` | ~10 s | HTTP query API on 8000, user `databend` |
| QuestDB | `questdb` | ~10 s | PostgreSQL port 8812, web console on 9000; login `admin` / `quest`. The dbt adapter is a QuestDB Enterprise wheel, so `dbt debug` skips |
| YDB | `ydb` | ~30 s | database `/local`, no sign-in. On a host without IPv6, copy the container's `/ydb_data/cluster/kikimr_configs/config.yaml` (or the generated config), change `host: '[::]'` to `host: '0.0.0.0'` and `::1` to `127.0.0.1`, set `enable_kafka_proxy: false`, mount it and start with `--config-path` |
| SAP HANA | `saphana` | ~10 min | SAP HANA, express edition: you accept its license by adding `--agree-to-sap-license` yourself; needs about 16 GB of memory and a `hana-password.json` next to compose.yml |
| MongoDB | `mongodb` | ~10 s | root user `studio` / `studiolive`; Stop is checked with `killOp`. No dbt adapter, so no `dbt debug` |
| Elasticsearch | `elasticsearch` | ~40 s | REST API on 9200 over HTTP, security on, user `elastic`; free Basic licence (SQL works on it; do not start a trial). The tests create and drop `studio_live_orders`, `studio_live_burn` and the alias `studio_live_current`. No dbt adapter, so no `dbt debug` |

`local.env` holds the throwaway settings for these containers. Never reuse them for a real server.

Teradata and Microsoft Fabric have no local image. Their tests run only against an account you
point them at, and skip otherwise.

## Settings per database

Each database reads `<PREFIX>_<NAME>`. `<PREFIX>_HOST` turns its tests on.

| Extension | Prefix | Variables |
|---|---|---|
| Trino | `TRINO` | HOST, PORT, USER, PASSWORD, HTTPS, VERIFY_TLS, SERVER |
| SQL Server | `SQLSERVER` | HOST, PORT, USER, PASSWORD (required), ENCRYPT, TRUST_CERT |
| IBM Db2 | `DB2` | HOST, PORT, DATABASE, USER, PASSWORD (required), PYTHON (required), DBT |
| Teradata | `TERADATA` | HOST, PORT, DATABASE, USER, PASSWORD, PYTHON (all required but PORT/DATABASE), LOGMECH, TMODE, SSLMODE |
| Microsoft Fabric | `FABRIC` | HOST, DATABASE, TENANT_ID, USER, PASSWORD (required: a service principal's client id and secret), PORT, SCHEMA, AUTH |
| Apache Spark | `SPARK` | HOST, PORT, USER, PASSWORD |
| StarRocks | `STARROCKS` | HOST, PORT, USER, PASSWORD, SSL |
| Dremio | `DREMIO` | HOST, PORT, USER, PASSWORD (both required), HTTPS |
| Materialize | `MATERIALIZE` | HOST, PORT, USER, PASSWORD, DATABASE, CLUSTER, SSLMODE |
| Apache Doris | `DORIS` | HOST, PORT, USER, PASSWORD, SSL |
| Exasol | `EXASOL` | HOST, PORT, USER, PASSWORD (required), ENCRYPTION, VERIFY_CERTIFICATE, FINGERPRINT |
| Apache Hive | `HIVE` | HOST, PORT, USER, PASSWORD (LDAP when set) |
| Apache Impala | `IMPALA` | HOST, PORT, USER, PASSWORD (LDAP when set) |
| Apache Druid | `DRUID` | HOST, PORT, USER, PASSWORD, HTTPS |
| Apache Pinot | `PINOT` | HOST, PORT (broker), CONTROLLER_HOST, CONTROLLER_PORT, USER, PASSWORD, HTTPS |
| Apache Cassandra | `CASSANDRA` | HOST, PORT, USER, PASSWORD, DATA_CENTER |
| Apache Kylin | `KYLIN` | HOST, PORT, USER, PASSWORD (required), HTTPS, TABLE (a table to find in the Data tree, default SSB.CUSTOMER) |
| ClickHouse | `CLICKHOUSE` | HOST, PORT, USER, PASSWORD, SECURE, TRUST_CERT, DATABASE, READONLY |
| MariaDB | `MARIADB` | HOST, PORT, USER, PASSWORD, DATABASE, SSL, TRUST_CERT |
| CockroachDB | `COCKROACHDB` | HOST, PORT, DATABASE, USER, PASSWORD, SSLMODE |
| YugabyteDB | `YUGABYTEDB` | HOST, PORT, DATABASE, USER, PASSWORD, SSLMODE |
| TimescaleDB | `TIMESCALEDB` | HOST, PORT, DATABASE, USER, PASSWORD, SSLMODE |
| Vertica | `VERTICA` | HOST, PORT, DATABASE, USER, PASSWORD, SCHEMA, SSLMODE |
| TiDB | `TIDB` | HOST, PORT, DATABASE, USER, PASSWORD, SSL, TRUST_CERT, DBT |
| OceanBase | `OCEANBASE` | HOST, PORT, DATABASE, USER, PASSWORD, SSL, TRUST_CERT, DBT |
| Databend | `DATABEND` | HOST, PORT, DATABASE, USER, PASSWORD, SSL, TRUST_CERT, DBT |
| QuestDB | `QUESTDB` | HOST, PORT, DATABASE, USER, PASSWORD, SSLMODE, DBT_PORT, DBT |
| YDB | `YDB` | HOST, PORT, DATABASE, AUTH, USER, PASSWORD, TOKEN, SSL, CA_FILE, SCHEMA, SKIP_DISCOVERY, DBT |
| SAP HANA | `SAPHANA` | HOST, PORT, DATABASE, USER, PASSWORD, SSL, TRUST_CERT, DBT |
| MongoDB | `MONGODB` | HOST, PORT, USER, PASSWORD (sign-in when set), AUTH_SOURCE, DATABASE, URI (a connection string instead of host and port), TLS, TRUST_CERT, DIRECT |
| Elasticsearch | `ELASTICSEARCH` | HOST, PORT, USER, PASSWORD, API_KEY (used instead of USER/PASSWORD when set), SSL, TRUST_CERT |

The tests create and drop objects named `studio_live` / `live_orders`. Point them at a test
server or a scratch schema, not at production data. Pinot and Kylin only read.

## Public servers

The tests read the same variables for any server, so a free hosted or public database works
the same way. As of December 2026 we found no free public endpoint for the first 17 databases that
works without signing up, so the local images are the default.

ClickHouse is the exception: its public playground is read-only, so set `CLICKHOUSE_READONLY`
and the tests read computed rows instead of making a table:

```sh
CLICKHOUSE_HOST=play.clickhouse.com CLICKHOUSE_PORT=443 CLICKHOUSE_SECURE=true \
CLICKHOUSE_USER=explorer CLICKHOUSE_READONLY=true npm run test:live -- clickhouse
```
