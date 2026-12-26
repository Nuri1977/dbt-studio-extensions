# Inlet source: Vultr

Reads the instances, bare metal servers, block storage, Kubernetes clusters, load balancers, snapshots, billing history and invoices of a [Vultr](https://www.vultr.com) account into a warehouse, through Vultr's REST API (`https://api.vultr.com/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Vultr's API documentation, in the shape it documents. This source has **not been run against a real Vultr account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-vultr-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Vultr**, and fill in the form.

## Signing in

1. **API key**: in the Vultr customer portal, **Account → API**: enable the API and copy the key. Vultr only answers the IP addresses on the key's access control list, so add the one Studio runs from.

**Test source** reads your account. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. In the Vultr customer portal, Account → API: enable the API and copy the key. Add the IP address Studio runs from to its access control list. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `instances` | `id` |  | Cloud compute instances |
| `bare_metals` | `id` |  | Bare metal servers |
| `block_storage` | `id` |  | Block storage volumes |
| `kubernetes_clusters` | `id` |  | Kubernetes (VKE) clusters, with their node pools as JSON |
| `load_balancers` | `id` |  | Load balancers, with their instances and forwarding rules as JSON |
| `snapshots` | `id` |  | Snapshots |
| `billing_history` | `id` |  | Billing history: charges, credits and payments |
| `invoices` | `id` |  | Invoices |

Every stream is read whole on each sync, 100 rows a page, following Vultr's `meta.links.next` cursor.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
