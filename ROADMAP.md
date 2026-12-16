# dbt Studio Extensions roadmap

Long-term plan and work schedule for this registry. Written December 16, 2026.
The same plan lives as a Google Doc in the rosetta-studio-plan folder: [dbt Studio Extensions roadmap](https://docs.google.com/document/d/17gWBfhqg6wQW8MYObVLV2nYoMTFJZAkF4MtEFdb_Cts/edit).

The registry is split into sections, one per kind of extension. Today there is one section, **Database extensions**. Other sections (screens, agent tools, file views, tools) get their own part of this roadmap when work on them starts.

## Database extensions

### How the schedule works

- Batches are worked through in order, six databases at a time. The next batch starts once the last one is approved.
- Each batch goes the same way: build, unit tests, live tests on free test databases (local Docker first, plus any free public database that needs no paid account), a check in the desktop app with screenshots, then push to `main`.
- All test connections stay saved in the desktop app.
- Free licences that a test database needs are accepted as part of the work.
- A database whose only test option is a paid or company account is parked until an account is ready.
- "browse-only" means there is no maintained dbt adapter: the extension adds the connection, the SQL editor, notebooks and the Data tree, with no dbt profile.

### Where things stand

**In dbt Studio core (no extension needed):** PostgreSQL, Snowflake, BigQuery, Redshift, Databricks, DuckDB, SQLite, Kinetica, Oracle, MySQL, Spanner. DuckLake and Iceberg are planned as core extensions in Studio itself.

**Already in the registry (37):**

| Batch | Databases |
|---|---|
| 1 | Trino (with Starburst and Presto), SQL Server, Db2, Teradata, Microsoft Fabric |
| 2 | Apache Spark, StarRocks, Dremio, Materialize, Apache Doris, Exasol |
| 3 | Apache Hive, Apache Impala, Apache Druid, Apache Pinot, Apache Cassandra, Apache Kylin |
| 4 | ClickHouse, MariaDB, CockroachDB, YugabyteDB, TimescaleDB, Vertica |
| 5 | CrateDB, SingleStore, Firebolt, Amazon Athena, Greenplum, RisingWave |
| 6 | TiDB, QuestDB, SAP HANA, Databend, OceanBase, YDB |
| 6b | MongoDB, Elasticsearch |
| 7 | Citus, AlloyDB Omni, Firebird, Redis, Neo4j, InfluxDB |

### Open leftovers from earlier batches

- **Teradata:** live test waits on a Teradata account.
- **Microsoft Fabric:** live test waits on a Fabric workspace and sign-in.
- **Firebolt:** not tested live yet. The Firebolt Core image could not be pulled in the cloud test machine.
- **SingleStore:** not tested live yet, for the same reason; its free developer image also comes with a free licence to accept.
- **Amazon Athena:** everything passes on the stand-in except dbt run, which needs a real AWS account (S3 staging, Glue catalog).
- **Apache Kylin:** table queries need a cube or model set up in Kylin first.
- **ClickHouse public playground:** the saved connection works on Nuri's machine, but the cloud test machine's network blocks it.

### Batch schedule

| Batch | Theme | Database | dbt adapter | Free test option | Blocker or note |
|---|---|---|---|---|---|
| 8 | Strong dbt adapters, free Docker | InterSystems IRIS | dbt-iris | IRIS Community Edition Docker | Community licence to accept |
| 8 | | Timeplus Proton | dbt-timeplus | Proton Docker (open source) | |
| 8 | | Apache Flink | dbt-flink-adapter | Flink SQL Gateway Docker | Adapter last released March 2024 |
| 8 | | openGauss | dbt-opengauss | openGauss Docker | Adapter is old (2022); try dbt-gaussdbdws too |
| 8 | | ParadeDB | dbt-postgres | ParadeDB Docker | |
| 8 | | CedarDB | dbt-postgres | CedarDB Docker | Free community licence |
| 9 | Postgres-compatible | Supabase | dbt-postgres | Supabase local Docker stack | |
| 9 | | Neon | dbt-postgres | Local Postgres stand-in | Real Neon needs a free sign-up |
| 9 | | pg_duckdb | dbt-postgres | pg_duckdb Docker | |
| 9 | | Babelfish for PostgreSQL | dbt-postgres (Postgres port) | Babelfish Docker | SQL Server port browse-only |
| 9 | | Cloud Postgres (Aurora, Cloud SQL, Azure) | dbt-postgres | Local Postgres stand-in | Real clouds need accounts; IAM sign-in untested |
| 9 | | Azure Cosmos DB for PostgreSQL | dbt-postgres | Citus Docker stand-in | The batch 7 Citus extension already connects to it (help texts name it); only a live test on Azure is missing |
| 10 | MySQL-compatible | Percona Server for MySQL | dbt-mysql | Percona Docker | |
| 10 | | Vitess and PlanetScale | dbt-mysql | Vitess test server Docker | Real PlanetScale needs an account |
| 10 | | PolarDB-X | dbt-mysql | PolarDB-X Docker | |
| 10 | | MatrixOne | dbt-mysql | MatrixOne Docker | dbt support to confirm in tests |
| 10 | | GreptimeDB | dbt-mysql to try, else browse-only | GreptimeDB Docker | |
| 10 | | Cloud MySQL (Aurora, Cloud SQL, Azure) | dbt-mysql | Local MySQL stand-in | Real clouds need accounts |
| 11 | NoSQL and search | OpenSearch | browse-only | OpenSearch Docker | Builds on Elasticsearch |
| 11 | | ScyllaDB | browse-only | ScyllaDB Docker | Builds on Cassandra |
| 11 | | Couchbase | browse-only | Couchbase Community Docker | |
| 11 | | Amazon DynamoDB | browse-only | DynamoDB Local Docker | |
| 11 | | Azure Cosmos DB (NoSQL) | browse-only | Cosmos DB emulator Docker | |
| 11 | | Apache Solr | browse-only | Solr Docker | |
| 12 | Graph, time series, streams | Memgraph | browse-only | Memgraph Docker | The batch 7 Neo4j extension already passes its live tests on Memgraph 3.15 (direct bolt://) |
| 12 | | ArangoDB | browse-only | ArangoDB Docker | |
| 12 | | NebulaGraph | browse-only | NebulaGraph Docker | |
| 12 | | TDengine | browse-only | TDengine Docker | |
| 12 | | Apache IoTDB | browse-only | IoTDB Docker | |
| 12 | | ksqlDB | browse-only | ksqlDB Docker | Community licence to accept |
| 13 | Apache and Java engines | Apache Drill | browse-only | Drill Docker | |
| 13 | | Apache Phoenix (HBase) | browse-only | Phoenix and HBase Docker | |
| 13 | | Apache Ignite | browse-only | Ignite Docker | |
| 13 | | Apache Kyuubi | dbt-spark (Thrift) to try | Kyuubi Docker | |
| 13 | | H2 | browse-only | H2 server Docker | |
| 13 | | Apache Derby | browse-only | Derby network server Docker | |
| 14 | Classic enterprise, free editions | IBM Informix | browse-only | Informix Developer Edition Docker | Developer licence to accept |
| 14 | | Mimer SQL | browse-only | Mimer SQL Docker | Free developer licence |
| 14 | | CUBRID | browse-only | CUBRID Docker | |
| 14 | | Altibase | browse-only | Altibase Docker | |
| 14 | | Actian Ingres | browse-only | Ingres Community Edition | Image availability to confirm |
| 14 | | MonetDB | browse-only | MonetDB Docker | |
| 15 | Regional and niche | Dameng DM8 | dbt-dameng | DM8 Docker | Trial licence; adapter last released 2023 |
| 15 | | KingbaseES | browse-only | KingbaseES Docker | Trial licence |
| 15 | | Azure Data Explorer (Kusto) | browse-only | Kusto emulator Docker | Query language is KQL |
| 15 | | Denodo | dbt-denodo | Denodo Express | Needs a free sign-up |
| 15 | | MindsDB | dbt-mindsdb | MindsDB Docker | Adapter is old (2022) |
| 15 | | libSQL and Turso | browse-only | libSQL server Docker | Real Turso needs a free sign-up |
| 16 | Needs a free sign-up or trial account | MotherDuck | dbt-duckdb | Free tier | Needs a sign-up |
| 16 | | Yellowbrick | dbt-yellowbrick | Community Edition | Needs a sign-up |
| 16 | | Azure Synapse | dbt-synapse | Azure free credit | Needs an Azure account |
| 16 | | AWS Glue | dbt-glue | AWS free tier | Needs an AWS account |
| 16 | | Alibaba MaxCompute | dbt-maxcompute | Free trial | Needs an Alibaba Cloud account |
| 16 | | Alibaba Hologres | dbt-hologres | Free trial | Needs an Alibaba Cloud account |

Batches 8 to 15 can all be tested for free. Batch 16 waits until the accounts are ready, the same way as Teradata and Fabric.

### Parked: no free way to test

These need a paid or company account, or have no maintained adapter worth building on. Each one moves into a batch when an account or a clear need shows up.

| Database | dbt adapter | Why parked |
|---|---|---|
| Microsoft Fabric Spark | dbt-fabricspark | Needs the Fabric workspace (same as Fabric) |
| Huawei GaussDB DWS | dbt-gaussdbdws | Cloud only; openGauss in batch 8 covers the engine |
| IBM watsonx.data Presto | dbt-watsonx-presto | Paid IBM Cloud |
| IBM watsonx.data Spark | dbt-watsonx-spark | Paid IBM Cloud |
| IBM Netezza | none found | Paid only |
| Ocient | none found | Paid only |
| SQream | none found | Paid only |
| Upsolver | dbt-upsolver | Cloud only; adapter last released 2023 |
| Decodable | dbt-decodable | Cloud only; adapter last released 2024 |
| Extrica | dbt-extrica | Cloud only; adapter last released 2023 |
| Salesforce Data 360 | dbt v2 community adapter | Needs a Salesforce org |
| SAP ASE and SAP IQ | none | Needs an SAP account |
| Tinybird | none | Cloud only |
| Cloudflare D1 | none | Cloud only, HTTP API |

### Totals

- In the registry: 43.
- Planned and free to test: 48 in batches 8 to 15.
- Planned, needs a free sign-up or trial account: 6 in batch 16.
- Parked: 14.

### Ongoing upkeep, alongside the batches

- Re-run the live tests when a new dbt Studio release comes out, and bump extension versions that need a fix.
- Watch the dbt v2 adapters (ADBC drivers). When one of our databases gets a v2 adapter, add it to that extension's dbt profile.
- Close the open leftovers above as accounts or images become available.

## Future sections

When other kinds of extensions start, each gets its own section here, matching the `category` field in `registry.json`:

- **Database extensions** (`connection`): this plan.
- **Screens** (`screen`)
- **Agent tools** (`agent`)
- **File views** (`file-view`)
- **Tools** (`tool`)
