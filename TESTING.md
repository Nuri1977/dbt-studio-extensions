# Testing with real accounts

This list tracks which extensions have been tried against a real account or a real production service. Everything in the repository has unit tests, and most extensions were also run against a test server, but a test server is not the real thing: real accounts have their own sign-in, permissions, data sizes and limits.

To take one, put your name in its **Tester** column in a pull request, so two people don't test the same thing.

Real account means: **not yet**, **passed** or **failed**. When it failed, say what went wrong in **Notes** and open an issue.

## How to test

### An Inlet source

Install Rosetta Inlet (`rosetta-studio.inlet`) and the source from the latest pre-release, in the Rosetta Studio desktop app. Take a screenshot at each step:

1. **Source**: in the Inlet screen, set up the source with a real account and press **Test source**.
2. **Streams**: pick at least two streams.
3. **First sync**: run a sync and note the row counts.
4. **Incremental sync**: change or add some data in the account, run a second sync, and check that only the new or changed rows come in.
5. **SQL editor**: query the synced tables in the SQL editor.

### A database connection extension

Install the extension from the latest pre-release, in the Rosetta Studio desktop app. Take a screenshot at each step:

1. **Connection**: add a connection to the real database and press **Test connection**.
2. **SQL editor**: run a SELECT in the SQL editor, with the schema in the Data tree.
3. **Notebook**: run the same SELECT in a notebook.
4. **dbt debug**: run `dbt debug` from the app's Run menu. Skip this when the Notes say the database has no dbt adapter.

## How to submit evidence

1. Save your screenshots as PNG files in `evidence/inlet/<name>/` for an Inlet source, or `evidence/extensions/<name>/` for a database extension, using the folder name from the table (for example `evidence/inlet/source-stripe/` or `evidence/extensions/clickhouse/`). Number them by step: `1-source.png`, `2-streams.png` and so on.
2. In this file, edit the row: set **Real account** to passed or failed, put your name in **Tester**, add the date in **Notes**, and link the folder in **Evidence**.
3. Open a pull request with both.

**Never show keys, passwords, tokens or account IDs.** Before you save a screenshot, check that no secret, account number, workspace or org ID, or customer's personal data is visible; hide it or crop it out. Don't write any of them in this file or in a pull request either. A key that has been in a screenshot should be treated as leaked: revoke it and make a new one.

## Database connection extensions

