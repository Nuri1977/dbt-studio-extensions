# dbt Studio Extensions

Extensions for [Rosetta DBT Studio](https://github.com/rosettadb/dbt-studio), and the registry that lists them.

An extension adds to Studio without changing Studio's code: a database connection, a screen, a panel, tools for the AI agent. How to build one is in Studio's [extension guide](https://github.com/rosettadb/dbt-studio/blob/dev/docs/extensions/GUIDE.md).

## What is here

```
registry.json          the index: every extension, its version, tier and download
extensions/<name>/     one folder per extension (package.json + main.js / renderer.js)
  evidence/            screenshots from the desktop app that show the extension working
dist/                  the installable .zip of each released version
scripts/               validate the registry, pack an extension
CONTRIBUTING.md        how to add or update an extension
ROADMAP.md             the long-term plan, one section per kind of extension
EVIDENCE.md            the test screenshots of every extension, in one table
```

## Extensions

The registry is split into sections, one per kind of extension. Each section matches the `category` field in `registry.json`. Today there is one section, Database extensions. What comes next is in [ROADMAP.md](ROADMAP.md).

| Section | `category` |
|---|---|
| Database extensions | `connection` |
| Screens (later) | `screen` |
| Agent tools (later) | `agent` |
| File views (later) | `file-view` |
| Tools (later) | `tool` |

### Database extensions

Database connections that dbt Studio does not have built in. Planned databases and the batch order are in [ROADMAP.md](ROADMAP.md).

| Extension | Id | Tier | Adds |
|---|---|---|---|
| [Apache Cassandra](extensions/cassandra) | `dbt-studio.cassandra` | official | Apache Cassandra connections (CQL, bundled DataStax driver), with a keyspace picker, key columns in the Data tree and Rosetta JDBC URLs; no dbt profile (no maintained dbt adapter) |
| [Apache Doris](extensions/doris) | `dbt-studio.doris` | official | Apache Doris connections over the MySQL protocol, with a database picker, dbt profiles (dbt-doris) and Rosetta JDBC URLs |
| [Apache Druid](extensions/druid) | `dbt-studio.druid` | official | Apache Druid connections over the Druid SQL API, with Stop, INSERT and REPLACE as ingestion tasks and Rosetta JDBC URLs; no dbt profile (no maintained dbt adapter) |
| [Apache Hive](extensions/hive) | `dbt-studio.hive` | official | Apache Hive connections through HiveServer2 (binary or HTTP transport), with a schema picker, Stop for running queries, dbt profiles (dbt-hive) and Rosetta JDBC URLs |
| [Apache Impala](extensions/impala) | `dbt-studio.impala` | official | Apache Impala connections (HiveServer2 protocol, binary or HTTP; NOSASL, LDAP, JWT), with a schema picker, Stop for running queries, dbt profiles (dbt-impala) and Rosetta JDBC URLs |
| [Apache Kylin](extensions/kylin) | `dbt-studio.kylin` | official | Apache Kylin connections over the REST API, with a project picker, the Data tree and Rosetta JDBC URLs; no dbt profile (no maintained dbt adapter) |
| [Apache Pinot](extensions/pinot) | `dbt-studio.pinot` | official | Apache Pinot connections over the Broker and Controller REST APIs, with the multi-stage engine for joins, Stop and Rosetta JDBC URLs; no dbt profile (no maintained dbt adapter) |
| [Apache Spark](extensions/spark) | `dbt-studio.spark` | official | Apache Spark connections through the Spark Thrift Server (NONE, LDAP, NOSASL; binary or HTTP transport), with dbt profiles (dbt-spark) and Rosetta JDBC URLs |
| [ClickHouse](extensions/clickhouse) | `dbt-studio.clickhouse` | official | ClickHouse connections (Cloud, self-managed, the public playground) over the HTTP interface, with a database picker, Stop, dbt profiles (dbt-clickhouse) and Rosetta JDBC URLs |
| [CockroachDB](extensions/cockroachdb) | `dbt-studio.cockroachdb` | official | CockroachDB connections (Cloud, self-hosted, local node) with a schema picker, Stop, dbt profiles (dbt-postgres) and Rosetta JDBC URLs |
| [Dremio](extensions/dremio) | `dbt-studio.dremio` | official | Dremio Software and Dremio Cloud connections over the REST API (password or personal access token), with dbt profiles (dbt-dremio) and Rosetta Arrow Flight SQL JDBC URLs |
| [Exasol](extensions/exasol) | `dbt-studio.exasol` | official | Exasol connections over the WebSocket API (TLS with certificate fingerprint), with dbt profiles (dbt-exasol) and Rosetta JDBC URLs |
| [IBM Db2](extensions/db2) | `dbt-studio.db2` | official | IBM Db2 (LUW, z/OS) and Db2 for i connections, with dbt profiles and Rosetta JDBC URLs |
| [MariaDB](extensions/mariadb) | `dbt-studio.mariadb` | official | MariaDB connections (Server, SkySQL, Docker) with a database picker, Stop, dbt profiles (dbt-mysql, type mariadb) and Rosetta JDBC URLs |
| [Materialize](extensions/materialize) | `dbt-studio.materialize` | official | Materialize connections (Cloud, self-managed, emulator) with a cluster picker, dbt profiles (dbt-materialize) and Rosetta JDBC URLs |
| [Microsoft Fabric](extensions/fabric) | `dbt-studio.fabric` | official | Microsoft Fabric Data Warehouse connections (Entra ID sign-in in the browser with MFA, service principal, Azure CLI), with a warehouse picker, dbt profiles (dbt-fabric) and Rosetta JDBC URLs |
| [Microsoft SQL Server](extensions/sqlserver) | `dbt-studio.sqlserver` | official | SQL Server, Azure SQL Database and Managed Instance connections (SQL login, Microsoft Entra ID), with dbt profiles and Rosetta JDBC URLs |
| [StarRocks](extensions/starrocks) | `dbt-studio.starrocks` | official | StarRocks connections (default and external catalogs) with a database picker, dbt profiles (dbt-starrocks) and Rosetta JDBC URLs |
| [Teradata](extensions/teradata) | `dbt-studio.teradata` | official | Teradata Vantage connections (TD2 and LDAP sign-in), with dbt profiles (dbt-teradata) and Rosetta JDBC URLs |
| [TimescaleDB](extensions/timescaledb) | `dbt-studio.timescaledb` | official | TimescaleDB connections (Tiger Cloud, self-hosted, Docker) with hypertables and continuous aggregates in the Data tree, Stop, dbt profiles (dbt-timescaledb) and Rosetta JDBC URLs |
| [Trino, Starburst and Presto](extensions/trino) | `dbt-studio.trino` | official | Trino, Starburst Enterprise, Starburst Galaxy and Presto connections over their HTTP API (password, JWT, OAuth 2.0), with catalog and schema pickers, dbt profiles and Rosetta JDBC URLs |
| [Vertica](extensions/vertica) | `dbt-studio.vertica` | official | Vertica connections (Enterprise, Eon, Community Edition) through Vertica's own Node.js driver, with a schema picker, Stop, dbt profiles (dbt-vertica) and Rosetta JDBC URLs |
| [CrateDB](extensions/cratedb) | `dbt-studio.cratedb` | official | CrateDB connections (CrateDB Cloud, self-hosted, Docker) over the PostgreSQL wire protocol, with a schema picker, Stop (KILL by job), dbt profiles (dbt-cratedb2) and Rosetta JDBC URLs |
| [SingleStore](extensions/singlestore) | `dbt-studio.singlestore` | official | SingleStore connections (Helios, self-managed, Dev Image) over the MySQL protocol, with a database picker, Stop, dbt profiles (dbt-singlestore) and Rosetta JDBC URLs |
| [TiDB](extensions/tidb) | `dbt-studio.tidb` | official | TiDB connections (TiDB Cloud, self-managed, Docker) over the MySQL protocol, with a database picker, Stop, dbt profiles (dbt-tidb) and Rosetta JDBC URLs |
| [OceanBase](extensions/oceanbase) | `dbt-studio.oceanbase` | official | OceanBase connections (MySQL mode; Community Edition, Cloud, self-managed) over the MySQL protocol, with a database picker, Stop, dbt profiles (dbt-oceanbase) and Rosetta JDBC URLs |
| [Databend](extensions/databend) | `dbt-studio.databend` | official | Databend connections (Databend Cloud, self-hosted) over Databend's HTTP query API, with a database picker, Stop, dbt profiles (dbt-databend-cloud) and Rosetta JDBC URLs |
| [QuestDB](extensions/questdb) | `dbt-studio.questdb` | official | QuestDB connections (open source, Enterprise, Docker) over the PostgreSQL wire protocol, with QuestDB type names and the designated timestamp in the Data tree, Stop, dbt profiles (dbt-questdb, unverified) and Rosetta JDBC URLs |
| [YDB](extensions/ydb) | `dbt-studio.ydb` | official | YDB connections over gRPC (anonymous, user and password, or token; TLS), with a folder picker, Stop, dbt profiles (dbt-ydb) and Rosetta JDBC URLs |
| [SAP HANA](extensions/saphana) | `dbt-studio.saphana` | official | SAP HANA connections (HANA Cloud, HANA 2.0, HANA Express) through SAP's hdb driver, with a schema picker, Stop, dbt profiles (dbt-saphanacloud, unverified) and Rosetta JDBC URLs |
| [MongoDB](extensions/mongodb) | `dbt-studio.mongodb` | official | MongoDB and Atlas connections (bundled official driver), mongosh-style commands with Stop, a database picker and collections with sampled fields in the Data tree; no dbt profile (no dbt adapter) |
| [Elasticsearch](extensions/elasticsearch) | `dbt-studio.elasticsearch` | official | Elasticsearch connections (self-managed, Elastic Cloud, Docker) over the REST API, with Elasticsearch SQL and Kibana Dev Tools requests in the SQL Editor, indices, aliases and data streams in the Data tree, Stop, and Rosetta JDBC URLs (no dbt adapter) |
| [Firebolt](extensions/firebolt) | `dbt-studio.firebolt` | official | Firebolt connections (Firebolt Core, free and self-hosted, or Firebolt Cloud with a service account) over Firebolt's HTTP API, with database picker, Stop, dbt profiles (dbt-firebolt) and Rosetta JDBC URLs |
| [Amazon Athena](extensions/athena) | `dbt-studio.athena` | official | Athena connections over the Athena API (Signature V4, no AWS SDK), with access keys, an AWS profile or the environment, catalog and database pickers, Stop, dbt profiles (dbt-athena-community) and Rosetta JDBC URLs |
| [Greenplum](extensions/greenplum) | `dbt-studio.greenplum` | official | Greenplum connections (Greenplum 6/7, Apache Cloudberry, Docker) over the PostgreSQL protocol, with a schema picker, Stop, dbt profiles (dbt-greenplum) and Rosetta JDBC URLs |
| [RisingWave](extensions/risingwave) | `dbt-studio.risingwave` | official | RisingWave connections (RisingWave Cloud, self-hosted, Docker) over the PostgreSQL protocol, with materialized views in the Data tree, a schema picker, Stop, dbt profiles (dbt-risingwave) and Rosetta JDBC URLs |
| [YugabyteDB](extensions/yugabytedb) | `dbt-studio.yugabytedb` | official | YugabyteDB (YSQL) connections (Aeon, self-managed, Docker) with a schema picker, Stop, dbt profiles (dbt-postgres) and Rosetta JDBC URLs |
| [Citus](extensions/citus) | `dbt-studio.citus` | official | Citus (distributed PostgreSQL: self-managed, Azure Cosmos DB for PostgreSQL, Docker) connections with a schema picker, distributed and reference tables in the Data tree, Stop, dbt profiles (dbt-postgres) and Rosetta JDBC URLs |
| [AlloyDB Omni](extensions/alloydb) | `dbt-studio.alloydb` | official | AlloyDB Omni and AlloyDB for PostgreSQL on Google Cloud (public IP or Auth Proxy) connections with a schema picker, vector columns in the Data tree, Stop, dbt profiles (dbt-postgres) and Rosetta JDBC URLs |
| [Firebird](extensions/firebird) | `dbt-studio.firebird` | official | Firebird 3/4/5 connections through the bundled pure-JavaScript node-firebird driver (no client library), with tables, views and keys in the Data tree, Stop (op_cancel), dbt profiles (dbt-firebird) and Rosetta JDBC URLs (Jaybird) |
| [Redis](extensions/redis) | `dbt-studio.redis` | official | Redis, Valkey, Redis Cloud, ElastiCache and MemoryDB connections (bundled node-redis client), redis-cli commands with Stop, a database picker and keys grouped by prefix in the Data tree; no dbt profile (no dbt adapter) |
| [Neo4j](extensions/neo4j) | `dbt-studio.neo4j` | official | Neo4j, AuraDB and Memgraph connections over Bolt (bundled official driver), Cypher with Stop, a database picker, and node labels and relationship types with typed properties and counts in the Data tree; no dbt profile (no dbt adapter) |
| [InfluxDB](extensions/influxdb) | `dbt-studio.influxdb` | official | InfluxDB time-series connections over the HTTP API (no driver): InfluxDB 3 Core / Enterprise with SQL and InfluxQL, InfluxDB 1.x, 2.x and Cloud with InfluxQL (v1 API), a database picker, measurements with tags, fields and time in the Data tree, and Stop; browse and query only (no dbt adapter, no Rosetta JDBC) |
| [InterSystems IRIS](extensions/iris) | `dbt-studio.iris` | official | InterSystems IRIS (IRIS, IRIS for Health, Community Edition) connections over the superserver with a built-in pure-JavaScript xDBC client, namespace and schema pickers, Stop, dbt profiles (dbt-iris) and Rosetta JDBC URLs |
| [Timeplus Proton](extensions/proton) | `dbt-studio.proton` | official | Timeplus Proton (open source streaming SQL) connections over the HTTP port: historical queries on streams, a time window for streaming queries, Stop on the server, a database picker, dbt profiles (dbt-timeplus) and Rosetta JDBC URLs |
| [Apache Flink](extensions/flink) | `dbt-studio.flink` | official | Apache Flink SQL connections through the Flink SQL Gateway REST API (no driver), with catalog and database pickers, batch sessions by default or streaming with a row and time limit, session init SQL for tables in the in-memory catalog, catalogs, databases, tables, views and columns in the Data tree, Stop (cancels the Flink job), dbt profiles (dbt-flink-adapter) and Rosetta JDBC URLs |
| [openGauss](extensions/opengauss) | `dbt-studio.opengauss` | official | openGauss (self-managed, Docker) connections with its SHA256, SM3 and MD5_SHA256 logins built into the bundled driver, a schema picker, column-store and partitioned tables in the Data tree, Stop, dbt profiles (dbt-postgres) and Rosetta JDBC URLs |
| [ParadeDB](extensions/paradedb) | `dbt-studio.paradedb` | official | ParadeDB (PostgreSQL with pg_search BM25 full-text search: Docker or self-managed) connections with a schema picker, BM25 search indexes and tokenizers in the Data tree, Stop, dbt profiles (dbt-postgres) and Rosetta JDBC URLs |
| [CedarDB](extensions/cedardb) | `dbt-studio.cedardb` | official | CedarDB (PostgreSQL-compatible HTAP database: Docker Community edition or self-managed) connections with a schema picker, vector sizes in the Data tree, Stop, dbt profiles (dbt-postgres, with a macro that lets table models be rebuilt on CedarDB) and Rosetta JDBC URLs |
| [Supabase](extensions/supabase) | `dbt-studio.supabase` | official | Supabase (the PostgreSQL of a hosted or self-hosted project, or the `supabase/postgres` image) connections from a pasted connection string, with direct, session-pooler and transaction-pooler modes, Supabase's system schemas hidden, Row Level Security and `security_invoker` marked in the Data tree, Stop, dbt profiles (dbt-postgres) and Rosetta JDBC URLs |
| [Neon](extensions/neon) | `dbt-studio.neon` | official | Neon (serverless PostgreSQL) connections: connection-string paste, direct or pooled (-pooler) endpoint, TLS with SNI or the endpoint-id option, a retry while a suspended compute wakes, an optional branch picker through the Neon API, Stop, dbt profiles (dbt-postgres, direct host) and Rosetta JDBC URLs |
| [pg_duckdb](extensions/pgduckdb) | `dbt-studio.pgduckdb` | official | pg_duckdb (PostgreSQL with the DuckDB engine inside: Docker or self-managed) connections with a "Run queries with DuckDB" option, a pg_duckdb check, a schema picker, DuckDB tables and types in the Data tree, hints for common pg_duckdb errors, Stop (DuckDB queries too), dbt profiles (dbt-postgres) and Rosetta JDBC URLs |
| [Babelfish for PostgreSQL](extensions/babelfish) | `dbt-studio.babelfish` | official | Babelfish for PostgreSQL (Docker, self-built, Aurora) connections on both ports: T-SQL over TDS for the SQL Editor and Notebooks, PostgreSQL for dbt (dbt-postgres) and `-- babelfish: postgres` queries; database and schema pickers with the T-SQL to PostgreSQL schema map, tables made on the PostgreSQL port in the Data tree, hints for unsupported T-SQL, Stop that ends the statement in the server, Rosetta JDBC URLs |
| [Cloud PostgreSQL](extensions/cloudpostgres) | `dbt-studio.cloudpostgres` | official | Managed PostgreSQL (Amazon RDS / Aurora, Google Cloud SQL, Azure Flexible Server) connections with provider TLS defaults (Amazon RDS CA bundle included, verify-full / verify-ca with a CA file), AWS IAM, Google IAM and Entra token sign-in, a server check (TLS, service, read-only replica), Stop, dbt profiles (dbt-postgres) and Rosetta JDBC URLs |
| [Percona Server for MySQL](extensions/percona) | `dbt-studio.percona` | official | Percona Server connections (self-managed, Docker, Percona Operator) with a database picker, a Check server button (thread pool, user statistics, audit log, data masking, keyring, MyRocks), MyRocks, encrypted and compressed columns marked in the Data tree, Stop, dbt profiles (dbt-mysql, type mysql) and Rosetta JDBC URLs |
| [Vitess / PlanetScale](extensions/vitess) | `dbt-studio.vitess` | official | Vitess (vtgate) and PlanetScale connections over the MySQL protocol, with keyspaces and vindexes in the Data tree, a shard and tablet view, tablet type, OLTP/OLAP workload, query timeout, Stop, dbt profiles (dbt-mysql plus Vitess macros for sharded keyspaces) and Rosetta JDBC URLs |
| [PolarDB-X](extensions/polardbx) | `dbt-studio.polardbx` | official | PolarDB-X connections (open-source Docker or Kubernetes, managed) over the MySQL protocol, with a database picker that shows AUTO / DRDS mode, a Check server button (versions, compute and storage nodes), partitioned, broadcast and single tables, partition keys, table groups and global indexes in the Data tree, Stop, dbt profiles (dbt-mysql plus PolarDB-X fix macros) and Rosetta JDBC URLs |
| [MatrixOne](extensions/matrixone) | `dbt-studio.matrixone` | official | MatrixOne connections (MatrixOne Cloud, self-managed, Docker) over the MySQL protocol, with account:user:role sign-in, a Check account button, vector columns and external tables in the Data tree, a database picker, Stop, dbt profiles (dbt-mysql plus two MatrixOne macros) and Rosetta JDBC URLs |
| [GreptimeDB](extensions/greptimedb) | `dbt-studio.greptimedb` | official | GreptimeDB time-series connections over the MySQL protocol (bundled mysql2): SQL, range queries (`RANGE` / `ALIGN`) and PromQL through `TQL EVAL`, Stop through the process list, a database picker, and the time index and tags marked in the Data tree; browse and query only (dbt-mysql cannot build models on GreptimeDB, no Rosetta JDBC) |
| [Cloud MySQL](extensions/cloudmysql) | `dbt-studio.cloudmysql` | official | Adds managed MySQL in the cloud (Amazon RDS for MySQL and Aurora MySQL, Google Cloud SQL for MySQL, Azure Database for MySQL Flexible Server) as a database connection: provider TLS defaults with the Amazon RDS CA bundle included, VERIFY_IDENTITY or VERIFY_CA with your own CA file, sign-in with AWS IAM, Google IAM or Microsoft Entra tokens (sent over TLS with the mysql_clear_password plugin), a server check (TLS, service, read-only replica, sign-in plugin), Stop for running queries, dbt profiles (dbt-mysql) and Rosetta JDBC URLs. |
| [OpenSearch](extensions/opensearch) | `dbt-studio.opensearch` | official | OpenSearch connections (self-managed, Docker, managed domains with a user and password) over the REST API, with OpenSearch SQL, PPL and Dev Tools requests in the SQL Editor, EXPLAIN, indices, aliases and data streams in the Data tree, Stop (tasks API), and Rosetta JDBC URLs (no dbt adapter) |
| [Apache Solr](extensions/solr) | `dbt-studio.solr` | official | Apache Solr connections (SolrCloud or standalone, with or without basic auth) over the HTTP API, with Solr SQL and requests such as /select and the JSON Facet API in the SQL Editor, collections and their fields in the Data tree, Stop, and Rosetta JDBC URLs (no dbt adapter) |
| [ScyllaDB](extensions/scylladb) | `dbt-studio.scylladb` | official | ScyllaDB connections (CQL, bundled DataStax driver; self-managed, ScyllaDB Cloud, Docker), with server info (version, shards per node, tablets), a keyspace picker, tables, materialized views and secondary indexes in the Data tree, optional TLS and sign-in, Stop and Rosetta JDBC URLs; no dbt profile (no maintained dbt adapter) |
| [Amazon DynamoDB](extensions/dynamodb) | `dbt-studio.dynamodb` | official | Amazon DynamoDB connections (AWS regions, DynamoDB Local) over the JSON API with Signature V4 and no SDK, with PartiQL queries (paging, row cap), key schemas, GSIs and LSIs in the Data tree, and Stop; tested on DynamoDB Local only (no dbt adapter) |
| [Couchbase](extensions/couchbase) | `dbt-studio.couchbase` | official | Couchbase Server connections (self-managed, Docker) over the REST APIs, with SQL++ (N1QL) through the Query service, bucket and scope pickers, Stop, and buckets, scopes and collections in the Data tree with fields inferred by INFER (no dbt adapter) |
| [Azure Cosmos DB](extensions/cosmosdb) | `dbt-studio.cosmosdb` | official | Azure Cosmos DB for NoSQL connections (Azure account or the Linux emulator) over the REST API with master-key signing (no SDK), with Cosmos DB SQL and continuation paging, a database picker, Stop, and databases and containers in the Data tree with the partition key and sampled properties (no dbt adapter) |
| [Memgraph](extensions/memgraph) | `dbt-studio.memgraph` | official | Memgraph connections over Bolt (bundled official Neo4j driver), Memgraph's Cypher with Stop (`TERMINATE TRANSACTIONS`), Test Connection and a Server info line with version and storage mode, and node labels, edge types, indexes, constraints, triggers and streams in the Data tree; no dbt profile (no dbt adapter) |
| [ArangoDB](extensions/arangodb) | `dbt-studio.arangodb` | official | ArangoDB connections over its HTTP API (no driver), AQL with paged cursors and Stop (kills the query on the server), Test Connection and a Server info line, and document collections, edge collections (`_from`/`_to` marked), views and named graphs in the Data tree; no dbt profile (no dbt adapter) |
| [NebulaGraph](extensions/nebulagraph) | `dbt-studio.nebulagraph` | official | NebulaGraph 3.x connections to the graph service over Thrift (client built in, no driver to install), nGQL and openCypher MATCH with Stop (KILL QUERY), a space picker, and spaces, tags and edge types with typed properties, keys and indexes in the Data tree; no dbt profile (no dbt adapter) |
| [TDengine](extensions/tdengine) | `dbt-studio.tdengine` | official | TDengine 3.x connections (OSS or Cloud) through taosAdapter's REST API (no driver to install), TDengine SQL with typed results and Stop (KILL QUERY), a database picker, and databases, super tables with their tags and tables in the Data tree; no dbt profile (no dbt adapter) |
| [Apache IoTDB](extensions/iotdb) | `dbt-studio.iotdb` | official | Apache IoTDB time-series connections over the REST service (no driver): IoTDB SQL on the tree model (REST API v2) or the table model of IoTDB 2.x, a database picker, devices with their timeseries (or tables with time, tag, attribute and field columns) in the Data tree, times as ISO text, and Stop (KILL QUERY); browse and query only (no dbt adapter, no Rosetta JDBC) |
| [ksqlDB](extensions/ksqldb) | `dbt-studio.ksqldb` | official | ksqlDB connections over the REST API (no driver): ksqlDB SQL pull queries, push queries (`EMIT CHANGES`) ended after a row or time limit with `/close-query` over HTTP/2, `PRINT` for topics, streams, tables (key columns marked) and Kafka topics in the Data tree, and Stop; browse and query only (no dbt adapter, no Rosetta JDBC) |
| [Apache Drill](extensions/drill) | `dbt-studio.drill` | official | Apache Drill connections (embedded or distributed Drillbits, Docker; no sign-in, web login or HTTP basic) over the REST API, with Drill SQL in the SQL Editor, storage plugin schemas, views and workspace files in the Data tree, a default schema picker, Stop, and Rosetta JDBC URLs (no dbt adapter) |
| [Apache Phoenix](extensions/phoenix) | `dbt-studio.phoenix` | official | Apache Phoenix (SQL on HBase) connections through the Phoenix Query Server, Avatica JSON over HTTP (no driver; optional user and password, HTTPS), Phoenix SQL with `UPSERT`, frame paging and a row cap, Stop (closes the statement and connection on the server), a schema list with the server version, schemas, tables, views and their columns (primary keys marked) in the Data tree, and Rosetta JDBC URLs (no dbt adapter) |
| [Apache Ignite](extensions/ignite) | `dbt-studio.ignite` | official | Apache Ignite 2.x connections over the thin client binary protocol (written in the extension, no driver; optional user and password, TLS), Ignite SQL with cursor paging and a row cap, Stop (`KILL QUERY` through `SYS.SQL_QUERIES`), schema and cache pickers, SQL tables and their columns (primary keys marked) in the Data tree, and Rosetta JDBC URLs (no dbt adapter) |
| [Apache Kyuubi](extensions/kyuubi) | `dbt-studio.kyuubi` | official | Apache Kyuubi connections (the Spark SQL engine; binary or HTTP Thrift, user name, password or No SASL sign-in, TLS) with Spark SQL in the SQL Editor, databases, tables and views in the Data tree, a schema picker, engine settings per connection, Stop, dbt profiles (dbt-spark, thrift) and Rosetta JDBC URLs |
| [H2 Database](extensions/h2) | `dbt-studio.h2` | official | H2 Database 2.x server connections through H2's PostgreSQL-compatible server (bundled node-postgres, no Java needed), H2 SQL with Stop (cancel request, then CANCEL_SESSION), a schema picker, and schemas, tables, views and columns with keys in the Data tree; no dbt profile (no dbt adapter) |
| [Apache Derby](extensions/derby) | `dbt-studio.derby` | official | Apache Derby network server connections through a small bundled Java helper with Derby's JDBC client (needs Java 11+ on the machine), Derby SQL with Stop (ends the helper; Derby's client has no cancel) and an optional query timeout, a schema picker, and schemas, tables, views and columns with keys in the Data tree; no dbt profile (no dbt adapter) |
| [IBM Informix](extensions/informix) | `dbt-studio.informix` | official | IBM Informix connections (SQLI listener) through a small bundled Java helper with the IBM Informix JDBC driver you download (not bundled: its licence does not clearly allow it; needs Java 11+ on the machine), Informix SQL with Stop (ends the helper's connection, and the server ends the statement) and an optional query timeout, a database picker, and owners, tables, views, synonyms and columns with keys in the Data tree; no dbt profile (no dbt adapter) |
| [Mimer SQL](extensions/mimersql) | `dbt-studio.mimersql` | official | Mimer SQL connections through a small bundled Java helper with Mimer's JDBC driver, which the user downloads (its licence does not allow bundling; needs Java 11+ on the machine), Mimer SQL with Stop (cancels on the server) and an optional query timeout, a schema picker, and schemas, tables, views and columns with keys in the Data tree; no dbt profile (no dbt adapter) |
| [CUBRID](extensions/cubrid) | `dbt-studio.cubrid` | official | CUBRID connections through the broker with the CAS protocol written in the extension (no driver, no Java), CUBRID SQL with fetch batches and a row cap, Stop (the broker cancels the running statement) and an optional query timeout, an owner picker, and tables, views and columns with keys and `AUTO_INCREMENT` in the Data tree; no dbt profile (no dbt adapter) |
| [MonetDB](extensions/monetdb) | `dbt-studio.monetdb` | official | MonetDB connections over the MAPI protocol written in the extension (no driver; monetdbd's proxy sign-in and redirects), MonetDB SQL with `Xexport` paging and a row cap, Stop (`sys.stop` through `sys.queue()`) and an optional query timeout, a schema picker, and schemas, tables, views and columns with keys and `AUTO_INCREMENT` in the Data tree; no dbt profile (no dbt adapter) |
| [Dameng DM8](extensions/dameng) | `dbt-studio.dameng` | official | Dameng DM8 connections through a small bundled Java helper with the Dameng JDBC driver the user points to (`DmJdbcDriver18.jar` from a DM8 installation or Maven Central; not bundled: its licence is unclear; needs Java 11+ on the machine), DM SQL with PL/SQL blocks, Stop (cancels on the server) and an optional query timeout, a schema picker, and schemas, tables, views, synonyms and columns with keys and identity columns in the Data tree; no dbt profile (`dbt-dameng` needs dbt Core 1.4) |
| [KingbaseES](extensions/kingbase) | `dbt-studio.kingbase` | official | KingbaseES connections over its PostgreSQL wire protocol with the bundled `pg` driver (nothing to install), KingbaseES SQL with upper-case folding, English server messages, Stop (`SYS_CANCEL_BACKEND`), a schema picker, and tables, views and columns with keys and serial columns from the `sys_*` catalog in the Data tree; no dbt profile (`dbt-postgres` cannot read the `sys_*` catalog) |
| [Azure Data Explorer (Kusto)](extensions/kusto) | `dbt-studio.kusto` | official | Azure Data Explorer (Kusto) connections, a cluster in Azure or the Kusto emulator, over the Kusto REST API (no driver): KQL, Kusto's T-SQL subset (the Data tree menu's `SELECT TOP` runs) and management commands, a 10,000-row cap with `truncationmaxrecords`, Stop (`.cancel query` by client request id) and an optional query timeout, a database picker, sign-in with an access token, an app registration or the Azure CLI, and databases, tables, external tables, materialized views and functions in the Data tree; no dbt profile (no dbt adapter) |
| [libSQL and Turso](extensions/libsql) | `dbt-studio.libsql` | official | libSQL connections, a Turso database or a self-hosted libSQL server (`sqld`), over Hrana over HTTP (no driver): SQLite SQL with several statements in one batch (the failing one named, a write's `rows_affected`), a 10,000-row cap read through a LIMIT, Stop (drops the request; the server rolls the statement back), an auth token for Turso or a `sqld` with JWT keys, a table picker with the server version, and tables and views with keys and foreign keys in the Data tree; no dbt profile (no dbt adapter) |
| [MindsDB](extensions/mindsdb) | `dbt-studio.mindsdb` | official | MindsDB connections (Docker, pip, self-hosted) over its MySQL API, with MindsDB SQL, projects and data integrations (tables, views, models, agents, knowledge bases) in the Data tree, a database picker, Stop, and Rosetta JDBC URLs (no dbt adapter works with current dbt Core) |
| [HyperSQL (HSQLDB)](extensions/hsqldb) | `dbt-studio.hsqldb` | official | HyperSQL 2.x server connections over the HSQL protocol or HTTP, optionally with TLS, through a small bundled Java helper with HyperSQL's JDBC driver (needs Java 11+), Stop, an optional query timeout, a schema picker, and schemas, tables, views and columns with keys in the Data tree; no dbt profile (no dbt adapter) |
| [Apache Calcite Avatica](extensions/avatica) | `dbt-studio.avatica` | official | Connections to any Avatica server over HTTP, in JSON or Protobuf (no driver), with HTTP Basic or Digest sign-in, HTTPS, a schema filter, and schemas, tables, views and columns in the Data tree; no dbt profile (no maintained dbt adapter) |
| [Arrow Flight SQL](extensions/flightsql) | `dbt-studio.flightsql` | official | Arrow Flight SQL server connections (gRPC, bundled client, nothing to install), with TLS, user and password or token sign-in, catalog and schema pickers, Stop, Arrow results, and dbt profiles (dbt-gizmosql) for GizmoSQL servers |
| [Manticore Search](extensions/manticore) | `dbt-studio.manticore` | official | Manticore Search connections over its MySQL protocol (bundled driver), with full-text `MATCH`, `WEIGHT()`, `HIGHLIGHT()` and facets in the SQL editor, and real-time, percolate and distributed tables in the Data tree; no dbt profile (no dbt adapter) |
| [OpenLink Virtuoso](extensions/virtuoso) | `dbt-studio.virtuoso` | official | Virtuoso connections through a small bundled Java helper with OpenLink's JDBC driver (needs Java 11+), Virtuoso SQL and SPARQL in the SQL editor, Stop, a catalog picker, and owners, tables, views and columns with keys in the Data tree; no dbt profile (no dbt adapter) |
| [OrientDB](extensions/orientdb) | `dbt-studio.orientdb` | official | OrientDB connections over its HTTP REST API (nothing to install), OrientDB SQL and MATCH, a database picker, and vertex, edge and document classes with their properties in the Data tree; no dbt profile (no dbt adapter) |
| [OpenObserve](extensions/openobserve) | `dbt-studio.openobserve` | official | OpenObserve connections over its HTTP API (no driver), SQL on logs, metrics and traces streams over a chosen time window, an organization picker, and streams with their fields in the Data tree; no dbt profile (no dbt adapter) |
| [Parseable](extensions/parseable) | `dbt-studio.parseable` | official | Parseable connections over its HTTP API (no driver), SQL on log streams over a chosen time window, and log streams with their fields in the Data tree; no dbt profile (no dbt adapter) |
| [Arc](extensions/arc) | `dbt-studio.arc` | official | Arc time-series database connections over its HTTP API with an API token (no driver), DuckDB SQL, a database picker, and measurements with their columns in the Data tree; no dbt profile (no dbt adapter) |
| [Machbase Neo](extensions/machbase) | `dbt-studio.machbase` | official | Machbase Neo connections over its HTTP API (no driver), with user and password or API token sign-in, a time zone, Machbase SQL, and tag, log, lookup and volatile tables with their columns in the Data tree; no dbt profile (no dbt adapter) |
| [DolphinDB](extensions/dolphindb) | `dbt-studio.dolphindb` | official | DolphinDB connections through a small bundled Java helper with DolphinDB's Java API (needs Java 11+), DolphinDB script and SQL, Stop (cancels the job on the server), and DFS databases, tables and shared tables in the Data tree; no dbt profile (no dbt adapter) |
| [HEAVY.AI](extensions/heavyai) | `dbt-studio.heavyai` | official | HEAVY.AI (HeavyDB and OmniSciDB) connections over the HTTP port with HeavyDB's Thrift API (bundled client, nothing to install), HeavyDB SQL, Stop, a database picker, and tables and views with their columns in the Data tree; no dbt profile (no dbt adapter) |

The full list, with versions and download links, is [`registry.json`](registry.json).

### Test evidence

Each database extension was tested in the dbt Studio desktop app against a real database. Its `evidence/` folder has up to four screenshots: the connection test passing, the SQL Editor with the schema and a successful SELECT, the same SELECT in a Notebook, and `dbt debug` passing where the database has a dbt adapter. [EVIDENCE.md](EVIDENCE.md) links every screenshot in one table.

## Installing an extension

1. Download the extension's `.zip` from `dist/` (or the `download` link in `registry.json`).
2. In Studio, open **Settings → Extensions** and choose **Install from file**.
3. Switch it on. Some extensions say in their README what else to install (a dbt adapter, a driver).

An extension runs with the same access as Studio itself. Install only what you trust.

## Tiers

- **official**: built or adopted by the Studio core team, reviewed and kept working with new Studio releases.
- **community**: contributed by others and reviewed by the core team before it is listed. Maintained by its author.

## The registry file

`registry.json` has one entry per extension:

```json
{
  "id": "dbt-studio.db2",
  "name": "db2",
  "displayName": "IBM Db2",
  "description": "...",
  "version": "0.1.0",
  "tier": "official",
  "category": "connection",
  "path": "extensions/db2",
  "download": "dist/dbt-studio.db2-0.1.0.zip",
  "studio": ">=1.8.1",
  "author": "...",
  "repository": "https://github.com/..."
}
```

`id`, `version`, `displayName` and `studio` must match the extension's `package.json` (`publisher.name`, `version`, `displayName`, `engines.rosettaStudio`). `npm run validate` checks this, and CI runs it on every pull request.

## Commands

```
npm run validate        check registry.json against every extension's package.json
npm run pack -- db2     build dist/<id>-<version>.zip from extensions/db2
npm test                run every extension's tests
```
