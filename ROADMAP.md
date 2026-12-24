# Rosetta Studio Extensions roadmap

Long-term plan and work schedule for this registry. Written December 16, 2026.
The same plan lives as a Google Doc in the rosetta-studio-plan folder: [Rosetta Studio Extensions roadmap](https://docs.google.com/document/d/17gWBfhqg6wQW8MYObVLV2nYoMTFJZAkF4MtEFdb_Cts/edit).

The registry is split into categories, one per kind of extension. Today there are two: **Database** (`database`, database connections in `extensions/`) and **Ingestion** (`ingestion`, Rosetta Inlet in `inlet/`). Other categories (screens, agent tools, file views, tools) get their own part of this roadmap when work on them starts.

## Database (`database`)

### How the schedule works

- Batches are worked through in order, six databases at a time. The next batch starts once the last one is approved.
- Each batch goes the same way: build, unit tests, live tests on free test databases (local Docker first, plus any free public database that needs no paid account), a check in the desktop app with screenshots, then push to `main`.
- All test connections stay saved in the desktop app.
- Free licences that a test database needs are accepted as part of the work.
- A database whose only test option is a paid or company account is parked until an account is ready.
- "browse-only" means there is no maintained dbt adapter: the extension adds the connection, the SQL editor, notebooks and the Data tree, with no dbt profile.

### Where things stand

**In Rosetta Studio core (no extension needed):** PostgreSQL, Snowflake, BigQuery, Redshift, Databricks, DuckDB, SQLite, Kinetica, Oracle, MySQL, Spanner. DuckLake and Iceberg are planned as core extensions in Studio itself.

**Already in the registry (109):**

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
| 8 | InterSystems IRIS, Timeplus Proton, Apache Flink, openGauss, ParadeDB, CedarDB |
| 9 | Supabase, Neon, pg_duckdb, Babelfish for PostgreSQL, Cloud PostgreSQL (Amazon RDS and Aurora, Google Cloud SQL, Azure) |
| 10 | Percona Server for MySQL, Vitess and PlanetScale, PolarDB-X, MatrixOne, GreptimeDB (browse and query), Cloud MySQL (Amazon RDS and Aurora, Google Cloud SQL, Azure) |
| 11 | OpenSearch, ScyllaDB, Couchbase, Amazon DynamoDB, Azure Cosmos DB for NoSQL, Apache Solr (all browse and query) |
| 12 | Memgraph, ArangoDB, NebulaGraph, TDengine, Apache IoTDB, ksqlDB (all browse and query) |
| 13 | Apache Drill, Apache Phoenix (HBase), Apache Ignite, H2, Apache Derby (browse and query), Apache Kyuubi (dbt-spark) |
| 14 | IBM Informix, Mimer SQL, CUBRID, MonetDB (all browse and query) |
| 15 | Dameng DM8, KingbaseES, Azure Data Explorer (Kusto), libSQL and Turso, MindsDB (all browse and query) |
| 17 | HyperSQL (HSQLDB), Apache Calcite Avatica, Manticore Search, OpenLink Virtuoso, OrientDB (all browse and query), Arrow Flight SQL (dbt-gizmosql) |
| 18 | OpenObserve, Parseable, Arc, Machbase Neo, DolphinDB, HEAVY.AI (all browse and query) |
| 19 | Google Cloud Datastore, Teiid, Microsoft Access, Apache DataFusion, Opteryx, YashanDB (all browse and query) |
| 20 | GBase 8s, Kognitio, SnappyData (TIBCO ComputeDB), NuoDB (all browse and query; NuoDB's live test waits on a licence) |

### Open leftovers from earlier batches

- **Teradata:** live test waits on a Teradata account.
- **Microsoft Fabric:** live test waits on a Fabric workspace and sign-in.
- **Firebolt:** not tested live yet. The Firebolt Core image could not be pulled in the cloud test machine.
- **SingleStore:** not tested live yet, for the same reason; its free developer image also comes with a free licence to accept.
- **Amazon Athena:** everything passes on the stand-in except dbt run, which needs a real AWS account (S3 staging, Glue catalog).
- **Apache Kylin:** table queries need a cube or model set up in Kylin first.
- **Azure Cosmos DB for PostgreSQL:** the batch 7 Citus extension already connects to it (its help texts name it); only a live test on Azure is missing, so it waits on an Azure account.
- **dbt for Dameng DM8, KingbaseES and MindsDB:** all three are browse and query for now. dbt-dameng needs dbt Core 1.4, dbt-mindsdb needs dbt Core 1.0, and dbt-postgres passes dbt debug on KingbaseES but dbt run stops on its `sys_*` catalog.
- **NuoDB:** built with unit tests; current NuoDB images start no storage manager or transaction engine without a licence from NuoDB, so the live test and screenshots wait on one.
- **ClickHouse public playground:** the saved connection works on Nuri's machine, but the cloud test machine's network blocks it.

### Batch schedule

| Batch | Theme | Database | dbt adapter | Free test option | Blocker or note |
|---|---|---|---|---|---|
| 16 | Needs a free sign-up or trial account | MotherDuck | dbt-duckdb | Free tier | Needs a sign-up |
| 16 | | Denodo | dbt-denodo | Denodo Express | Needs a free sign-up |
| 16 | | Yellowbrick | dbt-yellowbrick | Community Edition | Needs a sign-up |
| 16 | | Azure Synapse | dbt-synapse | Azure free credit | Needs an Azure account |
| 16 | | AWS Glue | dbt-glue | AWS free tier | Needs an AWS account |
| 16 | | Alibaba MaxCompute | dbt-maxcompute | Free trial | Needs an Alibaba Cloud account |
| 16 | | Alibaba Hologres | dbt-hologres | Free trial | Needs an Alibaba Cloud account |

Batches 8 to 15 and 17 to 20 could all be tested for free and are done. Batch 16 is parked for later: each database needs a sign-up, a cloud account or a licence, and it moves on once those accounts are ready, the same way as Teradata and Fabric. Actian Ingres and Altibase (below) wait the same way.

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
| Actian Ingres | none | The only server image needs a commercial Actian licence and key; the extension is built and waits for a licence |
| Altibase | none | The server image ships without a licence and needs a key from Altibase; the extension is built and waits for a licence |

### Totals

- In the registry: 109.
- Planned and free to test: none left (the Azure Cosmos DB for PostgreSQL live test waits on an Azure account).
- Parked for later, needs a free sign-up or trial account: 7 in batch 16.
- Parked: 16.

### Ongoing upkeep, alongside the batches

- Re-run the live tests when a new Rosetta Studio release comes out, and bump extension versions that need a fix.
- Watch the dbt v2 adapters (ADBC drivers). When one of our databases gets a v2 adapter, add it to that extension's dbt profile.
- Close the open leftovers above as accounts or images become available.

## Ingestion (`ingestion`): Rosetta Inlet

Rosetta Inlet, data ingestion (`inlet/`, category **Ingestion**, `ingestion`). Started December 21, 2026.

**Done (0.1.0):** the core (protocol, connector kit, files kit, sync engine, Studio connection destination, the Inlet screen) and the DuckDB source, tested end to end on DuckDB in the desktop app.

**Sources, in order of popularity, five at a time, then ten at a time.** Sources that need no account come first, each tested live in the cloud test machine:

- Done: PostgreSQL, MySQL (December 21); SQL Server, Oracle, MongoDB, SFTP files, Amazon S3 (the S3 source on a local S3-compatible server); Stripe, Salesforce, Google Ads, Facebook Ads, Google Analytics 4, then HubSpot, Google Sheets, Shopify, Zendesk Support, Jira (December 22; built against their public API documentation and tested on recorded responses until an account is connected); then, ten at a time on the connector engine, GitHub, Notion, Airtable, Intercom, Freshdesk, Pipedrive, Mailchimp, Klaviyo, Asana and QuickBooks Online (December 22; config files, tested on recorded responses only); then Slack, Trello, monday.com, ClickUp, Linear, Typeform, Zoom, Xero, Twilio and SendGrid (December 22; config files, tested on recorded responses only); then PayPal, Square, WooCommerce, Mixpanel, Amplitude, LinkedIn Ads, TikTok Ads, Zoho CRM, GitLab and Confluence (December 22; config files, tested on recorded responses only); then Microsoft Advertising, Snapchat Ads, Pinterest Ads, Google Search Console, YouTube Analytics, Braintree, Chargebee, Recurly, Gorgias and Front (December 22; config files, tested on recorded responses only); then BigCommerce, Recharge, Calendly, SurveyMonkey, Greenhouse, BambooHR, Harvest, Sentry, PagerDuty and Bitbucket (December 23; config files, tested on recorded responses only); then ActiveCampaign, Brevo, Customer.io, Iterable, Help Scout, Close, Freshsales, Smartsheet, Wrike and Okta (December 23; config files, tested on recorded responses only); then Datadog, New Relic, Auth0, Dropbox, Box, Basecamp, Miro, Gong, Outreach and Marketo (December 23; config files, tested on recorded responses only); then Salesloft, Apollo, Copper, Attio, Kustomer, Zoho Desk, Drift, Constant Contact, Campaign Monitor and Pendo (December 24; config files, tested on recorded responses only); then CircleCI, Azure DevOps, Todoist, Coda, Webflow, Contentful, PostHog, Plausible, Lever and Workable (December 24; config files, tested on recorded responses only); then Paddle, Adyen, Etsy, Magento (Adobe Commerce), PrestaShop, FreshBooks, Zuora, Gusto, Ramp and Brex (December 23 and 24; config files, tested on recorded responses only).
- Next, ten at a time: NetSuite, Snowflake, Amazon Ads and others, to be agreed.

**Next, to be agreed:**

- Parquet files in the files kit.
- Live tests of the destination on PostgreSQL and Snowflake, and bulk loading per database (COPY, Parquet staging) for large tables.
- Change data capture for databases that have a log (PostgreSQL logical replication, MySQL binlog), on the protocol's global state.
- An agent toolset so the assistant can set up and run Inlet connections, and a Run menu entry that syncs before `dbt build`.

## Future categories

When other kinds of extensions start, each gets its own category and section here, matching the `category` field in `package.json` and `registry.json`:

- **Database** (`database`): this plan.
- **Ingestion** (`ingestion`): Rosetta Inlet, above.
- **Screens** (`screen`)
- **Agent tools** (`agent`)
- **File views** (`file-view`)
- **Tools** (`tool`)