| Name | Folder | How tested so far | Real account | Tester | Evidence | Notes |
|---|---|---|---|---|---|---|
| [Apache Cassandra](extensions/cassandra) | `extensions/cassandra` | Unit tests; test server in the desktop app ([screenshots](extensions/cassandra/evidence)) | not yet | | | No dbt adapter exists |
| [Apache Doris](extensions/doris) | `extensions/doris` | Unit tests; test server in the desktop app ([screenshots](extensions/doris/evidence)) | not yet | | |  |
| [Apache Druid](extensions/druid) | `extensions/druid` | Unit tests; test server in the desktop app ([screenshots](extensions/druid/evidence)) | not yet | | | No dbt adapter exists |
| [Apache Hive](extensions/hive) | `extensions/hive` | Unit tests; test server in the desktop app ([screenshots](extensions/hive/evidence)) | not yet | | |  |
| [Apache Impala](extensions/impala) | `extensions/impala` | Unit tests; test server in the desktop app ([screenshots](extensions/impala/evidence)) | not yet | | |  |
| [Apache Kylin](extensions/kylin) | `extensions/kylin` | Unit tests; test server in the desktop app ([screenshots](extensions/kylin/evidence)) | not yet | | | No dbt adapter exists |
| [Apache Pinot](extensions/pinot) | `extensions/pinot` | Unit tests; test server in the desktop app ([screenshots](extensions/pinot/evidence)) | not yet | | | No dbt adapter exists |
| [Apache Spark](extensions/spark) | `extensions/spark` | Unit tests; test server in the desktop app ([screenshots](extensions/spark/evidence)) | not yet | | |  |
| [Dremio](extensions/dremio) | `extensions/dremio` | Unit tests; test server in the desktop app ([screenshots](extensions/dremio/evidence)) | not yet | | |  |
| [Exasol](extensions/exasol) | `extensions/exasol` | Unit tests; test server in the desktop app ([screenshots](extensions/exasol/evidence)) | not yet | | |  |
| [IBM Db2](extensions/db2) | `extensions/db2` | Unit tests; test server in the desktop app ([screenshots](extensions/db2/evidence)) | not yet | | |  |
| [Materialize](extensions/materialize) | `extensions/materialize` | Unit tests; test server in the desktop app ([screenshots](extensions/materialize/evidence)) | not yet | | |  |
| [Microsoft Fabric](extensions/fabric) | `extensions/fabric` | Unit tests; not run on a server yet | not yet | | | Waits on a live Microsoft Fabric account |
| [Microsoft SQL Server](extensions/sqlserver) | `extensions/sqlserver` | Unit tests; test server in the desktop app ([screenshots](extensions/sqlserver/evidence)) | not yet | | |  |
| [StarRocks](extensions/starrocks) | `extensions/starrocks` | Unit tests; test server in the desktop app ([screenshots](extensions/starrocks/evidence)) | not yet | | |  |
| [Teradata](extensions/teradata) | `extensions/teradata` | Unit tests; not run on a server yet | not yet | | | Waits on a live Teradata account |
| [Trino, Starburst and Presto](extensions/trino) | `extensions/trino` | Unit tests; test server in the desktop app ([screenshots](extensions/trino/evidence)) | not yet | | |  |
| [ClickHouse](extensions/clickhouse) | `extensions/clickhouse` | Unit tests; test server in the desktop app ([screenshots](extensions/clickhouse/evidence)) | not yet | | |  |
| [MariaDB](extensions/mariadb) | `extensions/mariadb` | Unit tests; test server in the desktop app ([screenshots](extensions/mariadb/evidence)) | not yet | | |  |
| [CockroachDB](extensions/cockroachdb) | `extensions/cockroachdb` | Unit tests; test server in the desktop app ([screenshots](extensions/cockroachdb/evidence)) | not yet | | |  |
| [YugabyteDB](extensions/yugabytedb) | `extensions/yugabytedb` | Unit tests; test server in the desktop app ([screenshots](extensions/yugabytedb/evidence)) | not yet | | |  |
| [TimescaleDB](extensions/timescaledb) | `extensions/timescaledb` | Unit tests; test server in the desktop app ([screenshots](extensions/timescaledb/evidence)) | not yet | | |  |
| [Vertica](extensions/vertica) | `extensions/vertica` | Unit tests; test server in the desktop app ([screenshots](extensions/vertica/evidence)) | not yet | | |  |
| [CrateDB](extensions/cratedb) | `extensions/cratedb` | Unit tests; test server in the desktop app ([screenshots](extensions/cratedb/evidence)) | not yet | | |  |
| [SingleStore](extensions/singlestore) | `extensions/singlestore` | Unit tests; not run on a server yet | not yet | | | The SingleStore dev image could not be downloaded in the test environment |
| [Firebolt](extensions/firebolt) | `extensions/firebolt` | Unit tests; not run on a server yet | not yet | | | The Firebolt Core image could not be downloaded in the test environment |
| [Amazon Athena](extensions/athena) | `extensions/athena` | Unit tests; test server in the desktop app ([screenshots](extensions/athena/evidence)) | not yet | | | Tested against a Trino stand-in, since there is no AWS account for tests |
| [Greenplum](extensions/greenplum) | `extensions/greenplum` | Unit tests; test server in the desktop app ([screenshots](extensions/greenplum/evidence)) | not yet | | |  |
| [RisingWave](extensions/risingwave) | `extensions/risingwave` | Unit tests; test server in the desktop app ([screenshots](extensions/risingwave/evidence)) | not yet | | |  |
| [TiDB](extensions/tidb) | `extensions/tidb` | Unit tests; test server in the desktop app ([screenshots](extensions/tidb/evidence)) | not yet | | |  |
| [OceanBase](extensions/oceanbase) | `extensions/oceanbase` | Unit tests; test server in the desktop app ([screenshots](extensions/oceanbase/evidence)) | not yet | | |  |
| [Databend](extensions/databend) | `extensions/databend` | Unit tests; test server in the desktop app ([screenshots](extensions/databend/evidence)) | not yet | | |  |
| [QuestDB](extensions/questdb) | `extensions/questdb` | Unit tests; test server in the desktop app ([screenshots](extensions/questdb/evidence)) | not yet | | | dbt-questdb could not be installed for the test |
| [YDB](extensions/ydb) | `extensions/ydb` | Unit tests; test server in the desktop app ([screenshots](extensions/ydb/evidence)) | not yet | | |  |
| [SAP HANA](extensions/saphana) | `extensions/saphana` | Unit tests; test server in the desktop app ([screenshots](extensions/saphana/evidence)) | not yet | | | the dbt adapter is unverified, so dbt debug was not run |
| [MongoDB](extensions/mongodb) | `extensions/mongodb` | Unit tests; test server in the desktop app ([screenshots](extensions/mongodb/evidence)) | not yet | | | No dbt adapter exists |
| [Elasticsearch](extensions/elasticsearch) | `extensions/elasticsearch` | Unit tests; test server in the desktop app ([screenshots](extensions/elasticsearch/evidence)) | not yet | | | No dbt adapter exists |
| [Citus](extensions/citus) | `extensions/citus` | Unit tests; test server in the desktop app ([screenshots](extensions/citus/evidence)) | not yet | | |  |
| [AlloyDB Omni](extensions/alloydb) | `extensions/alloydb` | Unit tests; test server in the desktop app ([screenshots](extensions/alloydb/evidence)) | not yet | | |  |
| [Firebird](extensions/firebird) | `extensions/firebird` | Unit tests; test server in the desktop app ([screenshots](extensions/firebird/evidence)) | not yet | | |  |
| [Redis](extensions/redis) | `extensions/redis` | Unit tests; test server in the desktop app ([screenshots](extensions/redis/evidence)) | not yet | | | No dbt adapter exists |
| [Neo4j](extensions/neo4j) | `extensions/neo4j` | Unit tests; test server in the desktop app ([screenshots](extensions/neo4j/evidence)) | not yet | | | No dbt adapter exists |
| [InfluxDB](extensions/influxdb) | `extensions/influxdb` | Unit tests; test server in the desktop app ([screenshots](extensions/influxdb/evidence)) | not yet | | | No dbt adapter exists |
| [InterSystems IRIS](extensions/iris) | `extensions/iris` | Unit tests; test server in the desktop app ([screenshots](extensions/iris/evidence)) | not yet | | |  |
| [Timeplus Proton](extensions/proton) | `extensions/proton` | Unit tests; test server in the desktop app ([screenshots](extensions/proton/evidence)) | not yet | | |  |
| [Apache Flink](extensions/flink) | `extensions/flink` | Unit tests; test server in the desktop app ([screenshots](extensions/flink/evidence)) | not yet | | |  |
| [openGauss](extensions/opengauss) | `extensions/opengauss` | Unit tests; test server in the desktop app ([screenshots](extensions/opengauss/evidence)) | not yet | | |  |
| [ParadeDB](extensions/paradedb) | `extensions/paradedb` | Unit tests; test server in the desktop app ([screenshots](extensions/paradedb/evidence)) | not yet | | |  |
| [CedarDB](extensions/cedardb) | `extensions/cedardb` | Unit tests; test server in the desktop app ([screenshots](extensions/cedardb/evidence)) | not yet | | |  |
| [Supabase](extensions/supabase) | `extensions/supabase` | Unit tests; test server in the desktop app ([screenshots](extensions/supabase/evidence)) | not yet | | |  |
| [Neon](extensions/neon) | `extensions/neon` | Unit tests; test server in the desktop app ([screenshots](extensions/neon/evidence)) | not yet | | |  |
| [pg_duckdb](extensions/pgduckdb) | `extensions/pgduckdb` | Unit tests; test server in the desktop app ([screenshots](extensions/pgduckdb/evidence)) | not yet | | |  |
| [Babelfish for PostgreSQL](extensions/babelfish) | `extensions/babelfish` | Unit tests; test server in the desktop app ([screenshots](extensions/babelfish/evidence)) | not yet | | |  |
| [Cloud PostgreSQL](extensions/cloudpostgres) | `extensions/cloudpostgres` | Unit tests; test server in the desktop app ([screenshots](extensions/cloudpostgres/evidence)) | not yet | | |  |
| [Percona Server for MySQL](extensions/percona) | `extensions/percona` | Unit tests; test server in the desktop app ([screenshots](extensions/percona/evidence)) | not yet | | |  |
| [Vitess / PlanetScale](extensions/vitess) | `extensions/vitess` | Unit tests; test server in the desktop app ([screenshots](extensions/vitess/evidence)) | not yet | | | Tested on the Vitess test server in Docker |
| [PolarDB-X](extensions/polardbx) | `extensions/polardbx` | Unit tests; test server in the desktop app ([screenshots](extensions/polardbx/evidence)) | not yet | | |  |
| [MatrixOne](extensions/matrixone) | `extensions/matrixone` | Unit tests; test server in the desktop app ([screenshots](extensions/matrixone/evidence)) | not yet | | |  |
| [GreptimeDB](extensions/greptimedb) | `extensions/greptimedb` | Unit tests; test server in the desktop app ([screenshots](extensions/greptimedb/evidence)) | not yet | | | Browse and query only: dbt-mysql connects but cannot build models on GreptimeDB |
| [Cloud MySQL](extensions/cloudmysql) | `extensions/cloudmysql` | Unit tests; test server in the desktop app ([screenshots](extensions/cloudmysql/evidence)) | not yet | | | Tested against a MySQL server with TLS standing in for the cloud services |
| [OpenSearch](extensions/opensearch) | `extensions/opensearch` | Unit tests; test server in the desktop app ([screenshots](extensions/opensearch/evidence)) | not yet | | | No dbt adapter exists |
| [Apache Solr](extensions/solr) | `extensions/solr` | Unit tests; test server in the desktop app ([screenshots](extensions/solr/evidence)) | not yet | | | No dbt adapter exists |
| [ScyllaDB](extensions/scylladb) | `extensions/scylladb` | Unit tests; test server in the desktop app ([screenshots](extensions/scylladb/evidence)) | not yet | | | No maintained dbt adapter exists |
| [Amazon DynamoDB](extensions/dynamodb) | `extensions/dynamodb` | Unit tests; test server in the desktop app ([screenshots](extensions/dynamodb/evidence)) | not yet | | | No dbt adapter exists; tested on DynamoDB Local |
| [Couchbase](extensions/couchbase) | `extensions/couchbase` | Unit tests; test server in the desktop app ([screenshots](extensions/couchbase/evidence)) | not yet | | | No dbt adapter exists for Couchbase Server |
| [Azure Cosmos DB](extensions/cosmosdb) | `extensions/cosmosdb` | Unit tests; test server in the desktop app ([screenshots](extensions/cosmosdb/evidence)) | not yet | | | No maintained dbt adapter exists; tested on the Linux emulator |
| [Memgraph](extensions/memgraph) | `extensions/memgraph` | Unit tests; test server in the desktop app ([screenshots](extensions/memgraph/evidence)) | not yet | | | No dbt adapter exists; Memgraph 3.15 in Docker |
| [ArangoDB](extensions/arangodb) | `extensions/arangodb` | Unit tests; test server in the desktop app ([screenshots](extensions/arangodb/evidence)) | not yet | | | No dbt adapter exists; ArangoDB 3.12 in Docker |
| [NebulaGraph](extensions/nebulagraph) | `extensions/nebulagraph` | Unit tests; test server in the desktop app ([screenshots](extensions/nebulagraph/evidence)) | not yet | | | No dbt adapter exists; NebulaGraph 3.8 in Docker |
| [TDengine](extensions/tdengine) | `extensions/tdengine` | Unit tests; test server in the desktop app ([screenshots](extensions/tdengine/evidence)) | not yet | | | No dbt adapter exists; TDengine 3.3 OSS in Docker |
| [Apache IoTDB](extensions/iotdb) | `extensions/iotdb` | Unit tests; test server in the desktop app ([screenshots](extensions/iotdb/evidence)) | not yet | | | No dbt adapter exists; IoTDB 2.0 in Docker, tree model |
| [ksqlDB](extensions/ksqldb) | `extensions/ksqldb` | Unit tests; test server in the desktop app ([screenshots](extensions/ksqldb/evidence)) | not yet | | | No dbt adapter exists; ksqlDB 0.29 on Kafka 3.8 in Docker |
| [Apache Drill](extensions/drill) | `extensions/drill` | Unit tests; test server in the desktop app ([screenshots](extensions/drill/evidence)) | not yet | | | No maintained dbt adapter; Drill 1.22 in Docker |
| [Apache Phoenix](extensions/phoenix) | `extensions/phoenix` | Unit tests; test server in the desktop app ([screenshots](extensions/phoenix/evidence)) | not yet | | | No maintained dbt adapter; Phoenix Query Server on HBase in Docker |
| [Apache Ignite](extensions/ignite) | `extensions/ignite` | Unit tests; test server in the desktop app ([screenshots](extensions/ignite/evidence)) | not yet | | | No maintained dbt adapter; Ignite 2.x in Docker |
| [Apache Kyuubi](extensions/kyuubi) | `extensions/kyuubi` | Unit tests; test server in the desktop app ([screenshots](extensions/kyuubi/evidence)) | not yet | | | dbt debug through dbt-spark (thrift); Kyuubi with a Spark 3.5 engine in Docker |
| [H2 Database](extensions/h2) | `extensions/h2` | Unit tests; test server in the desktop app ([screenshots](extensions/h2/evidence)) | not yet | | | No dbt adapter exists; H2 2.x server in PostgreSQL mode in Docker |
| [Apache Derby](extensions/derby) | `extensions/derby` | Unit tests; test server in the desktop app ([screenshots](extensions/derby/evidence)) | not yet | | | No dbt adapter exists; Derby network server in Docker |
| [IBM Informix](extensions/informix) | `extensions/informix` | Unit tests; test server in the desktop app ([screenshots](extensions/informix/evidence)) | not yet | | | No dbt adapter exists; Informix 14.10 Developer Edition in Docker, with the IBM JDBC driver the user downloads |
| [Mimer SQL](extensions/mimersql) | `extensions/mimersql` | Unit tests; test server in the desktop app ([screenshots](extensions/mimersql/evidence)) | not yet | | | No dbt adapter exists; Mimer SQL Experience 11.0 in Docker, with the Mimer JDBC driver the user downloads |
| [CUBRID](extensions/cubrid) | `extensions/cubrid` | Unit tests; test server in the desktop app ([screenshots](extensions/cubrid/evidence)) | not yet | | | No dbt adapter exists; CUBRID 11.4 in Docker |
| [MonetDB](extensions/monetdb) | `extensions/monetdb` | Unit tests; test server in the desktop app ([screenshots](extensions/monetdb/evidence)) | not yet | | | No dbt adapter exists; MonetDB 11.55 (Dec2025-SP5) in Docker |
| [Dameng DM8](extensions/dameng) | `extensions/dameng` | Unit tests; test server in the desktop app ([screenshots](extensions/dameng/evidence)) | not yet | | | No dbt profile: dbt-dameng needs dbt Core 1.4; DM DBMS 8.1.3 in Docker (community image, trial licence) |
| [KingbaseES](extensions/kingbase) | `extensions/kingbase` | Unit tests; test server in the desktop app ([screenshots](extensions/kingbase/evidence)) | not yet | | | No dbt profile: dbt-postgres cannot read the sys_* catalog; KingbaseES V8R3 in Docker (community image, trial licence) |
| [Azure Data Explorer (Kusto)](extensions/kusto) | `extensions/kusto` | Unit tests; test server in the desktop app ([screenshots](extensions/kusto/evidence)) | not yet | | | No dbt adapter exists; Kusto emulator in Docker, query through the T-SQL subset |
| [libSQL and Turso](extensions/libsql) | `extensions/libsql` | Unit tests; test server in the desktop app ([screenshots](extensions/libsql/evidence)) | not yet | | | No dbt adapter exists; sqld 0.24.33 in Docker |
| [MindsDB](extensions/mindsdb) | `extensions/mindsdb` | Unit tests; test server in the desktop app ([screenshots](extensions/mindsdb/evidence)) | not yet | | | No dbt profile: dbt-mindsdb needs dbt Core 1.0; MindsDB 26.1 in Docker |
| [HyperSQL (HSQLDB)](extensions/hsqldb) | `extensions/hsqldb` | Unit tests; test server in the desktop app ([screenshots](extensions/hsqldb/evidence)) | not yet | | | No dbt adapter exists |
| [Apache Calcite Avatica](extensions/avatica) | `extensions/avatica` | Unit tests; test server in the desktop app ([screenshots](extensions/avatica/evidence)) | not yet | | | No dbt adapter exists; tested on the Avatica standalone server over HyperSQL |
| [Arrow Flight SQL](extensions/flightsql) | `extensions/flightsql` | Unit tests; test server in the desktop app ([screenshots](extensions/flightsql/evidence)) | not yet | | | Tested on GizmoSQL (DuckDB) with dbt-gizmosql |
| [Manticore Search](extensions/manticore) | `extensions/manticore` | Unit tests; test server in the desktop app ([screenshots](extensions/manticore/evidence)) | not yet | | | No dbt adapter exists |
| [OpenLink Virtuoso](extensions/virtuoso) | `extensions/virtuoso` | Unit tests; test server in the desktop app ([screenshots](extensions/virtuoso/evidence)) | not yet | | | No dbt adapter exists |
| [OrientDB](extensions/orientdb) | `extensions/orientdb` | Unit tests; test server in the desktop app ([screenshots](extensions/orientdb/evidence)) | not yet | | | No dbt adapter exists |
| [OpenObserve](extensions/openobserve) | `extensions/openobserve` | Unit tests; test server in the desktop app ([screenshots](extensions/openobserve/evidence)) | not yet | | | No dbt adapter exists |
| [Parseable](extensions/parseable) | `extensions/parseable` | Unit tests; test server in the desktop app ([screenshots](extensions/parseable/evidence)) | not yet | | | No dbt adapter exists |
| [Arc](extensions/arc) | `extensions/arc` | Unit tests; test server in the desktop app ([screenshots](extensions/arc/evidence)) | not yet | | | No dbt adapter exists |
| [Machbase Neo](extensions/machbase) | `extensions/machbase` | Unit tests; test server in the desktop app ([screenshots](extensions/machbase/evidence)) | not yet | | | No dbt adapter exists |
| [DolphinDB](extensions/dolphindb) | `extensions/dolphindb` | Unit tests; test server in the desktop app ([screenshots](extensions/dolphindb/evidence)) | not yet | | | No dbt adapter exists; tested on the community edition |
| [HEAVY.AI](extensions/heavyai) | `extensions/heavyai` | Unit tests; test server in the desktop app ([screenshots](extensions/heavyai/evidence)) | not yet | | | No dbt adapter exists; tested on the open-source OmniSciDB 5.10 image, since newer images are no longer published |
| [Google Cloud Datastore](extensions/datastore) | `extensions/datastore` | Unit tests; test server in the desktop app ([screenshots](extensions/datastore/evidence)) | not yet | | | No dbt adapter exists. Tested on the Datastore emulator |
| [Teiid](extensions/teiid) | `extensions/teiid` | Unit tests; test server in the desktop app ([screenshots](extensions/teiid/evidence)) | not yet | | | No dbt adapter exists |
| [Microsoft Access](extensions/msaccess) | `extensions/msaccess` | Unit tests; test server in the desktop app ([screenshots](extensions/msaccess/evidence)) | not yet | | | No dbt adapter exists. Tested on a local .accdb file |
| [Apache DataFusion](extensions/datafusion) | `extensions/datafusion` | Unit tests; test server in the desktop app ([screenshots](extensions/datafusion/evidence)) | not yet | | | No maintained dbt adapter. Runs in-process over local files |
| [Opteryx](extensions/opteryx) | `extensions/opteryx` | Unit tests; test server in the desktop app ([screenshots](extensions/opteryx/evidence)) | not yet | | | The dbt adapter only reaches the hosted service. Runs in-process over local files |
| [YashanDB](extensions/yashandb) | `extensions/yashandb` | Unit tests; test server in the desktop app ([screenshots](extensions/yashandb/evidence)) | not yet | | | No dbt adapter exists. Tested on the personal edition image |
| [GBase 8s](extensions/gbase8s) | `extensions/gbase8s` | Unit tests; test server in the desktop app ([screenshots](extensions/gbase8s/evidence)) | not yet | | | No dbt adapter exists. Tested on GBase 8s 8.8 with the driver from Maven Central (not bundled) |
| [Kognitio](extensions/kognitio) | `extensions/kognitio` | Unit tests; test server in the desktop app ([screenshots](extensions/kognitio/evidence)) | not yet | | | No dbt adapter exists. Tested on Kognitio 8.2.4 with the driver from the image (not bundled) |
| [NuoDB](extensions/nuodb) | `extensions/nuodb` | Unit tests; not run on a server yet | not yet | | | Waits on a NuoDB licence: current images start no database without one |
| [SnappyData](extensions/snappydata) | `extensions/snappydata` | Unit tests; test server in the desktop app ([screenshots](extensions/snappydata/evidence)) | not yet | | | No dbt adapter exists. Tested on SnappyData 1.0.2.1 |

