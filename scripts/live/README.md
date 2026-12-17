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
| Citus | `citus` | ~10 s | one node (coordinator and worker), PostgreSQL port 5441 here, user `postgres`; the live test makes a distributed and a reference table |
| AlloyDB Omni | `alloydb` | ~20 s | image is about 4 GB; PostgreSQL port 5442 here, user `postgres`; pulling it means accepting Google's AlloyDB Omni terms |
| Firebird | `firebird` | ~10 s | Firebird 5, user `SYSDBA` / `studiolive`, database `/var/lib/firebird/data/studio.fdb`; Stop is checked with op_cancel. `dbt debug` needs dbt-firebird and a Firebird 4.0 or 5.0 client library (libfbclient) on the host; dbt run fails with the 3.0 client (Data type unknown on INT128) |
| Redis | `redis` | ~5 s | password `studiolive` (user `default`); the tests add and drop the ACL user `studio_live_reader` and keys named `live_*` in databases 0 and 3. Stop is checked with a blocked `BLPOP` (`CLIENT KILL`) and a busy Lua script (`SCRIPT KILL`, about 5 s). No dbt adapter, so no `dbt debug` |
| Neo4j | `neo4j` | ~15 s | Bolt on 7687, user `neo4j` / `studiolive`, database `neo4j`; Stop is checked with `TERMINATE TRANSACTIONS`. `NEO4J_DIRECT=1` (bolt://) with no password runs the same checks against Memgraph (`memgraph` profile, port 7688). `NEO4J_PUBLIC=1` adds a read-only run against Neo4j's public demo server (`demo.neo4jlabs.com`, user `movies`). No dbt adapter, so no `dbt debug` |
| InfluxDB | `influxdb` | ~5 s | InfluxDB 3 Core 3.12 (`influxdb:3-core`), object store in memory; make an admin token with `influxdb3 create token --admin` in the container and export it as INFLUXDB_TOKEN. The tests write `cpu` and `mem` to database `studio_live` with the line protocol (fixed times, so rerunning changes nothing) and check the v1 API on the same server's /query. No dbt adapter, so no `dbt debug` |
| InterSystems IRIS | `iris` | ~30 s | Community Edition, superserver (xDBC) on 21972 and Management Portal on 25273 here, user `_SYSTEM` / `studiolive`, namespace `USER`. The container un-expires the passwords and sets `_SYSTEM`'s password itself after start (a new IRIS answers "Password change required" until then). The tests make schema `studio_live`; Stop is checked with `%SYSTEM.CancelQuery`. `dbt debug` needs dbt-iris (it brings `intersystems-irispython`) |
| Timeplus Proton | `proton` | ~15 s | HTTP port 28123 (historical queries), native port 27587 for dbt. The service adds the user `studio` (the image's `default` user may use only the `default` database), turns off Proton's 2 GB log-segment preallocation and raises its "disk more than 90% full" insert stop to 98% |
| Apache Flink | `flink` | ~20 s | JobManager, TaskManager and the SQL Gateway (REST on 28083, web UI on 28081); `flink-init` seeds the shared `flink-warehouse` volume with the demo CSV. The default catalog is in memory and per session: the test makes its database with the connection's session init SQL |
| openGauss | `opengauss` | ~30 s | Lite 7.0.0-RC3, built from `opengauss/Dockerfile` (the stock image needs OpenBLAS and a fixed first start); `privileged` and `init`; port 25434 here. Users: `studio` (sha256), `studio_sm3` (sm3), `studio_md5hba` (sha256 behind an md5 line), `studio_dbt` (md5 too, for dbt) and the image's `gaussdb` (md5), all with `GS_PASSWORD`. Set `OPENGAUSS_DBT` to a dbt with `dbt-postgres` |
| ParadeDB | `paradedb` | ~10 s | pg_search 0.28.1 on PostgreSQL 19 (image about 1.7 GB); PostgreSQL port 25432 here, user `postgres` / `postgres`. The live test makes a BM25 index (`USING paradedb`, with a stemmer tokenizer) and checks `@@@`, `|||`, `&&&`, `pdb.score`, `pdb.snippet` and a pgvector search. A BM25 index cannot take `char(n)` columns |
| CedarDB | `cedardb` | ~10 s | Community edition (free under CedarDB's terms), PostgreSQL port 25433 here, user `postgres` / `CedarDemo#2026` (the image refuses weak passwords). `MEMORYSIZE` caps its memory (it ignores Docker's limit); the compose entry starts it on `0.0.0.0` because the image listens on IPv6 `::`. CedarDB has no `pg_sleep`, so Stop is checked with a long cross-join count. dbt-postgres needs the macro the extension writes (`macros/cedardb_rename_relation.sql`) to rebuild a table model; `dbt debug` needs nothing |

`local.env` holds the throwaway settings for these containers. Never reuse them for a real server.

Teradata and Microsoft Fabric have no local image. Their tests run only against an account you
point them at, and skip otherwise.

### Timeplus Proton

- The image has no setting for a first user. The compose service starts the server, then creates `studio` (password `PROTON_PASSWORD`, all grants) with `proton-client` as the built-in admin `proton`, which may sign in only from inside the container.
- Proton preallocates a 2 GB log segment for every stream, its own system streams included (about 17 GB on a fresh server). The service sets the segment size to 64 MB without preallocation, so a test server stays small.
- Proton stops inserts when its disk is more than 90% full (`max_local_disk_usage_ratio`); the service raises it to 98%.
- `dbt debug` needs `dbt-timeplus` (`PROTON_DBT=/path/to/venv/bin/dbt`). The profile uses the native port 7587, where queries read stored data and return (8463 runs streaming queries that never end).

### Apache Flink

`--profile flink` starts a small Flink 1.20 session cluster (one JobManager, one TaskManager with 4 slots) and the
Flink SQL Gateway, which is what the extension and `dbt-flink-adapter` talk to. Filesystem tables live in the
`flink-warehouse` volume, mounted at `/opt/flink/warehouse` in every Flink container, so the TaskManager writes
where the JobManager reads. Tests run in batch mode, plus one streaming query on the `datagen` connector.

`dbt debug` needs `dbt-flink-adapter` 1.3.11, which pins dbt-core 1.3 and so Python 3.10 or older
(`uv venv -p 3.10 && uv pip install dbt-flink-adapter`). The adapter writes its session to `~/.dbt/flink-session.yml`,
so `~/.dbt` must exist. dbt 1.3 takes `--no-use-colors` only before the subcommand, where the harness puts it after:
set `FLINK_DBT` to a small wrapper that moves the flag (an example is in `extensions/flink/README.md`).

### openGauss

The stock `opengauss/opengauss:latest` image (openGauss Lite 7.0.0-RC3) does not start: `gaussdb` links `libopenblas.so.0`, which the image lacks, and on the first start `gs_ctl stop` gives up while the multi-threaded server is still exiting, so the entrypoint ends the container. `scripts/live/opengauss/Dockerfile` adds OpenBLAS 0.3.17 (from the numpy 1.21.6 wheel on PyPI, pinned by sha256) and makes that stop wait; run it with `init: true` and `privileged: true`. `opengauss/initdb/10-studio-logins.sh` makes one user per login kind, so the live test covers openGauss's SHA256, SM3 and MD5_SHA256 requests, and `studio_dbt`, whose password is stored as md5 too, for `dbt debug` (psycopg2 cannot do SHA256). The initial user `omm` cannot log in over the network.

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
| Citus | `CITUS` | HOST, PORT, DATABASE, USER, PASSWORD, SSLMODE, SCHEMA |
| AlloyDB Omni | `ALLOYDB` | HOST, PORT, DATABASE, USER, PASSWORD, SSLMODE, SCHEMA |
| Firebird | `FIREBIRD` | HOST, PORT, DATABASE (path on the server or alias), USER, PASSWORD (required), ROLE, CHARSET, DBT |
| Redis | `REDIS` | HOST, PORT, USER (an ACL user; empty for `default`), PASSWORD, DATABASE (index, 0 by default), URI (a connection string instead of host and port), TLS, TRUST_CERT |
| InfluxDB | `INFLUXDB` | HOST, PORT (8181), TOKEN, DATABASE (studio_live), SSL, TRUST_CERT, URL (instead of HOST/PORT/SSL), SERVER_PID (optional: the server's process id on this computer; the Stop test then also checks that the server stops working) |
| Neo4j | `NEO4J` | HOST, PORT, URI (instead of HOST and PORT), USER, PASSWORD, DATABASE, ENCRYPTED, TRUST_CERT, DIRECT (bolt://, for Memgraph), PUBLIC (1: also the read-only run against demo.neo4jlabs.com) |
| InterSystems IRIS | `IRIS` | HOST, PORT (1972), NAMESPACE (USER), USER (_SYSTEM), PASSWORD, SSL, TRUST_CERT, SCHEMA (studio_live), DBT |
| Timeplus Proton | `PROTON` | HOST, PORT (HTTP, 8123), NATIVE_PORT (dbt, 7587), USER, PASSWORD, DATABASE (studio_live), DBT |
| Apache Flink | `FLINK` | HOST, PORT (SQL Gateway, 8083), SSL, USER, PASSWORD, DATABASE (studio_live), WAREHOUSE (a folder every Flink container sees), DBT |
| openGauss | `OPENGAUSS` | HOST, PORT, DATABASE, USER, PASSWORD, SSLMODE, SCHEMA, LOGINS (`user:password;...`, more users to log in with), DBT_USER, DBT_PASSWORD (dbt's user: psycopg2 needs an md5 password) |
| ParadeDB | `PARADEDB` | HOST, PORT, DATABASE, USER, PASSWORD, SSLMODE, SCHEMA, DBT |
| CedarDB | `CEDARDB` | HOST, PORT, DATABASE, USER, PASSWORD, SSLMODE, SCHEMA, DBT |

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

Neo4j has a public read-only demo server (`demo.neo4jlabs.com`, user, password and database
`movies`). Set `NEO4J_PUBLIC=1` to add a read-only run against it next to the local one.

InfluxDB 3 makes its admin token after the server starts, so it is not in `local.env`: run
`influxdb3 create token --admin` in the container and export it as `INFLUXDB_TOKEN`.
