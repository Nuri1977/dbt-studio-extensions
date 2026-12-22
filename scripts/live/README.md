# Live database tests

Every extension has two kinds of tests:

- **Unit tests** (`tests/*.test.js`), run by `npm test` and in CI. They need no database.
- **Live tests** (`tests/live.js`), run by `npm run test:live`. They talk to a real server.

A live test does what a person does in Rosetta Studio with that connection:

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
| Supabase | `supabase` | ~25 s | `supabase/postgres` 17.6.1.064 (image about 4.5 GB), PostgreSQL port 25435 here, user `postgres` (not a superuser, as on a hosted project) with `POSTGRES_PASSWORD`. The image runs Supabase's init scripts (roles, `auth`, `storage`, `realtime`, `graphql`, `vault`, `extensions`) but has no pooler (Supavisor): the live test also runs the session and transaction modes straight against the server, which checks what the extension sends (SET once, SET LOCAL per statement, the protocol CancelRequest), not the pooler. `SUPABASE_MODE` picks the mode of the main run. Set `SUPABASE_DBT` (or `LIVE_DBT`) to a dbt with `dbt-postgres` |
| Neon (stand-in) | `neon` | ~5 s | There is no free Neon server without signing up, so this is PostgreSQL 17.12 (`postgres:17-alpine`) with TLS on, SCRAM passwords and plain connections refused, as on Neon; port 25438 here, user `neondb_owner` / `npg_studio`, database `neondb`. Make its self-signed certificate first (below). What only Neon's proxy does (SNI routing, the `endpoint=` option, the `-pooler` host, a real suspended compute) is not covered |
| pg_duckdb | `pgduckdb` | ~5 s | pg_duckdb 1.1.0 (DuckDB v1.4.2) on PostgreSQL 17.7; PostgreSQL port 25436 here, user `postgres` (a superuser: DuckDB runs only for superusers unless `duckdb.postgres_role` is set). The live test writes Parquet and CSV files in the container's `/tmp` (`PGDUCKDB_FILES` to change), reads them with `read_parquet` / `read_csv`, checks "Run queries with DuckDB" (`DuckDBScan` in EXPLAIN), DuckDB values (HUGEINT, lists, STRUCT, MAP, INTERVAL), a temporary `USING duckdb` table in the Data tree, the error hints and Stop on a long DuckDB query. Without MotherDuck, DuckDB tables can only be temporary |
| Babelfish for PostgreSQL | `babelfish` | ~10 s | community image `jonathanpotts/babelfishpg`, started in multi-db mode; TDS (T-SQL) on 21433 and PostgreSQL on 25437 here, user `babelfish_user`, PostgreSQL database `babelfish_db`. The tests make the T-SQL database `studio_live` (PostgreSQL schema `studio_live_dbo`), a table on the PostgreSQL port, and check Stop on a sleeping, a CPU-bound T-SQL and a PostgreSQL statement (no statement may be left running in the server) |
| Cloud PostgreSQL | `cloudpostgres` | ~5 s | `postgres:17-alpine` standing in for a managed server: TLS on, plain TCP refused (`hostnossl ... reject`, as RDS with `rds.force_ssl`), port 25439 here, user `postgres` / `studiolive`. Make the test CA and the server certificate once (below). The tests check verify-full and verify-ca with the CA file, a wrong CA, the refused plain login, token sign-in through stand-in `gcloud` and `az` programs, and add and drop the roles `rds_iam` and `studio_live_iam` |
| Percona Server for MySQL | `percona` | ~30 s | port 23306, user `root`; thread pool, userstat, MyRocks, audit log, data masking and the file keyring switched on (files in `scripts/live/percona/`) |
| Vitess / PlanetScale | `vitess` | ~40 s | vttestserver: keyspaces `demo` (2 shards) and `analytics` (unsharded), vtgate's MySQL port on 23307 here, any user, no password. The compose service starts vtgate with `--allow-kill-statement` and `--queryserver-enable-views` (Stop by `KILL QUERY`; without them Stop closes the connection). The tests create and drop `demo.live_orders` (with a hash vindex) and `analytics.live_digits`. No PlanetScale account is used |
| PolarDB-X | `polardbx` | ~2 min | all-in-one image (compute, data and metadata nodes), MySQL port 28527 here, login `polardbx_root` / `123456`; needs about 5 GB of memory (a 4 GB limit gets the compute node killed by the kernel). The live test makes an AUTO-mode database `studio_live` with a partitioned table, a broadcast table, a global index and a view. `dbt debug` uses dbt-mysql (`POLARDBX_DBT`); `dbt run` needs `extensions/polardbx/dbt-macros/polardbx_dbt_fixes.sql` |
| MatrixOne | `matrixone` | ~30 s | single node, MySQL port 26001 here, login `root` / `111` (account `sys`). `MATRIXONE_ACCOUNT_CHECK=1` also creates and drops a throwaway account `studio_live_acc` to test the `account:user` login. `dbt debug` uses dbt-mysql (`MATRIXONE_DBT`); `dbt run` needs the two macros in `extensions/matrixone/dbt-macros/` |
| GreptimeDB | `greptimedb` | ~10 s | standalone server, MySQL port 24002 here (4002 in the image), no sign-in (empty user). The tests make `studio_live.live_cpu` (time index `ts`, tags `host`, `dc`) and a view, check a range query, PromQL through TQL and Stop (`KILL '<process id>'`). No dbt adapter that builds models, so no `dbt debug` |
| Cloud MySQL | `cloudmysql` | ~15 s | Percona Server 8.0 (`mirror.gcr.io/percona/percona-server:8.0`) standing in for a managed server: TLS on, plain TCP refused (`require_secure_transport=ON`), port 23308 here, user `root` / `studiolive`, and a PAM user `studio_iam` that asks for `mysql_clear_password` like an RDS IAM or Entra user. Make the test CA and the server certificate once (below). The tests check VERIFY_IDENTITY and VERIFY_CA with the CA file, a wrong CA, the refused plain login, token sign-in through stand-in `gcloud` and `az` programs and an AWS IAM token signed by the extension, Stop for both users, and `dbt debug` with the password and the token profile. They create the database `studio_live` (a table, a view and a user `studio_live_native`) and drop the table, view and user at the end |
| OpenSearch | `opensearch` | ~30 s | OpenSearch 2 (2.19.9), REST API on 29200 here, security plugin off (no sign-in); the SQL and PPL plugins come with the image. The tests create and drop `studio_live_orders`, the alias `studio_live_current` and `studio_live_burn` (40,000 small documents, for the Stop checks). For HTTPS and basic auth, start the image with the security plugin on and `OPENSEARCH_INITIAL_ADMIN_PASSWORD`, then set `OPENSEARCH_SSL=1`, `OPENSEARCH_TRUST_CERT=1`, `OPENSEARCH_USER=admin` and `OPENSEARCH_PASSWORD` (16 of 16 pass both ways). No dbt adapter, so no `dbt debug` |
| Apache Solr | `solr` | ~20 s | Solr 9 (9.11.0) in SolrCloud mode (`solr-foreground -c`, embedded ZooKeeper) with `SOLR_MODULES=sql`, HTTP API on 28983 here, no sign-in. The tests create and drop the collections `studio_live_orders` and `studio_live_burn` (100,000 small documents, for the Stop checks). For basic auth, run `solr auth enable --type basicAuth --credentials solr:<password> --block-unknown true -z localhost:9983` in the container, then set `SOLR_USER=solr` and `SOLR_PASSWORD` (15 of 15 pass both ways). No dbt adapter, so no `dbt debug` |
| ScyllaDB | `scylladb` | ~40 s | one node, one shard, 1 GB, developer mode; CQL on 29043 here, no sign-in. The tests create the keyspace `studio_live` with `live_orders`, the index `live_orders_by_day` and the view `live_orders_by_customer`, and drop the table and both at the end. Stop is checked as an at-once answer (CQL cannot cancel a sent request). No dbt adapter, so no `dbt debug` |
| Amazon DynamoDB | `dynamodb` | ~5 s | DynamoDB Local in memory, API on 28000 here; any region and keys (it checks neither signatures nor IAM). The tests create the tables `live_orders` (with the GSI `by_customer`) and `live_big` (3,000 items, about 3 MB) with the API, and delete them at the end. Stop is checked by aborting a page request. Real AWS is not tested. No dbt adapter, so no `dbt debug` |
| Couchbase | `couchbase` | ~30 s | Community image; Query service on 28093, management API on 28091. Set the node up once after the first start (below). The live test makes and drops its own scope `studio_live` in the bucket `demo` |
| Azure Cosmos DB | `cosmosdb` | ~20 s | Linux emulator (vnext-preview) over HTTP on 28081, the emulator's well-known key. The live test makes and deletes its own database `studio_live`. The emulator does not check request signatures, and finishes a query on its own after Stop. A real Azure account: set `COSMOSDB_HOST` (the account host), `COSMOSDB_PORT=443`, `COSMOSDB_SSL=1` and `COSMOSDB_KEY` |
| Memgraph | `memgraph` | ~5 s | Bolt on 27687 here (and 7688 for the Neo4j extension's Memgraph run), no sign-in, started with `--schema-info-enabled`. The tests make their own labels (`LiveOrder`, `LiveCustomer`, `LIVE_PLACED`), an index, an edge index, a unique constraint and a trigger, and drop them at the end. Stop is checked with `TERMINATE TRANSACTIONS`. For a password run, `CREATE USER studio IDENTIFIED BY 'studiolive'` first and set `MEMGRAPH_USER` / `MEMGRAPH_PASSWORD`; for TLS start Memgraph with `--bolt-cert-file` / `--bolt-key-file` and set `MEMGRAPH_TLS=1` (and `MEMGRAPH_TRUST_CERT=1` for a self-signed certificate). 16 of 16 pass in all three setups. No dbt adapter, so no `dbt debug` |
| ArangoDB | `arangodb` | ~10 s | HTTP API on 28529, user `root` / `studiolive`. The tests make their own collections (`live_customers`, `live_orders`, edge collection `live_placed`), a named graph `live_graph` and an arangosearch view `live_view` over the HTTP API (AQL cannot create collections), and drop them at the end, so a demo database is left alone. Stop is checked by killing the query in `/_api/query/current`. Set `ARANGODB_DATABASE` to run in another database than `_system`, `ARANGODB_TOKEN` to sign in with a JWT (from `POST /_open/auth`), and for TLS start ArangoDB with `--server.endpoint ssl://0.0.0.0:8529 --ssl.keyfile <pem>` and set `ARANGODB_TLS=1` (and `ARANGODB_TRUST_CERT=1` for a self-signed certificate). 17 of 17 pass with a password (in `demo` and in `_system`), with a JWT and with TLS. No dbt adapter, so no `dbt debug` |
| NebulaGraph | `nebulagraph` | ~30 s | NebulaGraph 3.8.0: one metad, one storaged and one graphd (`--enable_authorize=true`, `--containerized=true`), graphd on 29669 here, user `root` / `nebula`. A new cluster has no storage host: with `NEBULAGRAPH_STORAGED=nebula-storaged:9779` the first test runs `ADD HOSTS` once and waits for it to be ONLINE. The tests create and drop the space `studio_live` (a tag, an edge type and their indexes) and wait out the schema heartbeat (up to ~20 s). Stop is checked with `KILL QUERY`. No dbt adapter, so no `dbt debug` |
| TDengine | `tdengine` | ~15 s | TDengine 3.x OSS (tested 3.3.6.13) with taosAdapter, REST on 26041 here (native port 26030), user `root` / `taosdata`. The tests create and drop the database `studio_live` (a super table with two subtables, and two 100,000-row tables for a slow window join) and check Stop with `SHOW QUERIES` and `KILL QUERY`. No dbt adapter, so no `dbt debug` |
| Apache IoTDB | `iotdb` | ~20 s | IoTDB 2.0.12 standalone (`apache/iotdb`), REST service switched on through environment variables (`enable_rest_service`), REST port 28180 here; user `root`, password `root`. The tests write `root.studio_live` (tree model) and `studio_live` (table model) and drop both. On IoTDB 1.x set `IOTDB_TABLE_MODEL=false`. No dbt adapter, so no `dbt debug` |
| ksqlDB | `ksqldb` | ~40 s | ksqlDB 0.29.0 (`ksqldb-server`, Confluent Community License) on one Apache Kafka 3.8.1 broker in KRaft mode (`ksqldb-kafka`), REST API on 28088 here, no sign-in. The tests make the stream `studio_live_orders` and the table `studio_live_totals` (a persistent query) and drop both with their topics. No dbt adapter, so no `dbt debug` |
| Apache Drill | `drill` | ~30 s | embedded mode, no sign-in, web/REST port 28047 here; the check table is a CTAS Parquet table in `dfs.tmp` (`DRILL_WORKSPACE` to change). With user authentication set `DRILL_USER`, `DRILL_PASSWORD` and `DRILL_AUTH` (`form` or `basic`) |
| Apache Phoenix | `phoenix` | ~60 s (first start; the image is built from `phoenix/`, run `phoenix/fetch.sh` once before) | Phoenix 5.2.1 on HBase 2.5.10 standalone with the Phoenix Query Server 6.0.0 (Avatica JSON), port 28765 here, no sign-in. The tests create and drop `STUDIO_LIVE.ORDERS`, the view `STUDIO_LIVE.BIG_ORDERS` and `STUDIO_LIVE.BURN` (16,384 rows, then 65,536 for Stop on a long self-join). 13 of 13 pass. No dbt adapter, so no `dbt debug` |
| Apache Ignite | `ignite` | ~15 s | Ignite 2.17.0, one node in memory, thin client port 20800 here, no sign-in. The tests create and drop `STUDIO_LIVE_ORDERS` (a replicated table); Stop is checked on a long `SYSTEM_RANGE` cross join. For authentication, start a node with native persistence and `authenticationEnabled`, activate it (`control.sh --user ignite --password ignite --set-state ACTIVE --yes`) and set `IGNITE_USER=ignite`, `IGNITE_PASSWORD`; for TLS, set `IGNITE_SSL=1` (and `IGNITE_TRUST_CERT=1` for a self-signed certificate). 14 of 14 pass in each of the three setups. No dbt adapter, so no `dbt debug` |
| Apache Kyuubi | `kyuubi` | ~60 s (+15 s for the first engine) | Spark SQL engine in local mode, binary Thrift port 20009 here, no sign-in (any `KYUUBI_USER`, default `studio`); the check table is a parquet table in `studio_live` (`KYUUBI_SCHEMA` to change). Needs `scripts/live/kyuubi/kyuubi-defaults.conf`. `dbt debug` runs when `KYUUBI_DBT` or `LIVE_DBT` names a `dbt` with `dbt-spark[PyHive]` |
| H2 Database | `h2` | ~10 s | built from `h2/Dockerfile` (H2 2.3.232 jar from Maven Central on `eclipse-temurin:17-jre`); PostgreSQL-compatible server on 25440 here (H2's own TCP port on 29092, not used by the extension), database `~/demo`, user `sa` / `H2_PASSWORD`. |
| Apache Derby | `derby` | ~10 s | built from `derby/Dockerfile` (Derby 10.16.1.1 jars from Maven Central on `eclipse-temurin:17-jre`); network server on 21527, database `demo`, user `app` / `DERBY_PASSWORD`. The live test needs Java 11+ on the machine that runs it (`JAVA_HOME` or `java` on `PATH`) |
| IBM Informix | `informix` | ~2 min | IBM's Developer Edition image (`LICENSE=accept` is you accepting its licence); SQLI on 29088 here, user `informix` / `in4mix` (the image's own). Needs `INFORMIX_DRIVER_JAR` (the `jdbc-<version>.jar` you downloaded from Maven Central; the extension does not bundle it) and Java 11+ on the machine that runs the test |
| Mimer SQL | `mimersql` | ~20 s | `mimersql/mimersql_v11.0` (Mimer SQL Experience 11.0.9G, free licence for two signed-in users); port 21360, database `mimerdb`, user `SYSADM` / `MIMERSQL_PASSWORD`, seeded on the first start. Needs `MIMERSQL_DRIVER_JAR` (the Mimer JDBC jar you downloaded; not bundled) and Java 11+ |
| CUBRID | `cubrid` | ~20 s | `cubrid/cubrid:11.4`; broker on 23300, database `demo`, user `dba` (no password, the image's default) and `studio` / `studio`. Seed `dba.flights` once with `csql` (see below) |
| MonetDB | `monetdb` | ~15 s | `monetdb/monetdb:latest` (11.55.11, Dec2025-SP5); monetdbd on 25000, database `demo`, user `monetdb` / `MONETDB_PASSWORD`. Seed `sys.flights` once with `mclient` (see below) |
| Dameng DM8 | `dameng` | ~30 s | community image `sizx/dm8` with Dameng's built-in trial licence (it runs out on a fixed date; then the server needs a `dm.key`); port 25236 here, user `SYSDBA`, password from `DAMENG_PASSWORD`. Needs `DAMENG_DRIVER_JAR` (`DmJdbcDriver18.jar`; the extension does not bundle it) and Java 11+ on the machine that runs the test |
| KingbaseES | `kingbase` | ~30 s | community image `wephoon/kingbase` (KingbaseES V8R3) with Kingbase's trial licence (365 days); port 24321 here, database `TEST`, user `SYSTEM`, password from `KINGBASE_PASSWORD`. The compose service changes the image's start script so the first start works |
| Azure Data Explorer (Kusto) | `kusto` | ~15 s | Kusto emulator (`kustainer-linux`); you accept its EULA by setting `KUSTO_ACCEPT_EULA=Y` yourself. REST API on 28084, no sign-in. Needs a memory limit above 2 GB (3 GB here). Seed the demo database with `node scripts/live/kusto/seed.mjs` after each start |
| libSQL and Turso | `libsql` | ~3 s | libSQL server `sqld` 0.24.33, Hrana over HTTP on 28085, no auth token. Seed the demo table with `node scripts/live/libsql/seed.mjs` |
| MindsDB | `mindsdb` | ~30 s | MySQL API on 27335 (HTTP API on 27334), user `mindsdb`. The tests make a DuckDB integration `studio_live` inside MindsDB (table `live_orders`) and a view `mindsdb.live_totals`, and drop both. No working dbt adapter (dbt-mindsdb pins dbt-core 1.0.1), so no `dbt debug` |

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

### Neon (stand-in)

The compose service needs a self-signed certificate in `scripts/live/neon-tls/` (keep it out of git):

```sh
mkdir -p scripts/live/neon-tls && openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -subj "/CN=localhost" \
  -addext "subjectAltName=DNS:localhost,IP:127.0.0.1" \
  -keyout scripts/live/neon-tls/server.key -out scripts/live/neon-tls/server.crt
```

The service copies it where the `postgres` user owns it, starts PostgreSQL with `ssl=on` and, on the first start,
changes `pg_hba.conf` to `hostssl ... scram-sha-256` plus `hostnossl ... reject`. The live test checks TLS
(`pg_stat_ssl`), that SSL off is refused, SCRAM-SHA-256-PLUS (channel binding), Stop on a direct connection
(`pg_cancel_backend`) and in pooled mode (cancel request over TLS), and that a plain server refuses the `endpoint=`
option. Set `NEON_CONTAINER` to the container's name (and allow `sudo -n docker`) to add the cold-start test, which
pauses the container for 4 s to play a suspended compute.

Row for the "Settings per database" table:

| Neon | `NEON` | HOST, PORT, DATABASE, USER, PASSWORD, SSLMODE, SCHEMA, CONTAINER (optional: pause test), DBT |

Public servers: none found. Neon needs an account (its free plan needs signing up), and there is no public read-only endpoint.

### Cloud PostgreSQL (stand-in)

The compose service needs a test CA and a server certificate for `localhost` in `scripts/live/cloudpostgres/certs/` (keep it out of git; the server certificate names `localhost` only, so `127.0.0.1` checks that verify-full refuses an address not on it). `scripts/live/cloudpostgres/initdb/10-force-ssl.sh` makes plain TCP logins fail, as `rds.force_ssl` does.

```sh
mkdir -p scripts/live/cloudpostgres/certs && cd scripts/live/cloudpostgres/certs
openssl ecparam -name prime256v1 -genkey -noout -out ca.key
openssl req -x509 -new -key ca.key -sha256 -days 3650 -subj "/CN=Studio Live Test CA" \
  -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign" -out ca.crt
openssl ecparam -name prime256v1 -genkey -noout -out server.key
openssl req -new -key server.key -subj "/CN=localhost" -out server.csr
printf "subjectAltName=DNS:localhost\nextendedKeyUsage=serverAuth\n" > ext.cnf
openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial -days 3650 -sha256 -extfile ext.cnf -out server.crt
```

### Percona Server for MySQL

The `percona` service starts Percona Server 8.0 with the features the extension shows in Check server and the Data tree: `--thread-handling=pool-of-threads` and `--userstat=ON` on the command line, MyRocks through the image's `INIT_ROCKSDB`, the `audit_log` plugin and the `component_masking_functions` component from `percona/init.sql`, and the file keyring from `percona/mysqld.my` and `percona/component_keyring_file.cnf` (copy the three files from this folder's `percona/`). Root signs in with `caching_sha2_password`, so set `PERCONA_PUBLIC_KEY_RETRIEVAL=1` (or `PERCONA_SSL=1` and `PERCONA_TRUST_CERT=1` for TLS with the server's own certificate). `dbt debug` needs dbt-core 1.7 with dbt-mysql 1.7.0: point `PERCONA_DBT` at that dbt. Each Percona check skips with its reason on a server where the feature is off.

### Cloud MySQL (stand-in)

The compose service needs a test CA and a server certificate for `localhost` in `scripts/live/cloudmysql/certs/` (keep it out of git; the certificate names `localhost` only, so the tests can see VERIFY_IDENTITY refuse `127.0.0.1` and a second name for this computer, `CLOUDMYSQL_ALT_HOST`). Make them once:

```
sh scripts/live/cloudmysql/make-certs.sh
```

`scripts/live/cloudmysql/initdb/10-studio.sql` adds the user `studio_iam` (`IDENTIFIED WITH auth_pam_compat AS 'studio-token'`). The PAM service `scripts/live/cloudmysql/pam/studio-token` hands the clear-text password to `pam/check-token.sh`, which takes the fixed token of the stand-in `gcloud` and `az` programs (`CLOUDMYSQL_TOKEN`) or anything shaped like an RDS IAM token for that user. It checks the shape only, not the AWS signature. `pam_exec` passes at most 512 bytes, so a token with a long AWS session token cannot be tried on the stand-in. The server keeps the PAM user's name and grants on its volume: after changing the files, recreate the container with its volume.

### Couchbase

The `couchbase/server` image starts unconfigured. After `docker compose ... --profile couchbase up -d`, wait until `http://127.0.0.1:28091` answers, then make a one-node cluster and the bucket the live test uses:

```sh
docker compose -f scripts/live/compose.yml exec couchbase /opt/couchbase/bin/couchbase-cli cluster-init -c 127.0.0.1 \
  --cluster-username Administrator --cluster-password "$COUCHBASE_PASSWORD" \
  --services data,index,query --cluster-ramsize 512 --cluster-index-ramsize 256 --index-storage-setting default
docker compose -f scripts/live/compose.yml exec couchbase /opt/couchbase/bin/couchbase-cli bucket-create -c 127.0.0.1 \
  -u Administrator -p "$COUCHBASE_PASSWORD" --bucket demo --bucket-type couchbase --bucket-ramsize 256 \
  --storage-backend couchstore --bucket-replica 0 --wait
```

The Community edition only offers the `couchstore` storage backend, and a one-node cluster needs `--bucket-replica 0`. Couchbase Server 8.0.2 Community does not listen on the TLS ports (18091, 18093), so TLS is not covered by the live test.

### H2 Database

There is no H2 server image, so `scripts/live/h2/Dockerfile` builds one on `eclipse-temurin:17-jre` with the `h2` 2.3.232 jar from Maven Central (pinned by checksum) and runs `org.h2.tools.Server -tcp -tcpAllowOthers -pg -pgAllowOthers -ifNotExists -baseDir /data`. `start.sh` seeds `~/demo` (table `flights`, view `delayed_flights`) on the first start, with `MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH`: H2's PostgreSQL server opens every database with those settings and cannot open one made with H2's defaults. The live test creates the schema `studio_live` (two tables and a view) and drops it at the end. H2's PostgreSQL server reports every sign-in error by closing the connection; its reason is in `docker logs` of the container.

### Apache Derby

There is no Derby server image, so `scripts/live/derby/Dockerfile` builds one on `eclipse-temurin:17-jre` with the Derby 10.16.1.1 jars from Maven Central (pinned by checksum) and runs `NetworkServerControl start -h 0.0.0.0 -p 1527`. It uses 10.16 because Derby 10.17's jars need Java 19 or later; the extension was also tested against a 10.17.1.0 server. `start.sh` turns on BUILTIN authentication with the user `app` (password `DERBY_PASSWORD`) and seeds the database `demo` (table `APP.FLIGHTS`, view `APP.DELAYED_FLIGHTS`) with `ij` on the first start. The extension talks to Derby through its bundled Java helper, so the live test needs Java 11 or later on the machine that runs it. The live test creates the schema `STUDIO_LIVE` (two tables and a view) and drops it at the end. After a Stop test the server may go on computing the stopped statement for a few seconds: Derby's network client cannot cancel a statement.

### IBM Informix

The compose service runs IBM's Informix Developer Edition image (`ibmcom/informix-developer-database`, tested with 14.10.FC7W1DE); setting `LICENSE=accept` is you accepting its licence. The extension talks to Informix through its Java helper and the IBM Informix JDBC driver, which the extension does not bundle (its licence does not clearly allow it): download `jdbc-<version>.jar` from https://repo1.maven.org/maven2/com/ibm/informix/jdbc/ (tested with 15.0.1.4) and set `INFORMIX_DRIVER_JAR` to it; without it the tests skip. The live test needs Java 11 or later on the machine that runs it. It signs in to `sysmaster`, creates the database `studio_live` (two tables, a view and a synonym) and drops it at the end. The Stop and query-timeout tests check in `sysmaster:syssqlcurses` that the server really ended the statement: the driver's `Statement.cancel()` has no effect on the server, so the helper closes its connection, and the server ends the session at once. `scripts/live/informix/seed.sql` (run it with `dbaccess`, see the compose file) makes the demo database `demo` with the table `flights` and the view `carrier_delays`.

### Mimer SQL

The official image `mimersql/mimersql_v11.0:latest` runs Mimer SQL Experience 11.0.9G with its free licence, which allows **two signed-in users at a time** (raising `MIMER_MAX_USERS` stops the server from starting). The database is `mimerdb`, the user `SYSADM` (password `MIMERSQL_PASSWORD`). `seed.sql`, run by the image on the first start (`MIMER_INIT_FILE`), creates the databank `demobank`, the schema `demo` with `demo.flights` (8 rows) and the view `demo.delayed_flights`. The Mimer server opens its TCP listener as an IPv6 (dual-stack) socket; on a host whose kernel has IPv6 switched off (as on the cloud test machine) it logs `socket: [EAFNOSUPPORT]` and takes no TCP connections, so the compose service preloads `mimersql/ipv4shim.so`, a tiny library that turns that one socket into an IPv4 socket. Build it once with `sh scripts/live/mimersql/build-shim.sh` (needs gcc on the host); on a host with IPv6, drop `LD_PRELOAD` and the volume. The Mimer JDBC driver is not bundled with the extension (its licence does not allow it): download `mimjdbc-11.0.4.jar` from Maven Central (`https://repo1.maven.org/maven2/com/mimer/jdbc/mimjdbc/11.0.4/mimjdbc-11.0.4.jar`) and set `MIMERSQL_DRIVER_JAR` to it; the tests are skipped without it. The extension talks to Mimer through its Java helper, so the live test needs Java 11 or later. It creates the databank `studio_live_bank` and the schema `studio_live` (two tables, a view and a procedure) and drops both at the end.

### CUBRID

The `cubrid/cubrid:11.4` image creates the database `demo` (`CUBRID_DB`) and the user `studio` on its first start and runs the broker `BROKER1` on port 33000 (23300 on the host). The user `dba` has no password in this image. The image runs no init scripts, so seed the demo table `dba.flights` (8 rows) and the view `dba.carrier_delays` once the container is up:

```
docker compose -f scripts/live/compose.yml --profile cubrid exec -u cubrid cubrid csql -u dba -i /seed/seed.sql demo@localhost
```

The extension speaks the broker's CAS protocol itself, so the live test needs nothing but Node. It creates the table `dba.studio_live_orders` and drops it at the end. Its Stop and query-timeout checks run a cross join of the catalog for a few seconds; the broker cancels it.

### MonetDB

The `monetdb/monetdb` image creates the database `demo` (`MDB_CREATE_DBS`) with the admin password `MDB_DB_ADMIN_PASS` for the user `monetdb` on its first start, and runs `monetdbd` on port 50000 (25000 on the host). `monetdbd` asks clients for a second sign-in round when it proxies to the database; the extension answers it. The image runs no init scripts, so seed the demo table `flights` (8 rows) and the view `carrier_delays` (both in the schema `sys`, the `monetdb` user's default) once the container is up:

```
docker compose -f scripts/live/compose.yml --profile monetdb exec monetdb sh -c 'printf "user=monetdb\npassword=%s\n" "$MDB_DB_ADMIN_PASS" > /tmp/seed.monetdb && DOTMONETDBFILE=/tmp/seed.monetdb mclient -d demo /seed/seed.sql; rm -f /tmp/seed.monetdb'
```

The extension speaks MAPI itself, so the live test needs nothing but Node. It creates the schema `studio_live` (two tables, a view and a function that counts for the Stop and query-timeout checks) and drops it at the end. MonetDB sizes its memory by the host, not the container's limit: avoid cross joins of large tables in this container.

### Dameng DM8

The compose service runs a community image of DM8 (`sizx/dm8`, tested with DM DBMS 8.1.3.12) that starts with Dameng's built-in trial licence; the trial runs out on a fixed date (the test server reported 2026-12-31), after which the server needs a licence key (`dm.key`). The extension talks to DM8 through its Java helper and the Dameng JDBC driver, which the extension does not bundle (its licence is unclear): take `DmJdbcDriver18.jar` from the `drivers/jdbc` folder of a DM8 installation (in this image: `docker compose -f scripts/live/compose.yml cp dameng:/home/dmdba/dmdbms/drivers/jdbc/DmJdbcDriver18.jar /tmp/`), or download `DmJdbcDriver18-<version>.jar` from https://repo1.maven.org/maven2/com/dameng/DmJdbcDriver18/ (tested with 8.1.3.140), and set `DAMENG_DRIVER_JAR` to it; without it the tests skip. The live test needs Java 11 or later on the machine that runs it. It creates the schema `STUDIO_LIVE` (two tables, a view and a synonym) and drops it at the end. The wrong-login check uses an unknown user, so that DM8 does not lock `SYSDBA` after wrong passwords. The Stop and query-timeout tests check in `V$SESSIONS` that the server really ended the statement: DM8 acts on `Statement.cancel()` at its next check, so the test waits up to 8 seconds (it took 0.5 to 3 s). `scripts/live/dameng/seed.sql` (run it with `disql`, see the compose file) makes the demo schema `DEMO` with the table `FLIGHTS` and the view `DELAYED_FLIGHTS`.

### KingbaseES

The compose service runs a community image of KingbaseES V8R3 (`wephoon/kingbase`, tested with V008R003C002B0320) with Kingbase's trial licence (365 days from the first start). The image's own start script runs `sys_ctl restart` right after `initdb`, which fails because no server is running yet, so the service's entrypoint runs a copy of that script with `start -w` instead. The image creates its database with `initdb --case-insensitive`: names keep the case they are written in and match in any case (a default KingbaseES folds unquoted names to upper case). The extension talks to KingbaseES with the bundled `pg` driver over its PostgreSQL wire protocol, so nothing else is needed. The live test creates the schema `STUDIO_LIVE` (two tables and a view) and drops it at the end. The Stop test checks in `sys_stat_activity` that the server really ended the `sys_sleep(30)` statement. `scripts/live/kingbase/seed.sql` (run it with `ksql`, see the compose file) makes the demo schema `DEMO` with the table `FLIGHTS` and the view `DELAYED_FLIGHTS`.

### Azure Data Explorer (Kusto)

The `kustainer-linux` image runs the Kusto engine with its REST API on port 8080 (28084 on the host) and no sign-in, with one database, `NetDefaultDB`. It starts only with `ACCEPT_EULA=Y`, which you set yourself (`KUSTO_ACCEPT_EULA=Y`). With a 2 GB memory limit the engine refuses queries (`LowMemoryCondition`, "Engine under memory pressure") and can stop, so the service has 3 GB; it uses about 500 MB. Databases made in the emulator here are volatile: seed the demo database `demo` (the table `Flights`, 8 rows, the function `DelayedFlights()` and the materialized view `DelaysByCarrier`) after each start:

```
node scripts/live/kusto/seed.mjs http://127.0.0.1:28084
```

The extension talks to the REST API itself, so the live test needs nothing but Node. It makes the table `live_orders` and the function `live_totals()` in `KUSTO_DATABASE` (`NetDefaultDB`) with management commands and drops them at the end. Its Stop and query-timeout checks run a long `range` query, which the engine cancels. On a cluster in Azure, set `KUSTO_SSL=1`, `KUSTO_PORT=443` and `KUSTO_TOKEN` (an access token of a principal with the admin role on the database).

### libSQL and Turso

The `wyattau/libsql` image runs `sqld` 0.24.33 (a build of the libSQL repository) with its HTTP endpoint (Hrana over HTTP, `/v2/pipeline`) on port 8080 (28085 on the host) and no auth token. It has one database, `main`, kept in the volume `/var/lib/sqld`. Seed the demo table `flights` (8 rows) and the view `delayed_flights` with:

```
node scripts/live/libsql/seed.mjs http://127.0.0.1:28085
```

The extension speaks the HTTP protocol itself, so the live test needs nothing but Node. It makes the tables `live_orders`, `live_items` and `live_slow` and the view `live_totals` and drops them at the end. Its Stop check runs a long `INSERT ... SELECT` over a recursive query, which the server ends and rolls back when the request is dropped. To test the auth token, start `sqld` with `SQLD_AUTH_JWT_KEY` (the base64url Ed25519 public key) and set `LIBSQL_AUTH_TOKEN` to a JWT signed with its private key. On Turso, set `LIBSQL_HOST=<db>-<org>.turso.io`, `LIBSQL_SSL=1`, `LIBSQL_PORT=443` and `LIBSQL_AUTH_TOKEN` (from `turso db tokens create <db>`).

### MindsDB

MindsDB's MySQL API has no `KILL QUERY`; the Stop check passes because Stop closes the connection, while MindsDB finishes the statement on its own side.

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
| Supabase | `SUPABASE` | HOST, PORT, DATABASE, USER (postgres; postgres.<ref> on a pooler), PASSWORD, SSLMODE (require for a hosted project), SCHEMA (studio_live), MODE (direct, session or transaction), DBT |
| Neon | `NEON` | HOST, PORT, DATABASE, USER, PASSWORD, SSLMODE, SCHEMA, CONTAINER (optional: pause test), DBT |
| pg_duckdb | `PGDUCKDB` | HOST, PORT, DATABASE, USER, PASSWORD, SSLMODE, SCHEMA, FILES, DBT |
| Babelfish for PostgreSQL | `BABELFISH` | HOST, PORT (TDS, 1433), PG_PORT (5432), USER, PASSWORD, PG_DATABASE (babelfish_db), DATABASE (studio_live; made if missing, which needs multi-db mode or a single-db server without a user database), MIGRATION_MODE (multi-db), DBT |
| Cloud PostgreSQL | `CLOUDPG` | HOST, PORT, DATABASE, USER, PASSWORD, SSLMODE (verify-full), CA_FILE (the test CA; empty: the public roots), FORCES_SSL (1: the server refuses plain TCP), SCHEMA, DBT |
| Percona Server for MySQL | `PERCONA` | HOST, PORT, DATABASE, USER, PASSWORD, SSL, TRUST_CERT, PUBLIC_KEY_RETRIEVAL, DBT |
| Vitess / PlanetScale | `VITESS` | HOST, PORT, USER, PASSWORD, FLAVOR (`vitess` or `planetscale`), SSL, TRUST_CERT, KEYSPACE (sharded, default `demo`), UNSHARDED (default `analytics`), DBT |
| PolarDB-X | `POLARDBX` | HOST, PORT, DATABASE, USER, PASSWORD, SSL, TRUST_CERT, DBT |
| MatrixOne | `MATRIXONE` | HOST, PORT, DATABASE (studio_live), USER, PASSWORD, SSL, TRUST_CERT, ACCOUNT_CHECK, DBT |
| GreptimeDB | `GREPTIMEDB` | HOST, PORT (4002 by default), DATABASE (studio_live), USER, PASSWORD (empty by default), SSL, TRUST_CERT |
| Cloud MySQL | `CLOUDMYSQL` | HOST, PORT, USER (root), PASSWORD, DATABASE (studio_live), SSLMODE (VERIFY_IDENTITY), CA_FILE (the test CA; empty: the public roots), FORCES_SSL (1: the server refuses plain TCP), TOKEN_USER and TOKEN (the PAM user and the stand-in CLIs' token), ALT_HOST (another name for this computer, such as one in `/etc/hosts`, not on the certificate), DBT |
| OpenSearch | `OPENSEARCH` | HOST, PORT (9200), USER (admin; used when PASSWORD is set), PASSWORD, SSL, TRUST_CERT |
| Apache Solr | `SOLR` | HOST, PORT (8983), BASE_PATH (/solr), USER (solr; used when PASSWORD is set), PASSWORD, SSL, TRUST_CERT |
| ScyllaDB | `SCYLLADB` | HOST, PORT (9042, or 9142 with SSL), DATA_CENTER (`datacenter1`), KEYSPACE (`studio_live`), USER, PASSWORD (PasswordAuthenticator when set), SSL, TRUST_CERT, CA_FILE |
| Amazon DynamoDB | `DYNAMODB` | HOST, PORT (8000), SSL (https), ENDPOINT (instead of HOST/PORT/SSL), REGION (`us-east-1`), ACCESS_KEY_ID, SECRET_ACCESS_KEY (both `studiolive` by default, fine for DynamoDB Local), SESSION_TOKEN |
| Couchbase | `COUCHBASE` | HOST, PORT (Query service, 8093), MANAGEMENT_PORT (8091), USER (Administrator), PASSWORD, BUCKET (demo), SSL, TRUST_CERT |
| Azure Cosmos DB | `COSMOSDB` | HOST, PORT (8081), KEY (the emulator's well-known key by default), SSL, TRUST_CERT |
| Memgraph | `MEMGRAPH` | HOST, PORT (7687), URI (instead of HOST and PORT), USER and PASSWORD (only when a user exists), DATABASE (empty: memgraph), TLS, TRUST_CERT |
| ArangoDB | `ARANGODB` | HOST, PORT (8529), USER (root), PASSWORD, TOKEN (a JWT instead), NO_AUTH, DATABASE (empty: _system), TLS, TRUST_CERT |
| NebulaGraph | `NEBULAGRAPH` | HOST, PORT (9669), USER (root), PASSWORD (nebula), SSL, TRUST_CERT, STORAGED (host:port of the storage service to register with ADD HOSTS on a new cluster) |
| TDengine | `TDENGINE` | HOST, PORT (6041, the REST port), USER (root), PASSWORD (taosdata), TOKEN (TDengine Cloud: used instead of user and password), SSL, TRUST_CERT |
| Apache IoTDB | `IOTDB` | HOST, PORT (the REST port, 18080), USER (root), PASSWORD (root), SSL, TRUST_CERT, TABLE_MODEL (true; false on IoTDB 1.x) |
| ksqlDB | `KSQLDB` | HOST, PORT (8088), SSL, TRUST_CERT, USER and PASSWORD (only for a server with Basic authentication) |
| Apache Drill | `DRILL` | HOST, PORT (8047, the web/REST port), USER and PASSWORD (only with user authentication), AUTH (`form` or `basic`), HTTPS, TRUST_CERT, WORKSPACE (`dfs.tmp`) |
| Apache Phoenix | `PHOENIX` | HOST, PORT (8765), BASE_PATH, USER, PASSWORD (sign-in with user and password when set), SSL, TRUST_CERT |
| Apache Ignite | `IGNITE` | HOST, PORT (10800), USER (ignite; used when PASSWORD is set), PASSWORD, SCHEMA (PUBLIC), SSL, TRUST_CERT |
| Apache Kyuubi | `KYUUBI` | HOST, PORT (10009, binary Thrift), USER (any name without sign-in; `studio`), PASSWORD, SCHEMA (`studio_live`), DBT |
| H2 Database | `H2` | HOST, PORT (5435, the PostgreSQL-compatible server), USER (sa), PASSWORD, DATABASE (`./demo` in `local.env`, since a shell turns `~` into a home folder; `~/demo` in the app form), SCHEMA |
| Apache Derby | `DERBY` | HOST, PORT (1527), USER (app), PASSWORD, DATABASE (`demo`), SCHEMA, JAVA (a java to run the helper; JAVA_HOME or PATH otherwise) |
| IBM Informix | `INFORMIX` | HOST, PORT (9088, the SQLI listener), USER (informix), PASSWORD, DRIVER_JAR (required: the IBM Informix JDBC driver jar you downloaded), DATABASE (`studio_live`, created and dropped by the test), SERVER (the INFORMIXSERVER name, optional), JAVA (a java to run the helper; JAVA_HOME or PATH otherwise) |
| Mimer SQL | `MIMERSQL` | HOST, PORT, USER, PASSWORD, DATABASE, DRIVER_JAR (required), SCHEMA, JAVA |
| CUBRID | `CUBRID` | HOST, PORT (33000), USER (dba), PASSWORD, DATABASE (`demodb`) |
| MonetDB | `MONETDB` | HOST, PORT (50000), USER (monetdb), PASSWORD (monetdb), DATABASE (`monetdb`) |
| Dameng DM8 | `DAMENG` | HOST, PORT (5236), USER (SYSDBA), PASSWORD, DRIVER_JAR (required: the Dameng JDBC driver jar), SCHEMA (`STUDIO_LIVE`, created and dropped by the test), JAVA (a java to run the helper; JAVA_HOME or PATH otherwise) |
| KingbaseES | `KINGBASE` | HOST, PORT (54321), USER (SYSTEM), PASSWORD, DATABASE (`TEST`), SSLMODE (`disable`), SCHEMA (`STUDIO_LIVE`, created and dropped by the test) |
| Azure Data Explorer (Kusto) | `KUSTO` | HOST, PORT (8080, or 443 with SSL), SSL (https), DATABASE (`NetDefaultDB`), TOKEN (an Entra ID access token; none for the emulator) |
| libSQL and Turso | `LIBSQL` | HOST, PORT (8080, or 443 with SSL), SSL (https), AUTH_TOKEN (a Turso database token or a JWT; none for a plain sqld) |
| MindsDB | `MINDSDB` | HOST, PORT, USER, PASSWORD, SSL, TRUST_CERT, LIVE_DATABASE (name of the check integration, default `studio_live`) |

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
