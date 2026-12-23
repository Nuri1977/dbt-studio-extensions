# Inlet source: Miro

A **Miro** source for [Rosetta Inlet](../core): reads boards, board members, board items, frames, tags and connectors of a Miro team through Miro's **REST API v2** (`https://api.miro.com/v2`), and, on the **Enterprise plan**, organization members, teams, team members and audit logs.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with a few lines of code in [hooks.js](hooks.js) for the sign-in with expiring tokens. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Miro's API reference (developers.miro.com and the OpenAPI specification Miro publishes), in the shape it documents. This source has **not been run against a real Miro team yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-miro-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Miro**, and fill in the form.

## Signing in

Miro's REST API takes OAuth 2.0 access tokens from a Miro app:

1. In Miro, open **Profile settings → Your apps**, and **Create new app** (a developer team is free to make).
2. Give the app the scope **`boards:read`**. For the Enterprise streams add `organizations:read`, `organizations:teams:read` and `auditlogs:read` (Company Admins only).
3. **Install app and get OAuth token**, and pick the team to read.

Then, with **Sign in with**:

- `access_token`: paste the token Miro shows. Apps without expiring tokens get a token that keeps working.
- `oauth`: for an app with **expiring tokens** (access tokens last one hour, refresh tokens 60 days unused): paste the app's **client ID** and **client secret** and the **refresh token** you got with the first access token. Miro replaces the refresh token every time it is used, and the old one stops working; the sign-in hook keeps the newest in Studio's keystore and uses it next time, so the setting does not need to change. Pasting a new refresh token starts again from that one.

**Test source** calls `GET /v1/oauth-token`, names the user and team of the token, and stops if the token has no `boards:read` scope. Secrets are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Sign in with | `access_token` | `access_token`: a token you paste. `oauth`: client ID, secret and refresh token of an app with expiring tokens. |
| Access token | none | `access_token` only. |
| Client ID, Client secret, Refresh token | none | `oauth` only. |
| Team ID | every board the token can see | Read the boards of this team (the `team.id` of `GET /v1/oauth-token`). |
| Organization ID (Enterprise) | none | Also read organization members, teams, team members and audit logs. Enterprise plan, Company Admin only. |
| Audit log days (Enterprise) | `89` | The first sync reads audit logs of this many days back (Miro keeps 90 days in the API). |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `boards` | `GET /v2/boards?team_id=…` | `id` | Full refresh |
| `board_members` | `GET /v2/boards/{id}/members` | `board_id`, `id` | Full refresh |
| `board_items` | `GET /v2/boards/{id}/items` (every type) | `board_id`, `id` | Full refresh |
| `frames` | `GET /v2/boards/{id}/items?type=frame` | `board_id`, `id` | Full refresh |
| `tags` | `GET /v2/boards/{id}/tags` | `board_id`, `id` | Full refresh |
| `connectors` | `GET /v2/boards/{id}/connectors` (the lines between items) | `board_id`, `id` | Full refresh |
| `organization_members` | `GET /v2/orgs/{org}/members` | `id` | Full refresh (Enterprise) |
| `teams` | `GET /v2/orgs/{org}/teams` | `id` | Full refresh (Enterprise) |
| `team_members` | `GET /v2/orgs/{org}/teams/{id}/members` | `team_id`, `id` | Full refresh (Enterprise) |
| `audit_logs` | `GET /v2/audit/logs` | `id` | Incremental on `created_at` (Enterprise) |

- Miro's API has no "changed since" filter for boards or their contents, so those streams are read whole each sync (full refresh replaces them, so deleted items leave the warehouse too). Each board takes at least one request per board stream.
- Boards, board members and tags are paged by offset (50 a page); items, frames and connectors by Miro's cursor (50 a page); the Enterprise lists by cursor (100 a page).
- **Board items** keep `type` (`sticky_note`, `shape`, `text`, `card`, `frame`, `image`, `document`, `embed`, `app_card` ...), `content` (the HTML text of sticky notes, shapes and texts), `title` (of cards, frames, documents, images), the whole type-specific `data` (JSON), position, size, rotation, the parent frame (`parent_id`), and who made and last changed it, and when. Frames are items too; the `frames` table lists them alone, with their format and type.
- **Audit logs** are asked for with `createdAfter` (the saved cursor, or the start of the window) and `createdBefore` (the time the sync started), oldest first; Miro keeps 90 days, so a first sync reads at most the last 89 days. The record at the cursor may be read again.
- Without a **Team ID**, Miro lists every board the token can see, in its own order (last opened), which can change while a sync pages through it; set the team for a steady order.
- On the Enterprise plan a Company Admin with Content Admin rights sees private boards in the list, but Miro refuses to show their contents, so reading their items fails the sync. Use a token of a user who is a member of the boards to read.
- Rate limits (HTTP 429, Miro's credit-based limits) are waited out and retried.
- Left out for now: groups of items, mind map nodes (an experimental endpoint), app metrics, spaces (projects) and their members, organization settings, the SCIM endpoints, and board exports and legal holds (eDiscovery).

## Tests

- `npm test`: the config has no problems, the settings and their problems, both sign-ins, the sign-in hook (a replaced refresh token kept in the keystore and used next time), which streams are offered with and without an organization ID, the requests (offset and cursor paging, escaped board IDs, the audit log window), row mapping, **Test source** (a pasted token, a refused token, a token without `boards:read`), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: Miro's token endpoint (a new refresh token on every refresh, the old one refused afterwards) and 55 boards with 109 members, 1,485 items (176 frames; up to 51 a board), 54 tags and 81 connectors, and an Enterprise organization with 230 members, 3 teams (422 team members) and 450 audit logs (94 older than the window), with offset and cursor paging and one 429) through the Inlet core into a DuckDB warehouse: check, refused refresh token, discover, a first sync (2,971 rows over 10 streams), a new board, new and edited items, a new tag and member, new audit logs, and an incremental sync signed in with the kept refresh token only (6 audit log rows; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Miro's own API reference, in the shape it documents; it was not captured from a real team.
- **Not tested against a real Miro team yet**, and not yet run in the desktop app. A run with a real team may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
