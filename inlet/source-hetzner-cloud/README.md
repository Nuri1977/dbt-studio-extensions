# Inlet source: Hetzner Cloud

Reads the servers, volumes, networks, load balancers, firewalls, primary IPs, certificates and snapshots of a [Hetzner Cloud](https://www.hetzner.com/cloud) project into a warehouse, through Hetzner's Cloud API (`https://api.hetzner.cloud/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Hetzner Cloud's API documentation, in the shape it documents. This source has **not been run against a real Hetzner Cloud account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-hetzner-cloud-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Hetzner Cloud**, and fill in the form.

## Signing in

1. **API token**: in the Hetzner Cloud Console, open the project → **Security → API tokens → Generate API token**, with **Read** permission. A token reads one project, so add a connection for each project.

**Test source** counts the project's servers. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API token | required | Kept in Studio's keystore. In the Hetzner Cloud Console, open the project → Security → API tokens → Generate API token, with Read permission. A token reads one project. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `servers` | `id` |  | Servers, with their type, datacenter, image, network and traffic |
| `volumes` | `id` |  | Volumes |
| `networks` | `id` |  | Private networks, with subnets and routes as JSON |
| `load_balancers` | `id` |  | Load balancers, with services and targets as JSON |
| `firewalls` | `id` |  | Firewalls, with rules and what they apply to as JSON |
| `primary_ips` | `id` |  | Primary IPs |
| `certificates` | `id` |  | TLS certificates |
| `snapshots` | `id` |  | Snapshot images |

Every stream is read whole on each sync, 50 rows a page (Hetzner's most).

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
