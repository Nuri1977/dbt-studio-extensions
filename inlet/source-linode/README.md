# Inlet source: Linode

Reads the instances, volumes, domains, NodeBalancers, Kubernetes (LKE) clusters, invoices and account events of an [Akamai Cloud (Linode)](https://www.linode.com) account into a warehouse, through Linode's REST API (`https://api.linode.com/v4`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Linode's API documentation, in the shape it documents. This source has **not been run against a real Linode account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-linode-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Linode**, and fill in the form.

## Signing in

1. **Personal access token**: in Cloud Manager, your name → **API Tokens → Create a Personal Access Token**, with **Read Only** access to Linodes, Volumes, Domains, NodeBalancers, Kubernetes, Account and Events.

**Test source** reads your own profile. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Personal access token | required | Kept in Studio's keystore. In Cloud Manager, your name → API Tokens → Create a Personal Access Token, with Read Only access to Linodes, Volumes, Domains, NodeBalancers, Kubernetes, Account and Events. |
| Start date | none | Read events created on or after this day (YYYY-MM-DD). Empty for the last 30 days (Linode keeps about 90 days of events). |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `instances` | `id` |  | Compute instances (Linodes), with their IPs, specs and backups |
| `volumes` | `id` |  | Block storage volumes |
| `domains` | `id` |  | DNS domains |
| `nodebalancers` | `id` |  | NodeBalancers (load balancers) |
| `lke_clusters` | `id` |  | Kubernetes (LKE) clusters |
| `invoices` | `id` |  | Invoices |
| `events` | `id` | `created` | Account events, such as an instance booted or a volume made |

Events are read with an `X-Filter` header from an hour before the newest one read, oldest first; the other streams are read whole on each sync, 100 rows a page.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
