<img src="core/assets/inlet-mark.svg" alt="Rosetta Inlet" width="72">

# Rosetta Inlet

Data ingestion for Rosetta Studio. An **Inlet connection** reads data from a **source** (a database file, an API, a SaaS app) and writes it as tables into one of your **Studio connections**, where dbt picks it up. Each connection syncs the streams you pick, full refresh or incremental, when you press **Sync now** or on a schedule.

This folder is the registry's section for Inlet, next to the database extensions in [`extensions/`](../extensions). Its category is **Ingestion** (`ingestion` in each `package.json` and in `registry.json`); the database extensions are **Database** (`database`).

<!-- inlet-list start: built by `npm run lists` from each inlet/<folder>/listing.json; edit those, not this table -->
| Extension | Id | Folder | What it is |
|---|---|---|---|
| [Rosetta Inlet](core) | `rosetta-studio.inlet` | `inlet/core` | The core: the protocol, the connector kit, the sync engine, the Studio connection destination and the Inlet screen |
| [Inlet source: 15Five](source-15five) | `rosetta-studio.inlet-source-15five` | `inlet/source-15five` | Reads the users, groups, check-ins, High Fives and objectives of a 15Five company (a config file) |
| [Inlet source: ActiveCampaign](source-activecampaign) | `rosetta-studio.inlet-source-activecampaign` | `inlet/source-activecampaign` | Reads contacts, list subscriptions, deals, pipelines, deal stages, accounts, lists, tags, campaigns, automations and users of an ActiveCampaign account (a config file) |
| [Inlet source: Acuity Scheduling](source-acuity) | `rosetta-studio.inlet-source-acuity` | `inlet/source-acuity` | Acuity Scheduling appointments, calendars, appointment types and intake forms (a config file) |
| [Inlet source: Adyen](source-adyen) | `rosetta-studio.inlet-source-adyen` | `inlet/source-adyen` | Reads company and merchant accounts, stores, payment terminals and terminal actions, webhooks, payment method settings, users and API credentials of an Adyen account and, for a balance platform, its transactions and transfers. Adyen's APIs do not list payments (a config file) |
| [Inlet source: AfterShip](source-aftership) | `rosetta-studio.inlet-source-aftership` | `inlet/source-aftership` | Reads the trackings, checkpoints and couriers of an AfterShip account (a config file) |
| [Inlet source: Aha!](source-aha) | `rosetta-studio.inlet-source-aha` | `inlet/source-aha` | Aha! features, ideas, releases and workspaces (a config file) |
| [Inlet source: Airbrake](source-airbrake) | `rosetta-studio.inlet-source-airbrake` | `inlet/source-airbrake` | Airbrake projects, error groups with their notices, and deploys (a config file) |
| [Inlet source: Aircall](source-aircall) | `rosetta-studio.inlet-source-aircall` | `inlet/source-aircall` | Reads the calls, users, numbers, teams, contacts and tags of an Aircall account (a config file) |
| [Inlet source: Airtable](source-airtable) | `rosetta-studio.inlet-source-airtable` | `inlet/source-airtable` | Reads bases, tables with their fields, and the records of every table from Airtable (a config file) |
| [Inlet source: Algolia](source-algolia) | `rosetta-studio.inlet-source-algolia` | `inlet/source-algolia` | Reads the indices, daily search counts, top searches and API logs of an Algolia application, and the records of one index (a config file) |
| [Inlet source: Amazon S3](source-s3) | `rosetta-studio.inlet-source-s3` | `inlet/source-s3` | Reads CSV and JSON files from an S3 bucket or an S3-compatible store |
| [Inlet source: Amplitude](source-amplitude) | `rosetta-studio.inlet-source-amplitude` | `inlet/source-amplitude` | Reads events, event types, annotations, cohorts and daily active users, new users and session length of an Amplitude project (a config file, with hooks) |
| [Inlet source: Apollo](source-apollo) | `rosetta-studio.inlet-source-apollo` | `inlet/source-apollo` | Reads contacts, accounts, deals, sequences, tasks, users, email accounts, lists, stages and, if you choose, calls of an Apollo.io team (a config file) |
| [Inlet source: Appcues](source-appcues) | `rosetta-studio.inlet-source-appcues` | `inlet/source-appcues` | Appcues flows, checklists, pins and segments (a config file) |
| [Inlet source: Asana](source-asana) | `rosetta-studio.inlet-source-asana` | `inlet/source-asana` | Reads workspaces, users, teams, projects, sections, tasks and tags from Asana (a config file) |
| [Inlet source: Ashby](source-ashby) | `rosetta-studio.inlet-source-ashby` | `inlet/source-ashby` | Reads the candidates, applications, jobs, offers, users, departments, locations and sources of an Ashby account (a config file) |
| [Inlet source: Attio](source-attio) | `rosetta-studio.inlet-source-attio` | `inlet/source-attio` | Reads people, companies, deals, list entries, notes, tasks, workspace members, objects, lists and the records of custom objects you name from an Attio workspace (a config file) |
| [Inlet source: Auth0](source-auth0) | `rosetta-studio.inlet-source-auth0` | `inlet/source-auth0` | Reads users, the tenant log, applications, connections, APIs, roles, organizations, organization members and actions of an Auth0 tenant (a config file, with hooks) |
| [Inlet source: Avalara AvaTax](source-avalara) | `rosetta-studio.inlet-source-avalara` | `inlet/source-avalara` | Reads the companies, transactions, customers, items and nexus of an Avalara AvaTax account (a config file) |
| [Inlet source: AWeber](source-aweber) | `rosetta-studio.inlet-source-aweber` | `inlet/source-aweber` | Reads the accounts, lists, subscribers and sent broadcasts of an AWeber login (a config file) |
| [Inlet source: Azure DevOps](source-azure-devops) | `rosetta-studio.inlet-source-azure-devops` | `inlet/source-azure-devops` | Reads projects, teams, team iterations, Git repositories, pull requests, commits, pushes, pipeline definitions, completed builds, work items and users of an Azure DevOps organization (a config file, with hooks) |
| [Inlet source: BambooHR](source-bamboohr) | `rosetta-studio.inlet-source-bamboohr` | `inlet/source-bamboohr` | Reads employees, job and compensation history, time off and users of a BambooHR company (a config file, with hooks) |
| [Inlet source: Basecamp](source-basecamp) | `rosetta-studio.inlet-source-basecamp` | `inlet/source-basecamp` | Reads projects, people, to-do lists, to-dos, messages, comments, documents, uploads, schedule entries, card table cards and check-in answers of a Basecamp account (a config file, with hooks) |
| [Inlet source: beehiiv](source-beehiiv) | `rosetta-studio.inlet-source-beehiiv` | `inlet/source-beehiiv` | Reads the subscriptions, posts, segments and custom fields of a beehiiv publication (a config file) |
| [Inlet source: Better Stack](source-better-stack) | `rosetta-studio.inlet-source-better-stack` | `inlet/source-better-stack` | Reads the monitors, heartbeats, incidents, monitor groups and status pages of a Better Stack Uptime team (a config file) |
| [Inlet source: BigCommerce](source-bigcommerce) | `rosetta-studio.inlet-source-bigcommerce` | `inlet/source-bigcommerce` | Reads products, variants, categories, brands, customers, subscribers, orders, order line items and coupons of a BigCommerce store (a config file) |
| [Inlet source: BILL (Bill.com)](source-bill-com) | `rosetta-studio.inlet-source-bill-com` | `inlet/source-bill-com` | Reads the vendors, customers, bills, invoices, payments and chart of accounts of a BILL (Bill.com) organization (a config file, with hooks) |
| [Inlet source: Bitbucket](source-bitbucket) | `rosetta-studio.inlet-source-bitbucket` | `inlet/source-bitbucket` | Reads repositories, projects, members, pull requests, issues, commits, pipelines and branches of a Bitbucket Cloud workspace (a config file) |
| [Inlet source: Bitly](source-bitly) | `rosetta-studio.inlet-source-bitly` | `inlet/source-bitly` | Bitly organizations, groups, links, campaigns, channels and QR codes (a config file) |
| [Inlet source: Bitrise](source-bitrise) | `rosetta-studio.inlet-source-bitrise` | `inlet/source-bitrise` | Bitrise apps, builds, pipelines and organizations (a config file) |
| [Inlet source: Box](source-box) | `rosetta-studio.inlet-source-box` | `inlet/source-box` | Reads users, groups, group memberships, the files, folders and web links under a folder, folder collaborations, trashed items, enterprise events, webhooks, retention policies and metadata templates of a Box enterprise. Metadata only, never file contents (a config file, with hooks) |
| [Inlet source: Braintree](source-braintree) | `rosetta-studio.inlet-source-braintree` | `inlet/source-braintree` | Reads transactions, refunds, disputes, customers, subscriptions and merchant accounts of a Braintree gateway (a config file, with hooks) |
| [Inlet source: Braze](source-braze) | `rosetta-studio.inlet-source-braze` | `inlet/source-braze` | Reads the campaigns, Canvases, segments, content blocks and email templates of a Braze workspace (a config file) |
| [Inlet source: Breezy HR](source-breezy-hr) | `rosetta-studio.inlet-source-breezy-hr` | `inlet/source-breezy-hr` | Reads the positions, candidates and pipelines of a Breezy HR company (a config file, with hooks) |
| [Inlet source: Brevo](source-brevo) | `rosetta-studio.inlet-source-brevo` | `inlet/source-brevo` | Reads contacts, lists, folders, email and SMS campaigns, email templates, senders, transactional email events, deals and companies of a Brevo account (a config file) |
| [Inlet source: Brex](source-brex) | `rosetta-studio.inlet-source-brex` | `inlet/source-brex` | Reads users, departments, locations, cost centers, cards, card and business accounts, card statements, card and business account transactions, expenses, budgets, spend limits, vendors and transfers of a Brex account (a config file) |
| [Inlet source: BugSnag](source-bugsnag) | `rosetta-studio.inlet-source-bugsnag` | `inlet/source-bugsnag` | Reads organizations, collaborators, projects, errors, events and releases of the BugSnag organizations a personal auth token can read (a config file) |
| [Inlet source: Buildkite](source-buildkite) | `rosetta-studio.inlet-source-buildkite` | `inlet/source-buildkite` | Reads the pipelines, builds, agents, clusters and teams of a Buildkite organization (a config file) |
| [Inlet source: Buttondown](source-buttondown) | `rosetta-studio.inlet-source-buttondown` | `inlet/source-buttondown` | Buttondown subscribers, emails and tags (a config file) |
| [Inlet source: Cal.com](source-cal-com) | `rosetta-studio.inlet-source-cal-com` | `inlet/source-cal-com` | Reads the bookings, event types, schedules, teams and webhooks of a Cal.com account (a config file) |
| [Inlet source: Calendly](source-calendly) | `rosetta-studio.inlet-source-calendly` | `inlet/source-calendly` | Reads users, memberships, event types, scheduled events and invitees, routing forms and the activity log of a Calendly account (a config file) |
| [Inlet source: Campaign Monitor](source-campaign-monitor) | `rosetta-studio.inlet-source-campaign-monitor` | `inlet/source-campaign-monitor` | Reads clients, lists, segments, templates, sent campaigns and their summaries, opens, clicks and bounces, subscribers and suppression lists of a Campaign Monitor account (a config file, with hooks) |
| [Inlet source: Canny](source-canny) | `rosetta-studio.inlet-source-canny` | `inlet/source-canny` | Reads boards, categories, tags, posts, comments, status changes, users, companies and changelog entries of a Canny account (a config file, with hooks) |
| [Inlet source: Capsule CRM](source-capsule-crm) | `rosetta-studio.inlet-source-capsule-crm` | `inlet/source-capsule-crm` | Capsule CRM people and organisations, opportunities, projects, tasks, users, pipelines and milestones (a config file) |
| [Inlet source: Chameleon](source-chameleon) | `rosetta-studio.inlet-source-chameleon` | `inlet/source-chameleon` | Chameleon tours, microsurveys, launchers and segments (a config file) |
| [Inlet source: Chargebee](source-chargebee) | `rosetta-studio.inlet-source-chargebee` | `inlet/source-chargebee` | Reads customers, subscriptions, invoices, credit notes, transactions, the product catalog, coupons and events of a Chargebee site (a config file) |
| [Inlet source: Chargify (Maxio)](source-chargify) | `rosetta-studio.inlet-source-chargify` | `inlet/source-chargify` | Reads the customers, subscriptions, products, invoices and transactions of a Chargify (Maxio Advanced Billing) site (a config file, with hooks) |
| [Inlet source: ChartMogul](source-chartmogul) | `rosetta-studio.inlet-source-chartmogul` | `inlet/source-chartmogul` | Reads the customers (with their MRR and ARR), subscription activities (new business, expansion, contraction, churn, reactivation), plans and data sources of a ChartMogul account (a config file) |
| [Inlet source: Chatwoot](source-chatwoot) | `rosetta-studio.inlet-source-chatwoot` | `inlet/source-chatwoot` | Chatwoot agents, teams, inboxes, contacts, conversations and messages (a config file) |
| [Inlet source: Checkly](source-checkly) | `rosetta-studio.inlet-source-checkly` | `inlet/source-checkly` | Checkly checks, check groups, check statuses, alert channels and maintenance windows (a config file) |
| [Inlet source: Circle](source-circle) | `rosetta-studio.inlet-source-circle` | `inlet/source-circle` | Reads the members, spaces, posts, comments and events of a Circle community (a config file) |
| [Inlet source: CircleCI](source-circleci) | `rosetta-studio.inlet-source-circleci` | `inlet/source-circleci` | Reads projects, pipelines, workflows, jobs, schedules, contexts and their environment variable names, project environment variable names, workflow insights and your collaborations from CircleCI (a config file, with hooks) |
| [Inlet source: ClickUp](source-clickup) | `rosetta-studio.inlet-source-clickup` | `inlet/source-clickup` | Reads workspaces, members, spaces, folders, lists and tasks of a ClickUp workspace (a config file) |
| [Inlet source: Clicky](source-clicky) | `rosetta-studio.inlet-source-clicky` | `inlet/source-clicky` | Clicky visitors, actions and daily visitor and action counts (a config file) |
| [Inlet source: Cliniko](source-cliniko) | `rosetta-studio.inlet-source-cliniko` | `inlet/source-cliniko` | Cliniko patients, appointments, invoices, practitioners, businesses and appointment types (a config file) |
| [Inlet source: Clockify](source-clockify) | `rosetta-studio.inlet-source-clockify` | `inlet/source-clockify` | Reads the user, workspaces, users, user groups, clients, projects, tasks, tags and time entries of a Clockify account (global or a regional server) (a config file) |
| [Inlet source: Close](source-close) | `rosetta-studio.inlet-source-close` | `inlet/source-close` | Reads leads, contacts, opportunities, activities, tasks, users, pipelines and statuses of a Close CRM organization (a config file, with hooks) |
| [Inlet source: Cloudflare](source-cloudflare) | `rosetta-studio.inlet-source-cloudflare` | `inlet/source-cloudflare` | Reads accounts, zones, DNS records, account members, Workers scripts, Pages projects, R2 buckets, load balancers, zone rulesets and audit logs of the Cloudflare accounts an API token can read (a config file) |
| [Inlet source: CloudTalk](source-cloudtalk) | `rosetta-studio.inlet-source-cloudtalk` | `inlet/source-cloudtalk` | CloudTalk calls, contacts and agents (a config file) |
| [Inlet source: Clover](source-clover) | `rosetta-studio.inlet-source-clover` | `inlet/source-clover` | Reads the orders, payments, refunds, customers, items, categories and employees of a Clover merchant (a config file) |
| [Inlet source: Coda](source-coda) | `rosetta-studio.inlet-source-coda` | `inlet/source-coda` | Reads docs, pages, tables and views, their columns, the rows of every table, formulas, controls and, if you choose, sharing permissions from Coda (a config file) |
| [Inlet source: Codecov](source-codecov) | `rosetta-studio.inlet-source-codecov` | `inlet/source-codecov` | Codecov repositories with coverage, commits, pull requests, branches and users (a config file) |
| [Inlet source: Confluence](source-confluence) | `rosetta-studio.inlet-source-confluence` | `inlet/source-confluence` | Reads spaces, pages, blog posts, footer and inline comments, attachments and labels of a Confluence Cloud site (a config file) |
| [Inlet source: Constant Contact](source-constant-contact) | `rosetta-studio.inlet-source-constant-contact` | `inlet/source-constant-contact` | Reads contacts, contact lists, tags, custom fields, segments, email campaigns and email campaign summaries of a Constant Contact account (a config file, with hooks) |
| [Inlet source: Contentful](source-contentful) | `rosetta-studio.inlet-source-contentful` | `inlet/source-contentful` | Reads the space, locales, content types and their fields, entries, assets and tags of a Contentful environment, and, if you choose, taxonomy concepts, through the Content Delivery or Content Preview API (a config file) |
| [Inlet source: Copper](source-copper) | `rosetta-studio.inlet-source-copper` | `inlet/source-copper` | Reads people, companies, leads, opportunities, projects, tasks, activities, users, pipelines and lookups of a Copper CRM account (a config file) |
| [Inlet source: Crisp](source-crisp) | `rosetta-studio.inlet-source-crisp` | `inlet/source-crisp` | Crisp website, operators, conversations, messages and contact profiles (a config file) |
| [Inlet source: Culture Amp](source-culture-amp) | `rosetta-studio.inlet-source-culture-amp` | `inlet/source-culture-amp` | Reads the employees, employee demographics, performance cycles and performance evaluations of a Culture Amp account (a config file) |
| [Inlet source: Customer.io](source-customerio) | `rosetta-studio.inlet-source-customerio` | `inlet/source-customerio` | Reads campaigns, campaign actions, newsletters, API-triggered broadcasts, segments and their members, transactional messages, sender identities, snippets, message deliveries and activities of a Customer.io workspace (a config file) |
| [Inlet source: Datadog](source-datadog) | `rosetta-studio.inlet-source-datadog` | `inlet/source-datadog` | Reads monitors, dashboards, synthetic tests, SLOs, downtimes, incidents, users, roles, teams, hosts, events and, if you choose, Audit Trail events of a Datadog organization (a config file) |
| [Inlet source: Deel](source-deel) | `rosetta-studio.inlet-source-deel` | `inlet/source-deel` | Reads the contracts, people, invoices, payments and legal entities of a Deel organization (a config file) |
| [Inlet source: Delighted](source-delighted) | `rosetta-studio.inlet-source-delighted` | `inlet/source-delighted` | Reads survey responses, people, unsubscribes and bounces of your Delighted account (a config file) |
| [Inlet source: Deskpro](source-deskpro) | `rosetta-studio.inlet-source-deskpro` | `inlet/source-deskpro` | Deskpro tickets, ticket messages, people, organizations, agents and departments (a config file) |
| [Inlet source: Dialpad](source-dialpad) | `rosetta-studio.inlet-source-dialpad` | `inlet/source-dialpad` | Reads the calls, users, offices, departments, call centers, numbers and contacts of a Dialpad company (a config file) |
| [Inlet source: DigitalOcean](source-digitalocean) | `rosetta-studio.inlet-source-digitalocean` | `inlet/source-digitalocean` | Reads the droplets, volumes, managed databases, apps, domains, projects and actions of a DigitalOcean team (a config file) |
| [Inlet source: Discourse](source-discourse) | `rosetta-studio.inlet-source-discourse` | `inlet/source-discourse` | Reads the topics, posts, categories, users, groups and tags of a Discourse forum (a config file) |
| [Inlet source: Drift](source-drift) | `rosetta-studio.inlet-source-drift` | `inlet/source-drift` | Reads conversations, messages, contacts, accounts, users, teams, playbooks and booked meetings of a Drift organization (a config file, with hooks) |
| [Inlet source: Drip](source-drip) | `rosetta-studio.inlet-source-drip` | `inlet/source-drip` | Reads the subscribers, email series campaigns, single-email campaigns and workflows of a Drip account (a config file) |
| [Inlet source: Dropbox](source-dropbox) | `rosetta-studio.inlet-source-dropbox` | `inlet/source-dropbox` | Reads the account, space usage, file and folder listings, shared links, shared folders and file requests of a Dropbox account, and the team info, members, groups and activity log of a Dropbox team. Metadata only, never file contents (a config file, with hooks) |
| [Inlet source: DuckDB](source-duckdb) | `rosetta-studio.inlet-source-duckdb` | `inlet/source-duckdb` | Reads the tables and views of a DuckDB file |
| [Inlet source: EasyPost](source-easypost) | `rosetta-studio.inlet-source-easypost` | `inlet/source-easypost` | Reads the shipments, trackers, addresses, refunds and batches of an EasyPost account (a config file) |
| [Inlet source: Ecwid](source-ecwid) | `rosetta-studio.inlet-source-ecwid` | `inlet/source-ecwid` | Ecwid orders, products, customers, categories and discount coupons (a config file) |
| [Inlet source: EmailOctopus](source-emailoctopus) | `rosetta-studio.inlet-source-emailoctopus` | `inlet/source-emailoctopus` | EmailOctopus lists, contacts and campaigns (a config file) |
| [Inlet source: Etsy](source-etsy) | `rosetta-studio.inlet-source-etsy` | `inlet/source-etsy` | Reads the shop, shop sections, listings, receipts (orders), transactions, payment account ledger entries, reviews, shipping profiles, return policies and production partners of an Etsy shop (a config file, with hooks) |
| [Inlet source: Eventbrite](source-eventbrite) | `rosetta-studio.inlet-source-eventbrite` | `inlet/source-eventbrite` | Reads organizations, events, venues, ticket classes, attendees, orders and categories of an Eventbrite account (a config file, with hooks) |
| [Inlet source: Everhour](source-everhour) | `rosetta-studio.inlet-source-everhour` | `inlet/source-everhour` | Reads the time records, projects, tasks, clients and team members of an Everhour team (a config file) |
| [Inlet source: Expensify](source-expensify) | `rosetta-studio.inlet-source-expensify` | `inlet/source-expensify` | Reads the policies (workspaces), expense reports and expenses of an Expensify account (a config file, with hooks) |
| [Inlet source: Facebook Ads](source-facebook-ads) | `rosetta-studio.inlet-source-facebook-ads` | `inlet/source-facebook-ads` | Reads Meta ad accounts, campaigns, ad sets, ads, creatives and daily insights |
| [Inlet source: Factorial](source-factorial) | `rosetta-studio.inlet-source-factorial` | `inlet/source-factorial` | Reads the employees, teams, locations, time off and shifts of a Factorial HR company (a config file) |
| [Inlet source: Fastly](source-fastly) | `rosetta-studio.inlet-source-fastly` | `inlet/source-fastly` | Reads the services, daily traffic stats, TLS certificates, TLS domains and audit events of a Fastly account (a config file) |
| [Inlet source: Fathom Analytics](source-fathom) | `rosetta-studio.inlet-source-fathom` | `inlet/source-fathom` | Fathom Analytics sites, events and daily numbers, by page and referrer (a config file) |
| [Inlet source: Featurebase](source-featurebase) | `rosetta-studio.inlet-source-featurebase` | `inlet/source-featurebase` | Featurebase posts, changelogs and boards (a config file) |
| [Inlet source: Float](source-float) | `rosetta-studio.inlet-source-float` | `inlet/source-float` | Float people, projects, clients, scheduled tasks, departments, time off and accounts (a config file) |
| [Inlet source: Flutterwave](source-flutterwave) | `rosetta-studio.inlet-source-flutterwave` | `inlet/source-flutterwave` | Flutterwave transactions, transfers and subaccounts (a config file) |
| [Inlet source: Formstack](source-formstack) | `rosetta-studio.inlet-source-formstack` | `inlet/source-formstack` | Formstack forms and submissions (a config file) |
| [Inlet source: FreshBooks](source-freshbooks) | `rosetta-studio.inlet-source-freshbooks` | `inlet/source-freshbooks` | Reads clients, invoices, payments, expenses, items, taxes, estimates, credit notes, other income, bills, projects, time entries, team members and services of a FreshBooks business (a config file, with hooks) |
| [Inlet source: Freshchat](source-freshchat) | `rosetta-studio.inlet-source-freshchat` | `inlet/source-freshchat` | Freshchat agents, groups, channels, users, conversations and messages (a config file) |
| [Inlet source: Freshdesk](source-freshdesk) | `rosetta-studio.inlet-source-freshdesk` | `inlet/source-freshdesk` | Reads tickets, contacts, companies, agents, groups and satisfaction ratings of a Freshdesk help desk (a config file) |
| [Inlet source: Freshsales](source-freshsales) | `rosetta-studio.inlet-source-freshsales` | `inlet/source-freshsales` | Reads contacts, accounts, deals, sales activities, tasks, appointments, users, deal pipelines and stages, and saved views of a Freshsales (Freshworks CRM) account (a config file) |
| [Inlet source: Freshservice](source-freshservice) | `rosetta-studio.inlet-source-freshservice` | `inlet/source-freshservice` | Reads the tickets, problems, changes, requesters, agents, groups, departments and assets of a Freshservice service desk (a config file) |
| [Inlet source: Freshteam](source-freshteam) | `rosetta-studio.inlet-source-freshteam` | `inlet/source-freshteam` | Freshteam employees, departments, branches, teams, job postings and time off (a config file) |
| [Inlet source: Frill](source-frill) | `rosetta-studio.inlet-source-frill` | `inlet/source-frill` | Frill ideas, announcements, topics, statuses and followers (a config file) |
| [Inlet source: Front](source-front) | `rosetta-studio.inlet-source-front` | `inlet/source-front` | Reads conversations, messages, contacts, accounts, events, inboxes, teammates, teams and tags of a Front company (a config file) |
| [Inlet source: FullStory](source-fullstory) | `rosetta-studio.inlet-source-fullstory` | `inlet/source-fullstory` | Reads the segments, users and identified users' sessions (with links to replay them) of a FullStory org (a config file) |
| [Inlet source: GetResponse](source-getresponse) | `rosetta-studio.inlet-source-getresponse` | `inlet/source-getresponse` | Reads the lists, contacts, newsletters, autoresponders and custom fields of a GetResponse account (a config file) |
| [Inlet source: Ghost](source-ghost) | `rosetta-studio.inlet-source-ghost` | `inlet/source-ghost` | Reads the published posts, pages, tags, authors and tiers of a Ghost site (a config file) |
| [Inlet source: GitBook](source-gitbook) | `rosetta-studio.inlet-source-gitbook` | `inlet/source-gitbook` | GitBook organizations, spaces, collections, members and change requests (a config file) |
| [Inlet source: GitHub](source-github) | `rosetta-studio.inlet-source-github` | `inlet/source-github` | Reads repositories, issues, pull requests, issue comments, commits and releases of GitHub repositories (a config file) |
| [Inlet source: GitLab](source-gitlab) | `rosetta-studio.inlet-source-gitlab` | `inlet/source-gitlab` | Reads projects, groups, issues, merge requests, pipelines, commits, releases, milestones and project members from GitLab.com or a self-managed GitLab (a config file) |
| [Inlet source: Gladly](source-gladly) | `rosetta-studio.inlet-source-gladly` | `inlet/source-gladly` | Reads the agents, teams, inboxes, conversation topics and export jobs of a Gladly organization (a config file) |
| [Inlet source: GoCardless](source-gocardless) | `rosetta-studio.inlet-source-gocardless` | `inlet/source-gocardless` | Reads the customers, mandates, payments, payouts and subscriptions of a GoCardless account (a config file) |
| [Inlet source: Gong](source-gong) | `rosetta-studio.inlet-source-gong` | `inlet/source-gong` | Reads users, workspaces, calls, call details (participants, topics, trackers, AI brief), call transcripts, scorecards, answered scorecards, keyword and AI trackers, and daily user activity from Gong (a config file, with hooks) |
| [Inlet source: Google Ads](source-google-ads) | `rosetta-studio.inlet-source-google-ads` | `inlet/source-google-ads` | Reads Google Ads accounts, campaigns, ads, keywords and daily performance, and GAQL queries |
| [Inlet source: Google Analytics 4](source-google-analytics) | `rosetta-studio.inlet-source-google-analytics` | `inlet/source-google-analytics` | Reads daily reports of Google Analytics 4 properties |
| [Inlet source: Google Forms](source-google-forms) | `rosetta-studio.inlet-source-google-forms` | `inlet/source-google-forms` | Reads the forms in Google Drive (or the ones you name), their items and questions, their responses and one row per answer (a config file, with hooks) |
| [Inlet source: Google Search Console](source-google-search-console) | `rosetta-studio.inlet-source-google-search-console` | `inlet/source-google-search-console` | Reads properties, sitemaps and daily search performance by date, query, page, country and device of Google Search Console properties (a config file, with hooks) |
| [Inlet source: Google Sheets](source-google-sheets) | `rosetta-studio.inlet-source-google-sheets` | `inlet/source-google-sheets` | Reads the tabs of a Google spreadsheet, one table per tab |
| [Inlet source: Gorgias](source-gorgias) | `rosetta-studio.inlet-source-gorgias` | `inlet/source-gorgias` | Reads tickets, messages, customers, satisfaction surveys, events, users, teams, tags, views and integrations of a Gorgias help desk (a config file, with hooks) |
| [Inlet source: Grafana](source-grafana) | `rosetta-studio.inlet-source-grafana` | `inlet/source-grafana` | Reads the organization, dashboards, folders, library panels and annotations of a Grafana Cloud stack or self-hosted Grafana and, with an Admin service account, its users, teams, data sources, service accounts, alert rules, contact points and mute timings (a config file) |
| [Inlet source: Greenhouse](source-greenhouse) | `rosetta-studio.inlet-source-greenhouse` | `inlet/source-greenhouse` | Reads candidates, applications, jobs, job posts, offers, interviews, scorecards, users, departments and offices of a Greenhouse Recruiting account (a config file) |
| [Inlet source: Groove](source-groove) | `rosetta-studio.inlet-source-groove` | `inlet/source-groove` | Groove tickets, ticket messages, customers, agents, groups and mailboxes (a config file) |
| [Inlet source: Gumroad](source-gumroad) | `rosetta-studio.inlet-source-gumroad` | `inlet/source-gumroad` | Reads the products, sales and membership subscribers of a Gumroad account (a config file) |
| [Inlet source: Gusto](source-gusto) | `rosetta-studio.inlet-source-gusto` | `inlet/source-gusto` | Reads the company, locations, departments, employees, jobs, contractors, pay schedules, payrolls with each employee's pay, contractor payments, time off policies, earning types, company benefits and admins of a Gusto company (a config file, with hooks) |
| [Inlet source: HappyFox](source-happyfox) | `rosetta-studio.inlet-source-happyfox` | `inlet/source-happyfox` | HappyFox tickets, contacts, staff, categories and statuses (a config file) |
| [Inlet source: Harvest](source-harvest) | `rosetta-studio.inlet-source-harvest` | `inlet/source-harvest` | Reads time entries, expenses, invoices, estimates, projects, task assignments, clients, contacts, tasks and users of a Harvest account (a config file) |
| [Inlet source: Healthchecks.io](source-healthchecks) | `rosetta-studio.inlet-source-healthchecks` | `inlet/source-healthchecks` | Healthchecks.io checks, status flips and notification channels (a config file) |
| [Inlet source: Help Scout](source-help-scout) | `rosetta-studio.inlet-source-help-scout` | `inlet/source-help-scout` | Reads conversations, threads, customers, inboxes, folders, users, teams, tags and workflows of a Help Scout account (a config file) |
| [Inlet source: HelpCrunch](source-helpcrunch) | `rosetta-studio.inlet-source-helpcrunch` | `inlet/source-helpcrunch` | HelpCrunch customers, chats, chat messages, departments and agents (a config file) |
| [Inlet source: Heroku](source-heroku) | `rosetta-studio.inlet-source-heroku` | `inlet/source-heroku` | Reads the apps, releases, dynos, add-ons, pipelines and teams of a Heroku account (a config file) |
| [Inlet source: Hetzner Cloud](source-hetzner-cloud) | `rosetta-studio.inlet-source-hetzner-cloud` | `inlet/source-hetzner-cloud` | Hetzner Cloud servers, volumes, networks, load balancers, firewalls, primary IPs, certificates and snapshots (a config file) |
| [Inlet source: HiBob](source-hibob) | `rosetta-studio.inlet-source-hibob` | `inlet/source-hibob` | Reads the employees, people fields, time off changes, who's out and tasks of a HiBob (Bob) company (a config file) |
| [Inlet source: Hiver](source-hiver) | `rosetta-studio.inlet-source-hiver` | `inlet/source-hiver` | Hiver shared inboxes, inbox users, tags and conversations (a config file) |
| [Inlet source: Honeybadger](source-honeybadger) | `rosetta-studio.inlet-source-honeybadger` | `inlet/source-honeybadger` | Honeybadger projects, faults, deploys, uptime checks and teams (a config file) |
| [Inlet source: Hotjar](source-hotjar) | `rosetta-studio.inlet-source-hotjar` | `inlet/source-hotjar` | Reads the surveys of a Hotjar site and their responses, with each answer (a config file) |
| [Inlet source: HubSpot](source-hubspot) | `rosetta-studio.inlet-source-hubspot` | `inlet/source-hubspot` | Reads CRM records, engagements, custom objects, owners and pipelines of a HubSpot account |
| [Inlet source: Hubstaff](source-hubstaff) | `rosetta-studio.inlet-source-hubstaff` | `inlet/source-hubstaff` | Reads organizations, members, projects, tasks, clients, teams, activities (10-minute time slots) and daily activities of a Hubstaff account (a config file, with hooks) |
| [Inlet source: Humaans](source-humaans) | `rosetta-studio.inlet-source-humaans` | `inlet/source-humaans` | Humaans people, job roles, time away, locations and companies (a config file) |
| [Inlet source: Insightly](source-insightly) | `rosetta-studio.inlet-source-insightly` | `inlet/source-insightly` | Reads the contacts, organisations, opportunities, leads, projects, tasks and users of an Insightly CRM (a config file) |
| [Inlet source: Instantly](source-instantly) | `rosetta-studio.inlet-source-instantly` | `inlet/source-instantly` | Reads the campaigns, leads, sending accounts and emails of an Instantly workspace (a config file) |
| [Inlet source: Intercom](source-intercom) | `rosetta-studio.inlet-source-intercom` | `inlet/source-intercom` | Reads contacts, companies, conversations, admins, teams and tags of an Intercom workspace (a config file, with hooks) |
| [Inlet source: Invoice Ninja](source-invoice-ninja) | `rosetta-studio.inlet-source-invoice-ninja` | `inlet/source-invoice-ninja` | Reads the clients, invoices, quotes, payments, products and expenses of an Invoice Ninja company, hosted or on your own server (a config file) |
| [Inlet source: Iterable](source-iterable) | `rosetta-studio.inlet-source-iterable` | `inlet/source-iterable` | Reads campaigns, lists, templates, channels, message types, journeys, email, push and SMS events, purchases, custom events and users of an Iterable project (a config file, with hooks) |
| [Inlet source: JazzHR](source-jazzhr) | `rosetta-studio.inlet-source-jazzhr` | `inlet/source-jazzhr` | Reads the jobs, applicants, hires, users and activities of a JazzHR account (a config file) |
| [Inlet source: Jira](source-jira) | `rosetta-studio.inlet-source-jira` | `inlet/source-jira` | Reads issues, comments, worklogs, projects, users and sprints of a Jira Cloud site |
| [Inlet source: Jotform](source-jotform) | `rosetta-studio.inlet-source-jotform` | `inlet/source-jotform` | Reads the account, forms, form questions, submissions and reports of your Jotform account (standard, EU or HIPAA) (a config file, with hooks) |
| [Inlet source: Judge.me](source-judge-me) | `rosetta-studio.inlet-source-judge-me` | `inlet/source-judge-me` | Reads the reviews, products and shop details of a Judge.me shop (a config file) |
| [Inlet source: Kajabi](source-kajabi) | `rosetta-studio.inlet-source-kajabi` | `inlet/source-kajabi` | Reads the sites, products, offers, customers, purchases and contacts of a Kajabi account (a config file) |
| [Inlet source: Kayako](source-kayako) | `rosetta-studio.inlet-source-kayako` | `inlet/source-kayako` | Reads the cases, users, organizations, teams and brands of a Kayako help desk (a config file) |
| [Inlet source: Keap](source-keap) | `rosetta-studio.inlet-source-keap` | `inlet/source-keap` | Reads the contacts, companies, opportunities, orders, products and tags of a Keap account (a config file) |
| [Inlet source: Kit](source-kit) | `rosetta-studio.inlet-source-kit` | `inlet/source-kit` | Reads the subscribers, tags, forms, sequences and broadcasts of a Kit (formerly ConvertKit) account (a config file) |
| [Inlet source: Klaviyo](source-klaviyo) | `rosetta-studio.inlet-source-klaviyo` | `inlet/source-klaviyo` | Reads profiles, events, lists, segments, campaigns, flows and metrics of a Klaviyo account (a config file) |
| [Inlet source: Kustomer](source-kustomer) | `rosetta-studio.inlet-source-kustomer` | `inlet/source-kustomer` | Reads customers, conversations, messages, notes, companies, users, teams, queues and custom object types of a Kustomer organization (a config file) |
| [Inlet source: Lago](source-lago) | `rosetta-studio.inlet-source-lago` | `inlet/source-lago` | Reads the customers, subscriptions, invoices, credit notes, plans, billable metrics and coupons of a Lago organization (a config file) |
| [Inlet source: Lattice](source-lattice) | `rosetta-studio.inlet-source-lattice` | `inlet/source-lattice` | Reads the people, departments, goals, review cycles, feedback and check-in updates of a Lattice company (a config file) |
| [Inlet source: LaunchDarkly](source-launchdarkly) | `rosetta-studio.inlet-source-launchdarkly` | `inlet/source-launchdarkly` | Reads projects, environments, feature flags, each flag's state in each environment, segments, metrics, account members, teams, custom roles, webhooks and the audit log of a LaunchDarkly account (a config file) |
| [Inlet source: LearnWorlds](source-learnworlds) | `rosetta-studio.inlet-source-learnworlds` | `inlet/source-learnworlds` | Reads the users, courses, bundles and payments of a LearnWorlds school (a config file) |
| [Inlet source: lemlist](source-lemlist) | `rosetta-studio.inlet-source-lemlist` | `inlet/source-lemlist` | Reads the campaigns, activities (emails sent, opened, clicked, replied, bounced, LinkedIn steps ...) and unsubscribes of a lemlist team (a config file) |
| [Inlet source: Lemon Squeezy](source-lemon-squeezy) | `rosetta-studio.inlet-source-lemon-squeezy` | `inlet/source-lemon-squeezy` | Reads the stores, products, variants, customers, orders, order items, subscriptions, subscription invoices, discounts and license keys of a Lemon Squeezy account (a config file) |
| [Inlet source: Lever](source-lever) | `rosetta-studio.inlet-source-lever` | `inlet/source-lever` | Reads opportunities, postings, requisitions, users, stages, archive reasons, sources, tags, and each opportunity's offers, interviews and feedback from a Lever account (a config file) |
| [Inlet source: Lightspeed Retail (X-Series)](source-lightspeed) | `rosetta-studio.inlet-source-lightspeed` | `inlet/source-lightspeed` | Reads the sales, products, customers, inventory, outlets and users of a Lightspeed Retail (X-Series) store (a config file) |
| [Inlet source: Linear](source-linear) | `rosetta-studio.inlet-source-linear` | `inlet/source-linear` | Reads teams, users, workflow states, labels, projects, cycles, issues and comments of a Linear workspace (a config file, with hooks) |
| [Inlet source: LinkedIn Ads](source-linkedin-ads) | `rosetta-studio.inlet-source-linkedin-ads` | `inlet/source-linkedin-ads` | Reads ad accounts, campaign groups, campaigns, creatives and daily campaign and creative analytics of LinkedIn ad accounts (a config file, with hooks) |
| [Inlet source: Linode](source-linode) | `rosetta-studio.inlet-source-linode` | `inlet/source-linode` | Linode (Akamai Cloud) instances, volumes, domains, NodeBalancers, Kubernetes clusters, invoices and events (a config file) |
| [Inlet source: LiveAgent](source-liveagent) | `rosetta-studio.inlet-source-liveagent` | `inlet/source-liveagent` | LiveAgent agents, departments, tickets, contacts and tags (a config file) |
| [Inlet source: LiveChat](source-livechat) | `rosetta-studio.inlet-source-livechat` | `inlet/source-livechat` | LiveChat agents, groups, customers and archived chats (a config file, with hooks) |
| [Inlet source: Lob](source-lob) | `rosetta-studio.inlet-source-lob` | `inlet/source-lob` | Lob addresses, postcards, letters, checks, self mailers and templates (a config file) |
| [Inlet source: Loop Returns](source-loop-returns) | `rosetta-studio.inlet-source-loop-returns` | `inlet/source-loop-returns` | Reads the returns of a Loop Returns shop, with their items and exchanges (a config file) |
| [Inlet source: Magento (Adobe Commerce)](source-magento) | `rosetta-studio.inlet-source-magento` | `inlet/source-magento` | Reads orders, invoices, credit memos, shipments, customers, products, categories, customer groups, websites, store views, CMS pages and blocks, inventory sources, cart price rules and coupons of a Magento Open Source or Adobe Commerce store (a config file, with hooks) |
| [Inlet source: Mailchimp](source-mailchimp) | `rosetta-studio.inlet-source-mailchimp` | `inlet/source-mailchimp` | Reads audiences, audience members, campaigns, campaign reports and automations of a Mailchimp account (a config file) |
| [Inlet source: MailerLite](source-mailerlite) | `rosetta-studio.inlet-source-mailerlite` | `inlet/source-mailerlite` | Reads the subscribers, groups, segments, campaigns and automations of a MailerLite account (a config file) |
| [Inlet source: Mailgun](source-mailgun) | `rosetta-studio.inlet-source-mailgun` | `inlet/source-mailgun` | Reads the domains, events, bounces, unsubscribes, complaints and mailing lists of a Mailgun account (US or EU region) (a config file) |
| [Inlet source: Mailjet](source-mailjet) | `rosetta-studio.inlet-source-mailjet` | `inlet/source-mailjet` | Reads the messages, campaigns, contacts, contact lists and senders of a Mailjet account (a config file) |
| [Inlet source: Manatal](source-manatal) | `rosetta-studio.inlet-source-manatal` | `inlet/source-manatal` | Reads the candidates, jobs, matches, client organizations and contacts of a Manatal account (a config file) |
| [Inlet source: Marketo](source-marketo) | `rosetta-studio.inlet-source-marketo` | `inlet/source-marketo` | Reads leads, activities, activity types, programs, smart campaigns, static lists and their members, emails and email templates from Adobe Marketo Engage (a config file, with hooks) |
| [Inlet source: Matomo](source-matomo) | `rosetta-studio.inlet-source-matomo` | `inlet/source-matomo` | Matomo websites, goals, visit log and daily visits, page URLs and referrers (a config file, with hooks) |
| [Inlet source: Microsoft Advertising](source-microsoft-ads) | `rosetta-studio.inlet-source-microsoft-ads` | `inlet/source-microsoft-ads` | Reads accounts, campaigns, ad groups, ads, keywords and daily campaign, ad group, ad and keyword performance reports of Microsoft Advertising accounts (a config file, with hooks) |
| [Inlet source: Miro](source-miro) | `rosetta-studio.inlet-source-miro` | `inlet/source-miro` | Reads boards, board members, board items, frames, tags and connectors of a Miro team, and, on the Enterprise plan, organization members, teams, team members and audit logs (a config file, with hooks) |
| [Inlet source: Mixpanel](source-mixpanel) | `rosetta-studio.inlet-source-mixpanel` | `inlet/source-mixpanel` | Reads events, user profiles, cohorts and annotations of a Mixpanel project (a config file, with hooks) |
| [Inlet source: Mollie](source-mollie) | `rosetta-studio.inlet-source-mollie` | `inlet/source-mollie` | Reads the payments, refunds, chargebacks, customers and subscriptions of a Mollie account (a config file) |
| [Inlet source: monday.com](source-monday) | `rosetta-studio.inlet-source-monday` | `inlet/source-monday` | Reads workspaces, users, boards, columns, groups, items and updates of a monday.com account (a config file, with hooks) |
| [Inlet source: Moneybird](source-moneybird) | `rosetta-studio.inlet-source-moneybird` | `inlet/source-moneybird` | Moneybird contacts, sales invoices, estimates, purchase invoices, products, ledger accounts and tax rates (a config file) |
| [Inlet source: MongoDB](source-mongodb) | `rosetta-studio.inlet-source-mongodb` | `inlet/source-mongodb` | Reads MongoDB collections with its own driver |
| [Inlet source: Moosend](source-moosend) | `rosetta-studio.inlet-source-moosend` | `inlet/source-moosend` | Reads the mailing lists, subscribed members and campaigns of a Moosend account (a config file) |
| [Inlet source: Mouseflow](source-mouseflow) | `rosetta-studio.inlet-source-mouseflow` | `inlet/source-mouseflow` | Mouseflow websites, recordings, page stats and forms (a config file) |
| [Inlet source: Mux](source-mux) | `rosetta-studio.inlet-source-mux` | `inlet/source-mux` | Mux video assets, live streams and uploads (a config file) |
| [Inlet source: MySQL](source-mysql) | `rosetta-studio.inlet-source-mysql` | `inlet/source-mysql` | Reads a MySQL or MariaDB server with its own driver |
| [Inlet source: Namely](source-namely) | `rosetta-studio.inlet-source-namely` | `inlet/source-namely` | Reads the employee profiles, groups, group types and job titles of a Namely company (a config file) |
| [Inlet source: Netlify](source-netlify) | `rosetta-studio.inlet-source-netlify` | `inlet/source-netlify` | Reads the signed-in user, teams, team members, sites, deploys, builds, forms, form submissions, notification hooks, environment variable names (never their values), DNS zones and DNS records of a Netlify account (a config file) |
| [Inlet source: NetSuite](source-netsuite) | `rosetta-studio.inlet-source-netsuite` | `inlet/source-netsuite` | Reads the customers, vendors, employees, items, accounts and transactions of a NetSuite account with SuiteQL (a config file, with hooks) |
| [Inlet source: New Relic](source-new-relic) | `rosetta-studio.inlet-source-new-relic` | `inlet/source-new-relic` | Reads accounts, entities, dashboards, synthetic monitors, alert policies, NRQL alert conditions, issues, incidents, authentication domains and users from New Relic (a config file, with hooks) |
| [Inlet source: Notion](source-notion) | `rosetta-studio.inlet-source-notion` | `inlet/source-notion` | Reads users, pages and data sources (the tables inside databases) of a Notion workspace (a config file, with hooks) |
| [Inlet source: Okta](source-okta) | `rosetta-studio.inlet-source-okta` | `inlet/source-okta` | Reads users, groups, group members, group rules, applications, application group assignments, user types and the System Log of an Okta org (a config file) |
| [Inlet source: Omnisend](source-omnisend) | `rosetta-studio.inlet-source-omnisend` | `inlet/source-omnisend` | Reads the contacts, campaigns, products and orders of an Omnisend store (a config file) |
| [Inlet source: OneSignal](source-onesignal) | `rosetta-studio.inlet-source-onesignal` | `inlet/source-onesignal` | Reads the notifications (with their delivery, click and failure counts), templates and segments of a OneSignal app (a config file) |
| [Inlet source: Opsgenie](source-opsgenie) | `rosetta-studio.inlet-source-opsgenie` | `inlet/source-opsgenie` | Reads alerts, incidents, users, teams and their members, schedules and their rotations, escalations, services, integrations and heartbeats of an Opsgenie account (a config file) |
| [Inlet source: Oracle](source-oracle) | `rosetta-studio.inlet-source-oracle` | `inlet/source-oracle` | Reads an Oracle database with its own driver |
| [Inlet source: Outreach](source-outreach) | `rosetta-studio.inlet-source-outreach` | `inlet/source-outreach` | Reads prospects, accounts, opportunities, sequences, sequence states, mailings, calls, tasks, users and stages of an Outreach org (a config file, with hooks) |
| [Inlet source: Paddle](source-paddle) | `rosetta-studio.inlet-source-paddle` | `inlet/source-paddle` | Reads products, prices, discounts, discount groups, customers (with their addresses and businesses, if you choose), subscriptions, transactions, adjustments, events and notification destinations of a Paddle Billing account (a config file) |
| [Inlet source: PagerDuty](source-pagerduty) | `rosetta-studio.inlet-source-pagerduty` | `inlet/source-pagerduty` | Reads incidents, log entries, services, users, teams, escalation policies, schedules, on-calls and priorities of a PagerDuty account (a config file) |
| [Inlet source: Paylocity](source-paylocity) | `rosetta-studio.inlet-source-paylocity` | `inlet/source-paylocity` | Reads the employees, their job and pay details, their earnings and the company codes of a Paylocity company (a config file) |
| [Inlet source: Paymo](source-paymo) | `rosetta-studio.inlet-source-paymo` | `inlet/source-paymo` | Paymo clients, projects, tasks, time entries and users (a config file) |
| [Inlet source: PayPal](source-paypal) | `rosetta-studio.inlet-source-paypal` | `inlet/source-paypal` | Reads transactions, balances, disputes, invoices, catalog products, billing plans and subscriptions of a PayPal business account (a config file) |
| [Inlet source: Paystack](source-paystack) | `rosetta-studio.inlet-source-paystack` | `inlet/source-paystack` | Reads the transactions, customers, refunds, settlements, subscriptions, plans, transfers and disputes of a Paystack business (a config file) |
| [Inlet source: Pendo](source-pendo) | `rosetta-studio.inlet-source-pendo` | `inlet/source-pendo` | Reads pages, features, guides, track types, visitors, accounts, daily visitor activity and guide events of a Pendo subscription (a config file) |
| [Inlet source: Personio](source-personio) | `rosetta-studio.inlet-source-personio` | `inlet/source-personio` | Reads the people, employments, attendance periods, absence periods and absence types of a Personio company (a config file) |
| [Inlet source: Pingdom](source-pingdom) | `rosetta-studio.inlet-source-pingdom` | `inlet/source-pingdom` | Pingdom uptime checks, alerts, alerting contacts, maintenance windows and probes (a config file) |
| [Inlet source: Pinpoint](source-pinpoint) | `rosetta-studio.inlet-source-pinpoint` | `inlet/source-pinpoint` | Reads the jobs, applications, candidates, departments and locations of a Pinpoint recruiting account (a config file) |
| [Inlet source: Pinterest Ads](source-pinterest-ads) | `rosetta-studio.inlet-source-pinterest-ads` | `inlet/source-pinterest-ads` | Reads ad accounts, campaigns, ad groups, ads and daily ad account, campaign, ad group and ad analytics of Pinterest ad accounts (a config file, with hooks) |
| [Inlet source: Pipedrive](source-pipedrive) | `rosetta-studio.inlet-source-pipedrive` | `inlet/source-pipedrive` | Reads deals, persons, organizations, activities, products, pipelines, stages and users of a Pipedrive company (a config file) |
| [Inlet source: Plausible](source-plausible) | `rosetta-studio.inlet-source-plausible` | `inlet/source-plausible` | Reads daily visitors, pageviews, bounce rate and visit length of a Plausible Analytics site, broken down by page, entry and exit page, source, referrer, UTM campaign, country, device, browser, operating system and goal, and the site's goals and custom properties (a config file) |
| [Inlet source: Pleo](source-pleo) | `rosetta-studio.inlet-source-pleo` | `inlet/source-pleo` | Reads the employees, tag groups, tags, export jobs and export items of a Pleo company (a config file) |
| [Inlet source: Podium](source-podium) | `rosetta-studio.inlet-source-podium` | `inlet/source-podium` | Reads the locations, contacts, conversations, reviews and invoices of a Podium organization (a config file) |
| [Inlet source: PostgreSQL](source-postgres) | `rosetta-studio.inlet-source-postgres` | `inlet/source-postgres` | Reads a PostgreSQL database with its own driver |
| [Inlet source: PostHog](source-posthog) | `rosetta-studio.inlet-source-posthog` | `inlet/source-posthog` | Reads persons, cohorts, feature flags, insights, dashboards, annotations, experiments, surveys, actions, event definitions and events of a PostHog project (a config file, with hooks) |
| [Inlet source: Postmark](source-postmark) | `rosetta-studio.inlet-source-postmark` | `inlet/source-postmark` | Reads the server, message streams, templates, outbound messages, bounces and suppressions of a Postmark server (a config file) |
| [Inlet source: PrestaShop](source-prestashop) | `rosetta-studio.inlet-source-prestashop` | `inlet/source-prestashop` | Reads orders, order lines, order status history, order statuses, customers, addresses, products, combinations, categories, carts, stock, manufacturers, carriers and currencies of a PrestaShop shop through its webservice (a config file, with hooks) |
| [Inlet source: Printful](source-printful) | `rosetta-studio.inlet-source-printful` | `inlet/source-printful` | Printful orders and synced products (a config file) |
| [Inlet source: Prismic](source-prismic) | `rosetta-studio.inlet-source-prismic` | `inlet/source-prismic` | Reads the published documents, refs and releases, and languages of a Prismic repository (a config file) |
| [Inlet source: Productboard](source-productboard) | `rosetta-studio.inlet-source-productboard` | `inlet/source-productboard` | Reads products, components, features, subfeatures, initiatives, objectives, key results, releases, release groups, users, companies, notes, members, teams and team members of a Productboard workspace through its REST API v2 (a config file, with hooks) |
| [Inlet source: Productive](source-productive) | `rosetta-studio.inlet-source-productive` | `inlet/source-productive` | Productive projects, people, companies, deals, tasks and time entries (a config file) |
| [Inlet source: Qualtrics](source-qualtrics) | `rosetta-studio.inlet-source-qualtrics` | `inlet/source-qualtrics` | Reads surveys, survey questions, survey responses, distributions and, if you choose, users, groups, XM Directory directories, mailing lists and contacts of a Qualtrics account; responses incremental on their last modified date. (a config file, with hooks) |
| [Inlet source: QuickBooks Online](source-quickbooks) | `rosetta-studio.inlet-source-quickbooks` | `inlet/source-quickbooks` | Reads customers, vendors, items, accounts, invoices, payments, bills and purchases of a QuickBooks Online company (a config file, with hooks) |
| [Inlet source: Ramp](source-ramp) | `rosetta-studio.inlet-source-ramp` | `inlet/source-ramp` | Reads the business, users, departments, locations, cards, funds, spend programs, card transactions, reimbursements, bills, vendors, receipts, statements and transfers of a Ramp business (a config file) |
| [Inlet source: Raygun](source-raygun) | `rosetta-studio.inlet-source-raygun` | `inlet/source-raygun` | Raygun applications, error groups, deployments, customers and pages (a config file) |
| [Inlet source: Razorpay](source-razorpay) | `rosetta-studio.inlet-source-razorpay` | `inlet/source-razorpay` | Reads the payments, orders, refunds, customers, settlements, invoices, plans and subscriptions of a Razorpay account (a config file) |
| [Inlet source: Re:amaze](source-reamaze) | `rosetta-studio.inlet-source-reamaze` | `inlet/source-reamaze` | Re:amaze conversations, messages, contacts, staff and channels (a config file) |
| [Inlet source: Recharge](source-recharge) | `rosetta-studio.inlet-source-recharge` | `inlet/source-recharge` | Reads customers, addresses, subscriptions, one-time products, charges, orders, discounts and plans of a Recharge store (a config file) |
| [Inlet source: Recruitee](source-recruitee) | `rosetta-studio.inlet-source-recruitee` | `inlet/source-recruitee` | Reads the job offers, candidates, their placements and the departments of a Recruitee company (a config file) |
| [Inlet source: Recurly](source-recurly) | `rosetta-studio.inlet-source-recurly` | `inlet/source-recurly` | Reads accounts, subscriptions, invoices, line items, transactions, plans, add-ons, coupons and credit payments of a Recurly site (a config file) |
| [Inlet source: Reddit Ads](source-reddit-ads) | `rosetta-studio.inlet-source-reddit-ads` | `inlet/source-reddit-ads` | Reads the campaigns, ad groups, ads and a daily campaign report of a Reddit Ads account (a config file) |
| [Inlet source: Redmine](source-redmine) | `rosetta-studio.inlet-source-redmine` | `inlet/source-redmine` | Redmine projects, issues, time entries, versions, trackers, issue statuses and users (a config file) |
| [Inlet source: Remote](source-remote) | `rosetta-studio.inlet-source-remote` | `inlet/source-remote` | Reads the employments, time off, expenses and incentives of a Remote (remote.com) company (a config file) |
| [Inlet source: Render](source-render) | `rosetta-studio.inlet-source-render` | `inlet/source-render` | Render services with deploys and custom domains, workspaces, Postgres and Key Value instances, and projects (a config file) |
| [Inlet source: Reply.io](source-reply-io) | `rosetta-studio.inlet-source-reply-io` | `inlet/source-reply-io` | Reply.io sequences, people, email accounts and templates (a config file) |
| [Inlet source: Rippling](source-rippling) | `rosetta-studio.inlet-source-rippling` | `inlet/source-rippling` | Reads the employees, departments, teams, levels, work locations and leave requests of a Rippling company (a config file) |
| [Inlet source: Rollbar](source-rollbar) | `rosetta-studio.inlet-source-rollbar` | `inlet/source-rollbar` | Reads items, occurrences, deploys and environments of a Rollbar project and, with an account access token, the account's projects, teams, users and team memberships (a config file) |
| [Inlet source: Sage HR](source-sage-hr) | `rosetta-studio.inlet-source-sage-hr` | `inlet/source-sage-hr` | Reads the employees, past employees, teams, positions, leave policies and leave requests of a Sage HR company (a config file) |
| [Inlet source: Sage Intacct](source-sage-intacct) | `rosetta-studio.inlet-source-sage-intacct` | `inlet/source-sage-intacct` | Reads the customers, vendors, general ledger accounts, AR invoices, AP bills and journal entries of a Sage Intacct company (a config file, with hooks) |
| [Inlet source: Salesflare](source-salesflare) | `rosetta-studio.inlet-source-salesflare` | `inlet/source-salesflare` | Salesflare accounts, contacts, opportunities, tasks, users, pipelines and tags (a config file) |
| [Inlet source: Salesforce](source-salesforce) | `rosetta-studio.inlet-source-salesforce` | `inlet/source-salesforce` | Reads standard and custom objects of a Salesforce org |
| [Inlet source: Salesloft](source-salesloft) | `rosetta-studio.inlet-source-salesloft` | `inlet/source-salesloft` | Reads people, accounts, cadences, cadence memberships, calls, emails, notes, users, steps and person stages of a Salesloft team (a config file) |
| [Inlet source: Sanity](source-sanity) | `rosetta-studio.inlet-source-sanity` | `inlet/source-sanity` | Reads the documents and assets of a Sanity dataset, and the project's datasets (a config file) |
| [Inlet source: SavvyCal](source-savvycal) | `rosetta-studio.inlet-source-savvycal` | `inlet/source-savvycal` | SavvyCal events and scheduling links (a config file) |
| [Inlet source: Segment](source-segment) | `rosetta-studio.inlet-source-segment` | `inlet/source-segment` | Reads the sources, destinations, warehouses, tracking plans, users and (on Business plans) the audit trail of a Segment workspace (a config file) |
| [Inlet source: Sendcloud](source-sendcloud) | `rosetta-studio.inlet-source-sendcloud` | `inlet/source-sendcloud` | Sendcloud parcels and shipping methods (a config file) |
| [Inlet source: SendGrid](source-sendgrid) | `rosetta-studio.inlet-source-sendgrid` | `inlet/source-sendgrid` | Reads contact lists, segments, single sends, templates, suppressions and daily email stats of a SendGrid account (a config file) |
| [Inlet source: Sentry](source-sentry) | `rosetta-studio.inlet-source-sentry` | `inlet/source-sentry` | Reads issues, error events, projects, releases, teams, members and repositories of a Sentry organization (sentry.io or self-hosted) (a config file) |
| [Inlet source: ServiceNow](source-servicenow) | `rosetta-studio.inlet-source-servicenow` | `inlet/source-servicenow` | Reads the incidents, problems, change requests, requested items, users and groups of a ServiceNow instance through the Table API (a config file) |
| [Inlet source: SFTP files](source-sftp) | `rosetta-studio.inlet-source-sftp` | `inlet/source-sftp` | Reads CSV and JSON files from a folder on an SFTP server |
| [Inlet source: ShipBob](source-shipbob) | `rosetta-studio.inlet-source-shipbob` | `inlet/source-shipbob` | Reads the orders, products, inventory, fulfillment centers and channels of a ShipBob account (a config file) |
| [Inlet source: Shippo](source-shippo) | `rosetta-studio.inlet-source-shippo` | `inlet/source-shippo` | Reads the shipments, labels, orders, refunds and carrier accounts of a Shippo account (a config file) |
| [Inlet source: ShipStation](source-shipstation) | `rosetta-studio.inlet-source-shipstation` | `inlet/source-shipstation` | Reads the orders, shipments, stores, carriers and warehouses of a ShipStation account (a config file, with hooks) |
| [Inlet source: Shopify](source-shopify) | `rosetta-studio.inlet-source-shopify` | `inlet/source-shopify` | Reads orders, line items, products, variants, customers, collections and locations of a Shopify store |
| [Inlet source: Shortcut](source-shortcut) | `rosetta-studio.inlet-source-shortcut` | `inlet/source-shortcut` | Reads the stories, epics, iterations, workflows, labels and members of a Shortcut workspace (a config file) |
| [Inlet source: Simple Analytics](source-simple-analytics) | `rosetta-studio.inlet-source-simple-analytics` | `inlet/source-simple-analytics` | Simple Analytics daily pageviews and visitors, with pages, referrers and countries by day (a config file) |
| [Inlet source: Slack](source-slack) | `rosetta-studio.inlet-source-slack` | `inlet/source-slack` | Reads users, channels, channel members and messages of a Slack workspace (a config file, with hooks) |
| [Inlet source: Smartlook](source-smartlook) | `rosetta-studio.inlet-source-smartlook` | `inlet/source-smartlook` | Smartlook events, funnels and sessions (a config file) |
| [Inlet source: SmartRecruiters](source-smartrecruiters) | `rosetta-studio.inlet-source-smartrecruiters` | `inlet/source-smartrecruiters` | Reads the jobs, candidates and users of a SmartRecruiters company (a config file) |
| [Inlet source: Smartsheet](source-smartsheet) | `rosetta-studio.inlet-source-smartsheet` | `inlet/source-smartsheet` | Reads the rows of your Smartsheet sheets (with each sheet's own columns), the sheets and their columns, workspaces, reports, dashboards, users and groups (a config file, with hooks) |
| [Inlet source: Smile.io](source-smile-io) | `rosetta-studio.inlet-source-smile-io` | `inlet/source-smile-io` | Reads the customers, points transactions, rewards and points products of a Smile.io loyalty program (a config file) |
| [Inlet source: Snapchat Ads](source-snapchat-ads) | `rosetta-studio.inlet-source-snapchat-ads` | `inlet/source-snapchat-ads` | Reads organizations, ad accounts, campaigns, ad squads, ads, creatives and daily campaign and ad stats of Snapchat ad accounts (a config file, with hooks) |
| [Inlet source: Snyk](source-snyk) | `rosetta-studio.inlet-source-snyk` | `inlet/source-snyk` | Reads organizations, groups, projects, targets, issues, organization memberships and container images of the Snyk organizations an API token can read (a config file) |
| [Inlet source: SparkPost](source-sparkpost) | `rosetta-studio.inlet-source-sparkpost` | `inlet/source-sparkpost` | Reads the message events (injections, deliveries, opens, clicks, bounces ...), templates, sending domains, recipient lists and suppression list of a SparkPost account (a config file) |
| [Inlet source: SQL Server](source-sqlserver) | `rosetta-studio.inlet-source-sqlserver` | `inlet/source-sqlserver` | Reads SQL Server, Azure SQL Database or Managed Instance with its own driver |
| [Inlet source: Square](source-square) | `rosetta-studio.inlet-source-square` | `inlet/source-square` | Reads locations, payments, refunds, orders, customers, catalog objects, team members, invoices and inventory counts of a Square seller account (a config file) |
| [Inlet source: Squarespace](source-squarespace) | `rosetta-studio.inlet-source-squarespace` | `inlet/source-squarespace` | Reads the orders, transactions, products, inventory and customer profiles of a Squarespace site (a config file) |
| [Inlet source: StatusCake](source-statuscake) | `rosetta-studio.inlet-source-statuscake` | `inlet/source-statuscake` | StatusCake uptime checks with history and alerts, SSL, page speed and heartbeat checks, and contact groups (a config file) |
| [Inlet source: Statuspage](source-statuspage) | `rosetta-studio.inlet-source-statuspage` | `inlet/source-statuspage` | Reads pages, components, component groups, incidents and their updates, subscribers, metrics, incident templates and, if you choose, page access users and groups of Atlassian Statuspage (a config file) |
| [Inlet source: Storyblok](source-storyblok) | `rosetta-studio.inlet-source-storyblok` | `inlet/source-storyblok` | Reads the stories, components, assets, datasources and tags of a Storyblok space (a config file) |
| [Inlet source: Stripe](source-stripe) | `rosetta-studio.inlet-source-stripe` | `inlet/source-stripe` | Reads customers, charges, payments, invoices, subscriptions and more from Stripe (a config file) |
| [Inlet source: SurveyMonkey](source-surveymonkey) | `rosetta-studio.inlet-source-surveymonkey` | `inlet/source-surveymonkey` | Reads surveys, questions, collectors, responses and contacts of a SurveyMonkey account (a config file) |
| [Inlet source: Survicate](source-survicate) | `rosetta-studio.inlet-source-survicate` | `inlet/source-survicate` | Survicate surveys, questions and responses (a config file) |
| [Inlet source: Tally](source-tally) | `rosetta-studio.inlet-source-tally` | `inlet/source-tally` | Reads the forms, form submissions and workspaces of a Tally account (a config file) |
| [Inlet source: Teachable](source-teachable) | `rosetta-studio.inlet-source-teachable` | `inlet/source-teachable` | Reads the courses, students, transactions and pricing plans of a Teachable school (a config file) |
| [Inlet source: Teamtailor](source-teamtailor) | `rosetta-studio.inlet-source-teamtailor` | `inlet/source-teamtailor` | Reads the candidates, job applications, jobs, stages, users, departments and locations of a Teamtailor company (a config file) |
| [Inlet source: Teamwork](source-teamwork) | `rosetta-studio.inlet-source-teamwork` | `inlet/source-teamwork` | Reads the projects, tasks, milestones, time entries, people and companies of a Teamwork site (a config file) |
| [Inlet source: Thinkific](source-thinkific) | `rosetta-studio.inlet-source-thinkific` | `inlet/source-thinkific` | Reads the users, courses, enrollments, orders and products of a Thinkific school (a config file) |
| [Inlet source: Tidio](source-tidio) | `rosetta-studio.inlet-source-tidio` | `inlet/source-tidio` | Tidio contacts, operators, departments and tickets (a config file) |
| [Inlet source: TikTok Ads](source-tiktok-ads) | `rosetta-studio.inlet-source-tiktok-ads` | `inlet/source-tiktok-ads` | Reads advertisers, campaigns, ad groups, ads and daily campaign and ad reports of TikTok advertiser accounts (a config file, with hooks) |
| [Inlet source: Tito](source-tito) | `rosetta-studio.inlet-source-tito` | `inlet/source-tito` | Tito registrations, tickets and releases (a config file) |
| [Inlet source: Toast](source-toast) | `rosetta-studio.inlet-source-toast` | `inlet/source-toast` | Reads the orders, employees, jobs, dining options and revenue centers of a Toast restaurant (a config file, with hooks) |
| [Inlet source: Todoist](source-todoist) | `rosetta-studio.inlet-source-todoist` | `inlet/source-todoist` | Reads projects, archived projects, collaborators, sections, active tasks, completed tasks, labels, project comments and, if you choose, task comments and the activity log of a Todoist account (a config file) |
| [Inlet source: Toggl Track](source-toggl) | `rosetta-studio.inlet-source-toggl` | `inlet/source-toggl` | Reads the user, organizations, workspaces, workspace users, groups, projects, clients, tags, tasks and time entries (whole workspaces, through the Reports API) of a Toggl Track account (a config file, with hooks) |
| [Inlet source: Trello](source-trello) | `rosetta-studio.inlet-source-trello` | `inlet/source-trello` | Reads boards, lists, cards, checklists, labels, members and actions of your Trello boards (a config file) |
| [Inlet source: Trengo](source-trengo) | `rosetta-studio.inlet-source-trengo` | `inlet/source-trengo` | Trengo users, teams, channels, contacts, tickets and ticket messages (a config file) |
| [Inlet source: Twilio](source-twilio) | `rosetta-studio.inlet-source-twilio` | `inlet/source-twilio` | Reads messages, calls, recordings, phone numbers and daily usage of a Twilio account (a config file) |
| [Inlet source: Typeform](source-typeform) | `rosetta-studio.inlet-source-typeform` | `inlet/source-typeform` | Reads workspaces, forms, form fields and responses of a Typeform account (a config file) |
| [Inlet source: Umami](source-umami) | `rosetta-studio.inlet-source-umami` | `inlet/source-umami` | Umami Cloud websites, daily pageviews and visits, sessions and events (a config file) |
| [Inlet source: UptimeRobot](source-uptimerobot) | `rosetta-studio.inlet-source-uptimerobot` | `inlet/source-uptimerobot` | Reads the monitors, monitor logs, alert contacts, maintenance windows and status pages of an UptimeRobot account (a config file) |
| [Inlet source: Userflow](source-userflow) | `rosetta-studio.inlet-source-userflow` | `inlet/source-userflow` | Userflow users, groups, content and content sessions (a config file) |
| [Inlet source: UserVoice](source-uservoice) | `rosetta-studio.inlet-source-uservoice` | `inlet/source-uservoice` | UserVoice suggestions, comments, users, forums, categories, labels and statuses (a config file) |
| [Inlet source: Vercel](source-vercel) | `rosetta-studio.inlet-source-vercel` | `inlet/source-vercel` | Reads the signed-in user, teams, projects, deployments, project environment variable names (never their values), domains, aliases, webhooks and, for a team, its members from Vercel (a config file) |
| [Inlet source: Vimeo](source-vimeo) | `rosetta-studio.inlet-source-vimeo` | `inlet/source-vimeo` | Reads the videos, folders and showcases of a Vimeo account (a config file) |
| [Inlet source: Vitally](source-vitally) | `rosetta-studio.inlet-source-vitally` | `inlet/source-vitally` | Reads the accounts, organizations, users, admins, notes, tasks, conversations and NPS responses of a Vitally workspace (a config file) |
| [Inlet source: Vultr](source-vultr) | `rosetta-studio.inlet-source-vultr` | `inlet/source-vultr` | Vultr instances, bare metal servers, block storage, Kubernetes clusters, load balancers, snapshots, billing history and invoices (a config file) |
| [Inlet source: Wave](source-wave) | `rosetta-studio.inlet-source-wave` | `inlet/source-wave` | Reads the businesses, customers, invoices, products and services, chart of accounts and vendors of a Wave account (a config file, with hooks) |
| [Inlet source: Webflow](source-webflow) | `rosetta-studio.inlet-source-webflow` | `inlet/source-webflow` | Reads sites, pages, components, CMS collections, their fields and items, assets, forms, form submissions and webhooks of your Webflow sites, and, if you choose, ecommerce products, SKUs and orders (a config file) |
| [Inlet source: Wistia](source-wistia) | `rosetta-studio.inlet-source-wistia` | `inlet/source-wistia` | Reads the medias, projects and viewing events of a Wistia account (a config file) |
| [Inlet source: WooCommerce](source-woocommerce) | `rosetta-studio.inlet-source-woocommerce` | `inlet/source-woocommerce` | Reads orders, order line items, products, product variations, product categories, customers, coupons and refunds of a WooCommerce store (a config file, with hooks) |
| [Inlet source: Woodpecker](source-woodpecker) | `rosetta-studio.inlet-source-woodpecker` | `inlet/source-woodpecker` | Woodpecker campaigns, prospects and campaign prospects (a config file) |
| [Inlet source: WordPress](source-wordpress) | `rosetta-studio.inlet-source-wordpress` | `inlet/source-wordpress` | Reads the posts, pages, comments, categories, tags, users and media of a WordPress site (a config file) |
| [Inlet source: Workable](source-workable) | `rosetta-studio.inlet-source-workable` | `inlet/source-workable` | Reads jobs, candidates, job activities, members, external recruiters, pipeline stages, disqualification reasons, events and, if you choose, departments and requisitions of a Workable account (a config file, with hooks) |
| [Inlet source: Wrike](source-wrike) | `rosetta-studio.inlet-source-wrike` | `inlet/source-wrike` | Reads the account, contacts, spaces, folders, projects, tasks, time logs, comments, workflows, custom statuses and custom fields of a Wrike account (a config file, with hooks) |
| [Inlet source: Wufoo](source-wufoo) | `rosetta-studio.inlet-source-wufoo` | `inlet/source-wufoo` | Wufoo forms, form fields, entries, reports and users (a config file) |
| [Inlet source: Xero](source-xero) | `rosetta-studio.inlet-source-xero` | `inlet/source-xero` | Reads contacts, invoices, credit notes, payments, bank transactions, accounts and items of a Xero organisation (a config file, with hooks) |
| [Inlet source: Yotpo](source-yotpo) | `rosetta-studio.inlet-source-yotpo` | `inlet/source-yotpo` | Reads the reviews and products of a Yotpo store (a config file, with hooks) |
| [Inlet source: YouTrack](source-youtrack) | `rosetta-studio.inlet-source-youtrack` | `inlet/source-youtrack` | Reads the issues, projects, users, work items and tags of a YouTrack instance (a config file) |
| [Inlet source: YouTube Analytics](source-youtube-analytics) | `rosetta-studio.inlet-source-youtube-analytics` | `inlet/source-youtube-analytics` | Reads the channel, its videos and daily channel, video, country, traffic source, playback location, device and audience reports of a YouTube channel (a config file, with hooks) |
| [Inlet source: Zammad](source-zammad) | `rosetta-studio.inlet-source-zammad` | `inlet/source-zammad` | Zammad users, organizations, groups, tickets and ticket articles (a config file) |
| [Inlet source: Zendesk Sell](source-zendesk-sell) | `rosetta-studio.inlet-source-zendesk-sell` | `inlet/source-zendesk-sell` | Reads the contacts, leads, deals, tasks, users, pipelines and stages of a Zendesk Sell account (full refresh). (a config file) |
| [Inlet source: Zendesk Support](source-zendesk) | `rosetta-studio.inlet-source-zendesk` | `inlet/source-zendesk` | Reads tickets, comments, users, organizations, groups, ticket fields and satisfaction ratings (a config file) |
| [Inlet source: Zenefits](source-zenefits) | `rosetta-studio.inlet-source-zenefits` | `inlet/source-zenefits` | Reads the people, employments, departments, locations, vacation types and vacation requests of a Zenefits company (a config file) |
| [Inlet source: Zoho Books](source-zoho-books) | `rosetta-studio.inlet-source-zoho-books` | `inlet/source-zoho-books` | Reads the contacts, invoices, bills, items, customer payments, expenses and chart of accounts of a Zoho Books organization (a config file, with hooks) |
| [Inlet source: Zoho CRM](source-zoho-crm) | `rosetta-studio.inlet-source-zoho-crm` | `inlet/source-zoho-crm` | Reads leads, contacts, accounts, deals, tasks, calls, meetings, products and users of a Zoho CRM organisation (a config file, with hooks) |
| [Inlet source: Zoho Desk](source-zoho-desk) | `rosetta-studio.inlet-source-zoho-desk` | `inlet/source-zoho-desk` | Reads tickets, contacts, accounts, agents, departments, products and tasks of a Zoho Desk organization in any Zoho data center (a config file, with hooks) |
| [Inlet source: Zoho Invoice](source-zoho-invoice) | `rosetta-studio.inlet-source-zoho-invoice` | `inlet/source-zoho-invoice` | Reads the contacts, invoices, estimates, items, customer payments and expenses of a Zoho Invoice organization (a config file, with hooks) |
| [Inlet source: Zoom](source-zoom) | `rosetta-studio.inlet-source-zoom` | `inlet/source-zoom` | Reads users, groups, scheduled meetings and cloud recordings of a Zoom account (a config file, with hooks) |
| [Inlet source: Zuora](source-zuora) | `rosetta-studio.inlet-source-zuora` | `inlet/source-zuora` | Reads accounts, contacts, subscriptions, rate plans and charges, the product catalog, invoices and invoice items, credit memos, payments, refunds and usage of a Zuora tenant (a config file) |
<!-- inlet-list end -->

Each source is its own extension, so a user installs only the connectors they need, and a connector can be released on its own.

## How it works

Inlet has three parts: a source/destination protocol, connectors that speak it, and a sync engine between them. All of it is written from scratch in JavaScript for Rosetta Studio's extension system.

```
 source connector                Inlet core                       destination
 (an extension)                  (rosetta-studio.inlet)               (a Studio connection)

 spec()      ──────────────▶  the form in the Inlet screen
 check(config)  ───────────▶  Test source
 discover(config) ─────────▶  the streams table (catalog)
 read(config, catalog, state) ─▶ RECORD / STATE / LOG / TRACE ─▶  write(): stage table,
                                  runner saves the STATE           commit, then STATE back
                                  the destination hands back
```

- **Spec.** A connector describes its settings as JSON Schema. The Inlet screen draws the form from it, fills in defaults and checks the values. Fields marked `secret: true` go to Studio's keystore, never into a file.
- **Check.** Tests the settings ("Test source" in the screen).
- **Discover.** Lists the streams (tables) with their columns as JSON Schema, the sync modes they support, their primary key and a suggested cursor.
- **Configured catalog.** What the user picked: which streams, and for each one a **sync mode** (full refresh or incremental, with a cursor column) and a **destination sync mode** (overwrite, append, or append with dedup on a primary key).
- **Read.** The source yields messages: `RECORD` (one row), `STATE` (a checkpoint: the cursor value up to which everything was read), `LOG`, and `TRACE` (stream started, running, complete or incomplete; errors with whether the user can fix them).
- **Write.** The destination puts records into a stage table and moves them into the final table at each checkpoint. Only then does it pass the `STATE` back, and only then does Inlet save it. If a sync stops halfway, the next one starts from the last committed checkpoint, so no row is lost; with dedup, no row is doubled either. Overwrite replaces the table only when the stream completes, so a failed sync leaves the old table in place.
- **State.** Saved per stream. A full refresh stream keeps none. **Reset cursors** on a connection's page clears it, so the next sync reads everything again.

The destination built into the core writes through Studio's own connection layer, so every database Studio or a database extension connects to is a possible target. DuckDB is tested end to end; PostgreSQL, Snowflake, MySQL, SQL Server and BigQuery follow their documented SQL and are not tested yet.

## Writing a source connector

### As a config

Most web API sources need no code: a `connector.json` says the form, the sign-in, and for each stream the request, where the records are, the columns, the paging and how to read only what changed, and the core's connector engine runs it. The Zendesk Support, Stripe, GitHub, Airtable, Freshdesk, Pipedrive, Mailchimp, Klaviyo, Asana, Trello, ClickUp, Typeform, Twilio, SendGrid, PayPal, Square, GitLab, Confluence, Chargebee, Recurly, Front, BigCommerce, Recharge, Calendly, SurveyMonkey, Greenhouse, Harvest, Sentry, PagerDuty, Bitbucket, ActiveCampaign, Brevo, Customer.io, Help Scout, Freshsales, Okta, Datadog, Salesloft, Apollo, Copper, Attio, Kustomer, Pendo, Todoist, Coda, Webflow, Contentful, Plausible, Lever, Paddle, Adyen, Zuora, Ramp and Brex sources are built this way; Notion, Intercom, QuickBooks Online, Slack, monday.com, Linear, Zoom, Xero, WooCommerce, Mixpanel, Amplitude, LinkedIn Ads, TikTok Ads, Zoho CRM, Microsoft Advertising, Snapchat Ads, Pinterest Ads, Google Search Console, YouTube Analytics, Braintree, Gorgias, BambooHR, Iterable, Close, Smartsheet, Wrike, New Relic, Auth0, Dropbox, Box, Basecamp, Miro, Gong, Outreach, Marketo, Zoho Desk, Drift, Constant Contact, Campaign Monitor, CircleCI, Azure DevOps, PostHog, Workable, Etsy, Magento, PrestaShop, FreshBooks and Gusto add a few lines of code in hooks. [core/CONNECTORS.md](core/CONNECTORS.md) describes the format; `npm run new:inlet-source -- acme-crm "Acme CRM"` at the repository root starts a new one with its manifest, the `main.js` that registers the config, a test and its `listing.json`. A source adds files only inside its own folder (and its zip in `dist/`): the Inlet entries of `registry.json` and the Inlet tables in the README files and `TESTING.md` are built from each folder after merge.

### In code

A connector is an extension with a main half only. Its `package.json` lists the core as a dependency:

```json
{
  "name": "inlet-source-example",
  "publisher": "you",
  "displayName": "Inlet source: Example",
  "version": "0.1.0",
  "engines": { "rosettaStudio": ">=2.0.0" },
  "main": "main.js",
  "extensionDependencies": ["rosetta-studio.inlet"]
}
```

Its `main.js` gets the core's exports, builds a source from the connector kit and registers it. Pushing the registration onto `api.subscriptions` removes the connector when the extension is switched off.

```js
exports.activate = (api) => {
  const inlet = api.extensions.getExports('rosetta-studio.inlet');
  const { Source, Stream } = inlet.kit;

  class Users extends Stream {
    constructor(config) {
      super({
        name: 'users',
        primaryKey: 'id',
        cursorField: ['updated_at'],     // offered as the cursor; the user can pick another field
        recordsSortedByCursor: true,     // so Inlet may checkpoint in the middle of the stream
        jsonSchema: { type: 'object', properties: { id: { type: 'integer' }, name: { type: 'string' }, updated_at: { type: 'string', format: 'date-time' } } },
      });
      this.config = config;
    }

    async *readRecords({ syncMode, cursorField, streamState }) {
      const since = syncMode === 'incremental' && streamState ? streamState.updated_at : null;
      for await (const page of fetchUsers(this.config, since)) yield* page;   // plain objects
    }
  }

  class ExampleSource extends Source {
    constructor() {
      super({ type: 'source-example', displayName: 'Example', description: 'Reads users from Example.' });
    }
    spec() {
      return { connectionSpecification: { type: 'object', required: ['token'], properties: { token: { type: 'string', title: 'API token', secret: true } } } };
    }
    async checkConnection(config) {
      return (await ping(config)) ? [true] : [false, 'The token was refused'];
    }
    async streams(config) {
      return [new Users(config)];
    }
  }

  api.subscriptions.push(inlet.registerSource(new ExampleSource()));
};
```

The kit does the rest: discover, the read loop, state checkpoints every `stateCheckpointInterval` records, stream status and error reporting. A stream can also split its work with `streamSlices()` (date ranges, partitions), and override `getUpdatedState()` when its state is more than the largest cursor value.

For a SQL database, `inlet.kit.createStudioSqlSource({ type, displayName, connection, quote, typeInfo, discover })` gives the whole source. `connection` holds the login fields and an `open(login)` that connects with the source's own bundled driver, so the source needs no Studio connection and no other extension; the connector only says how to list tables and keys and how each column type is read. (Without `connection`, the form asks for a saved Studio connection of the types in `connectionTypes` instead.) The PostgreSQL, MySQL, SQL Server and Oracle sources are built this way.

For a source that reads a SaaS app's web API, `inlet.kit.http` has what such connectors share: `request()` (JSON in and out, retries on 429 and 5xx with the server's Retry-After, errors marked as settings problems or passing ones), `refreshTokenAuth()` (an OAuth 2.0 refresh token, kept until it runs out), `serviceAccountAuth()` (a Google service account key, its token request signed with Node's crypto), and day windows for incremental reports that read the last days again (`dayWindows()`, `reportStartDay()`). The Stripe, Salesforce, Google Ads, Facebook Ads and Google Analytics 4 sources are built on it. For tests, `INLET_HTTP_REDIRECT` sends an API's origin to a local server; [`core/tests/support/recordedApiSource.js`](core/tests/support/recordedApiSource.js) runs a connector end to end against recorded responses.

For a source that reads folders of files, `inlet.kit.files` does the reading: give `files.fileStreams(provider, config.streams)` a provider with `list()` (each file's `path`, `relative` path, `size` and `modified` time) and `open(path)` (a readable stream), and it returns one stream per file group, with CSV, TSV, JSON lines and JSON parsing, gzip, type sampling, the `_file_*` columns and incremental reads by modified time. `files.groupsSpec()` gives the form fields for the groups. The SFTP and Amazon S3 sources are a provider each on top of it.

A source whose columns come from a sample (files, documents) can define `useSchema(jsonSchema)` on its streams: before a stream is read, the core passes it the schema saved in the connection's catalog, which the destination's tables were made from, so values are read to match it.

For SQL databases, `inlet.kit.SqlTableStream` reads a table in stable pages (full refresh) or past a cursor up to a snapshot of its maximum (incremental), and only checkpoints cursor values whose rows have all been read. The DuckDB source is built on it; a connector gives it a small dialect (quoting, literals, how to select and parse a column). `inlet.studio.query(connectionId, sql)` runs SQL on a Studio connection, and `inlet.studio.queryWith(connection, sql)` through any Studio connection type, so a source for a database Studio already connects to bundles no driver.

A source that does not want the kit can give a plain object with `type`, `spec()`, `check(config)`, `discover(config)` and an async generator `read(config, catalog, state)` that yields protocol messages (`inlet.protocol.message` builds them). A destination is registered the same way with `inlet.registerDestination({ type, spec, check, write })`, where `write(config, catalog, messages)` is an async generator that yields each `STATE` once what came before it is stored.

Tests: `node --test` in the connector's folder. The core's [`tests/support/studio.js`](core/tests/support/studio.js) has a stand-in for the extension API and, with `@duckdb/node-api`, a real DuckDB behind Studio's connection layer, so a connector can be tested end to end without the app (see [`source-duckdb/tests/e2e.test.js`](source-duckdb/tests/e2e.test.js)).

## Where the code comes from

Everything in `inlet/` was written for this repository: the protocol (`core/lib/protocol.js`), the connector kit (`core/lib/kit.js`, `core/lib/sql.js`), the connector engine and its config format and expression language (`core/lib/declarative.js`, `core/lib/expr.js`), the destination (`core/lib/destination.js`), the sync engine, storage, scheduler and screen, and the DuckDB source. No third-party code is copied, and the extensions depend on nothing but Rosetta Studio's extension API.