## Inlet sources

| Name | Folder | How tested so far | Real account | Tester | Evidence | Notes |
|---|---|---|---|---|---|---|
| [Rosetta Inlet](inlet/core) | `inlet/core` | Unit tests; desktop app, writing into a DuckDB connection ([screenshots](inlet/core/evidence)) | not yet | | | The destination is tested on DuckDB only |
| [Inlet source: DuckDB](inlet/source-duckdb) | `inlet/source-duckdb` | Unit tests; local DuckDB file in the desktop app ([screenshots](inlet/source-duckdb/evidence)) | not yet | | | Reads with the DuckDB engine built into Studio |
| [Inlet source: PostgreSQL](inlet/source-postgres) | `inlet/source-postgres` | Unit tests; local test server (PostgreSQL 16) ([screenshots](inlet/source-postgres/evidence)) | not yet | | | Own driver since 0.2.0; app screenshots are from 0.1.0 |
| [Inlet source: MySQL](inlet/source-mysql) | `inlet/source-mysql` | Unit tests; local test server (MySQL 8.0) ([screenshots](inlet/source-mysql/evidence)) | not yet | | | Own driver since 0.2.0; app screenshots are from 0.1.0 |
| [Inlet source: SQL Server](inlet/source-sqlserver) | `inlet/source-sqlserver` | Unit tests; local test server (SQL Server 2022) ([screenshots](inlet/source-sqlserver/evidence)) | not yet | | | Own driver since 0.2.0; app screenshots are from 0.1.0 |
| [Inlet source: Oracle](inlet/source-oracle) | `inlet/source-oracle` | Unit tests; local test server (Oracle Database 23ai Free) ([screenshots](inlet/source-oracle/evidence)) | not yet | | | Own driver since 0.2.0; app screenshots are from 0.1.0 |
| [Inlet source: MongoDB](inlet/source-mongodb) | `inlet/source-mongodb` | Unit tests; local test server (MongoDB 7.0) ([screenshots](inlet/source-mongodb/evidence)) | not yet | | | Own driver since 0.2.0; app screenshots are from 0.1.0 |
| [Inlet source: SFTP files](inlet/source-sftp) | `inlet/source-sftp` | Unit tests; local test server (OpenSSH 9.6) ([screenshots](inlet/source-sftp/evidence)) | not yet | | |  |
| [Inlet source: Amazon S3](inlet/source-s3) | `inlet/source-s3` | Unit tests; local S3-compatible server ([screenshots](inlet/source-s3/evidence)) | not yet | | | Not yet run on Amazon S3 itself |
| [Inlet source: Stripe](inlet/source-stripe) | `inlet/source-stripe` | Unit tests; sample data in the API's documented shape, also in the desktop app ([screenshots](inlet/source-stripe/evidence)) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: Salesforce](inlet/source-salesforce) | `inlet/source-salesforce` | Unit tests; sample data in the API's documented shape, also in the desktop app ([screenshots](inlet/source-salesforce/evidence)) | not yet | | | Never run against the real service yet |
| [Inlet source: Google Ads](inlet/source-google-ads) | `inlet/source-google-ads` | Unit tests; sample data in the API's documented shape, also in the desktop app ([screenshots](inlet/source-google-ads/evidence)) | not yet | | | Never run against the real service yet |
| [Inlet source: Facebook Ads](inlet/source-facebook-ads) | `inlet/source-facebook-ads` | Unit tests; sample data in the API's documented shape, also in the desktop app ([screenshots](inlet/source-facebook-ads/evidence)) | not yet | | | Never run against the real service yet |
| [Inlet source: Google Analytics 4](inlet/source-google-analytics) | `inlet/source-google-analytics` | Unit tests; sample data in the API's documented shape, also in the desktop app ([screenshots](inlet/source-google-analytics/evidence)) | not yet | | | Never run against the real service yet |
| [Inlet source: HubSpot](inlet/source-hubspot) | `inlet/source-hubspot` | Unit tests; sample data in the API's documented shape, also in the desktop app ([screenshots](inlet/source-hubspot/evidence)) | not yet | | | Never run against the real service yet |
| [Inlet source: Google Sheets](inlet/source-google-sheets) | `inlet/source-google-sheets` | Unit tests; sample data in the API's documented shape, also in the desktop app ([screenshots](inlet/source-google-sheets/evidence)) | not yet | | | Never run against the real service yet |
| [Inlet source: Shopify](inlet/source-shopify) | `inlet/source-shopify` | Unit tests; sample data in the API's documented shape, also in the desktop app ([screenshots](inlet/source-shopify/evidence)) | not yet | | | Never run against the real service yet |
| [Inlet source: Zendesk Support](inlet/source-zendesk) | `inlet/source-zendesk` | Unit tests; sample data in the API's documented shape, also in the desktop app ([screenshots](inlet/source-zendesk/evidence)) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: Jira](inlet/source-jira) | `inlet/source-jira` | Unit tests; sample data in the API's documented shape, also in the desktop app ([screenshots](inlet/source-jira/evidence)) | not yet | | | Never run against the real service yet |
| [Inlet source: GitHub](inlet/source-github) | `inlet/source-github` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: Notion](inlet/source-notion) | `inlet/source-notion` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file with hooks |
| [Inlet source: Airtable](inlet/source-airtable) | `inlet/source-airtable` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: Intercom](inlet/source-intercom) | `inlet/source-intercom` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file with hooks |
| [Inlet source: Freshdesk](inlet/source-freshdesk) | `inlet/source-freshdesk` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: Pipedrive](inlet/source-pipedrive) | `inlet/source-pipedrive` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: Mailchimp](inlet/source-mailchimp) | `inlet/source-mailchimp` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: Klaviyo](inlet/source-klaviyo) | `inlet/source-klaviyo` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: Asana](inlet/source-asana) | `inlet/source-asana` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: QuickBooks Online](inlet/source-quickbooks) | `inlet/source-quickbooks` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file with a sign-in hook that keeps the newest refresh token |
| [Inlet source: Slack](inlet/source-slack) | `inlet/source-slack` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file with a hook that reads Slack's ok/error answers |
| [Inlet source: Trello](inlet/source-trello) | `inlet/source-trello` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: monday.com](inlet/source-monday) | `inlet/source-monday` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file with hooks for errors in 200 answers and items paging |
| [Inlet source: ClickUp](inlet/source-clickup) | `inlet/source-clickup` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: Linear](inlet/source-linear) | `inlet/source-linear` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file with a hook for errors in 200 answers |
| [Inlet source: Typeform](inlet/source-typeform) | `inlet/source-typeform` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: Zoom](inlet/source-zoom) | `inlet/source-zoom` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file with a hook that reads recordings a user and a month at a time |
| [Inlet source: Xero](inlet/source-xero) | `inlet/source-xero` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file with a sign-in hook that keeps the newest refresh token |
| [Inlet source: Twilio](inlet/source-twilio) | `inlet/source-twilio` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: SendGrid](inlet/source-sendgrid) | `inlet/source-sendgrid` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: PayPal](inlet/source-paypal) | `inlet/source-paypal` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: Square](inlet/source-square) | `inlet/source-square` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: WooCommerce](inlet/source-woocommerce) | `inlet/source-woocommerce` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file with a hook for the query-string sign-in |
| [Inlet source: Mixpanel](inlet/source-mixpanel) | `inlet/source-mixpanel` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file with a hook that reads the export's newline-delimited JSON |
| [Inlet source: Amplitude](inlet/source-amplitude) | `inlet/source-amplitude` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file with a read hook that unzips the event export |
| [Inlet source: LinkedIn Ads](inlet/source-linkedin-ads) | `inlet/source-linkedin-ads` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file with hooks that write and read LinkedIn's date syntax |
| [Inlet source: TikTok Ads](inlet/source-tiktok-ads) | `inlet/source-tiktok-ads` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file with read hooks for TikTok's errors inside HTTP 200 answers |
| [Inlet source: Zoho CRM](inlet/source-zoho-crm) | `inlet/source-zoho-crm` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file with a sign-in hook for Zoho's token header and errors |
| [Inlet source: GitLab](inlet/source-gitlab) | `inlet/source-gitlab` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: Confluence](inlet/source-confluence) | `inlet/source-confluence` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: Microsoft Advertising](inlet/source-microsoft-ads) | `inlet/source-microsoft-ads` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file with hooks that keep the newest refresh token and read the asynchronous zipped reports |
| [Inlet source: Snapchat Ads](inlet/source-snapchat-ads) | `inlet/source-snapchat-ads` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file with read hooks for daily stats in each ad account's time zone |
| [Inlet source: Pinterest Ads](inlet/source-pinterest-ads) | `inlet/source-pinterest-ads` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file with a sign-in hook that keeps the newest refresh token and read hooks for analytics in batches of 250 |
| [Inlet source: Google Search Console](inlet/source-google-search-console) | `inlet/source-google-search-console` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file with read hooks per property, search type and day |
| [Inlet source: YouTube Analytics](inlet/source-youtube-analytics) | `inlet/source-youtube-analytics` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file with hooks for report rows and the video list |
| [Inlet source: Braintree](inlet/source-braintree) | `inlet/source-braintree` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file with a hook for errors inside HTTP 200 answers |
| [Inlet source: Chargebee](inlet/source-chargebee) | `inlet/source-chargebee` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: Recurly](inlet/source-recurly) | `inlet/source-recurly` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: Gorgias](inlet/source-gorgias) | `inlet/source-gorgias` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file with a hook that reads Gorgias's times as UTC |
| [Inlet source: Front](inlet/source-front) | `inlet/source-front` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: BigCommerce](inlet/source-bigcommerce) | `inlet/source-bigcommerce` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: Recharge](inlet/source-recharge) | `inlet/source-recharge` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: Calendly](inlet/source-calendly) | `inlet/source-calendly` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: SurveyMonkey](inlet/source-surveymonkey) | `inlet/source-surveymonkey` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: Greenhouse](inlet/source-greenhouse) | `inlet/source-greenhouse` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: BambooHR](inlet/source-bamboohr) | `inlet/source-bamboohr` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file with a hook that turns BambooHR's changed table data, keyed by employee ID, into rows |
| [Inlet source: Harvest](inlet/source-harvest) | `inlet/source-harvest` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: Sentry](inlet/source-sentry) | `inlet/source-sentry` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: PagerDuty](inlet/source-pagerduty) | `inlet/source-pagerduty` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: Bitbucket](inlet/source-bitbucket) | `inlet/source-bitbucket` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: ActiveCampaign](inlet/source-activecampaign) | `inlet/source-activecampaign` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: Brevo](inlet/source-brevo) | `inlet/source-brevo` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: Customer.io](inlet/source-customerio) | `inlet/source-customerio` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: Iterable](inlet/source-iterable) | `inlet/source-iterable` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file with hooks that read Iterable's newline-delimited JSON export and key events that have no ID |
| [Inlet source: Help Scout](inlet/source-help-scout) | `inlet/source-help-scout` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: Close](inlet/source-close) | `inlet/source-close` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file with a hook that gathers each organization's custom fields into one JSON column |
| [Inlet source: Freshsales](inlet/source-freshsales) | `inlet/source-freshsales` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: Smartsheet](inlet/source-smartsheet) | `inlet/source-smartsheet` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file with hooks that key each row's cells by its sheet's column titles |
| [Inlet source: Wrike](inlet/source-wrike) | `inlet/source-wrike` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file with a hook that stops when a window of comments reaches Wrike's limit of 1,000 |
| [Inlet source: Okta](inlet/source-okta) | `inlet/source-okta` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: Datadog](inlet/source-datadog) | `inlet/source-datadog` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file run by the core engine |
| [Inlet source: New Relic](inlet/source-new-relic) | `inlet/source-new-relic` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file with hooks that turn NerdGraph errors inside HTTP 200 answers into errors and read its nested answers |
| [Inlet source: Auth0](inlet/source-auth0) | `inlet/source-auth0` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file with hooks for the user search limit and the log checkpoint |
| [Inlet source: Dropbox](inlet/source-dropbox) | `inlet/source-dropbox` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file with hooks for its POST list and continue calls |
| [Inlet source: Box](inlet/source-box) | `inlet/source-box` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file with hooks that walk the folder tree |
| [Inlet source: Basecamp](inlet/source-basecamp) | `inlet/source-basecamp` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file with a sign-in hook that keeps a replaced refresh token |
| [Inlet source: Miro](inlet/source-miro) | `inlet/source-miro` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file with a sign-in hook that keeps the refresh token Miro replaces on each use |
| [Inlet source: Gong](inlet/source-gong) | `inlet/source-gong` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file with read hooks that take Gong's 404 for an empty list as no records |
| [Inlet source: Outreach](inlet/source-outreach) | `inlet/source-outreach` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file with a sign-in hook that keeps the refresh token Outreach replaces on each use |
| [Inlet source: Marketo](inlet/source-marketo) | `inlet/source-marketo` | Unit tests; sample data in the API's documented shape (not yet in the desktop app) | not yet | | | Never run against the real service yet; a config file with hooks for errors inside HTTP 200 answers, its token and its bulk lead export |
