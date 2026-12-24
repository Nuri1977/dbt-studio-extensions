# Inlet source: Productboard

A **Productboard** source for [Rosetta Inlet](../core): reads products, components, features, subfeatures, initiatives, objectives, key results, releases, release groups, users, companies, notes, members, teams and team members of a Productboard workspace through the **Productboard REST API v2** (`https://api.productboard.com/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with three small template functions in [hooks.js](hooks.js): the JSON body of an entity search, the page cursor of a next-page link, and the target of a relationship (an entity's parent, a note's customer). It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Productboard's API reference, in the shape it documents. This source has **not been run against a real Productboard workspace yet**, and not yet in the desktop app.

**Why v2.** Productboard deprecated its v1 API (the one with the `X-Version: 1` header and separate `/features`, `/components`, `/products` ... endpoints) and sunset it on July 8, 2026; after that date v1 endpoints no longer answer. This source uses v2 only, where products, components, features, initiatives, objectives, key results, releases, users and companies are all **entities** of one API, told apart by their type.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-productboard-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Productboard**, and fill in the form.

## Signing in

A Productboard **API token** (a personal access token), sent as `Authorization: Bearer <token>`:

1. In Productboard, open **Settings → Integrations → Public APIs → Access Token** and click **+**. API tokens need the **Pro** plan or higher; on the Essentials plan the option is not there.
2. Give it a name (for example `Rosetta Inlet`) and copy the token at once: Productboard shows it only once.
3. Paste it in the form.

The token reads with the rights of the member who made it. Productboard hides personal data unless the token may read it: without that, member and owner emails come as `[redacted]` (and user entity names and emails too). Make the token as a member who may see what you want to sync. Signing in with OAuth 2.0 is not offered yet. The token is kept in Studio's keystore.

**Test source** lists the workspace's entity configurations (`GET /v2/entities/configurations`) and names the entity types it has.

## Settings

| Field | Default | Notes |
|---|---|---|
| API token | required | Kept in Studio's keystore. |
| Start date | none | Read entities and notes updated on or after this day (YYYY-MM-DD). Empty for all of them. Members and teams are always read whole. |
| Entity types | all eleven | Which entity types to read, one stream each. Leave out a type your workspace does not have: Productboard refuses a type the workspace does not have, and the sync would fail on that stream. |
| Minutes to read again | `10` | Each incremental sync also reads entities and notes updated this many minutes before the saved cursor. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `products` | `POST /v2/entities/search` (type `product`) | `id` | Incremental on `updated_at` |
| `components` | the same, type `component` | `id` | Incremental on `updated_at` |
| `features` | the same, type `feature` | `id` | Incremental on `updated_at` |
| `subfeatures` | the same, type `subfeature` | `id` | Incremental on `updated_at` |
| `initiatives` | the same, type `initiative` | `id` | Incremental on `updated_at` |
| `objectives` | the same, type `objective` | `id` | Incremental on `updated_at` |
| `key_results` | the same, type `keyResult` | `id` | Incremental on `updated_at` |
| `releases` | the same, type `release` | `id` | Incremental on `updated_at` |
| `release_groups` | the same, type `releaseGroup` | `id` | Incremental on `updated_at` |
| `users` | the same, type `user` | `id` | Incremental on `updated_at` |
| `companies` | the same, type `company` | `id` | Incremental on `updated_at` |
| `notes` | `GET /v2/notes?updatedFrom=…` | `id` | Incremental on `updated_at` |
| `members` | `GET /v2/members?includeDisabled=true&includeInvitationPending=true` | `id` | Full refresh |
| `teams` | `GET /v2/teams` | `id` | Full refresh |
| `team_members` | `GET /v2/teams/{id}/members` | `team_id`, `member_id` | Full refresh |

- **Paging**: every list answers `{ data, links: { next } }`, where `next` is a URL with an opaque `pageCursor`. The source takes the cursor out of that link and sends the same request again with it (for a search, the same JSON body too), until `next` is null. Productboard gives no page size; it is its own.
- **Entities** are read with the entity search, one type at a time, with the documented `updatedAt.from` filter: the saved cursor less **Minutes to read again**, or the start date; without either, every entity of the type. (The plain entity list, `GET /v2/entities`, has no filter on update time.) Every entity stream has the same columns: name, description (HTML), status, owner, timeframe (dates and granularity), teams, archived, health, work progress, `parent_id` and `parent_type`, the source system and record of an imported entity, the link to it in Productboard, and created and updated times. Users also get `email`. All fields with a value, custom fields included (keyed by their field ID), are kept in `fields` (JSON), and the relationships in the answer in `relationships` (JSON).
- **Parents**: a feature's parent is its component, a subfeature's its feature, a component's its product or component, a key result's its objective, a release's its release group, a user's its company. `parent_id` is read from the relationships in the entity's own answer.
- **Notes** are asked for with `updatedFrom` (inclusive). They come newest first, so the cursor is saved when the read ends. A text note's text is `content` (HTML); a conversation note's parts are `conversation` (JSON). `customer_id` and `customer_type` are the user or company the note is from; the features linked to a note are in `relationships` (JSON, type `link`).
- **Members** are read with disabled and invited members; `teams` holds the IDs of each member's teams.
- Rate limits (HTTP 429, 50 requests a second per token by default) are waited out with Productboard's `Retry-After` and retried.
- Deleted entities and notes are not seen by an incremental sync (the API lists only what exists); a full refresh drops them.
- Left out for now: entity and note configurations (field definitions), field values of relationships, member activities (analytics), Jira and plugin integrations, webhooks, documents and customer scores.

## Tests

- `npm test`: the config has no problems, bearer sign-in (a pasted `Bearer ` prefix is dropped), error texts, the search body (with and without a start), the page cursor (taken out of the link decoded), relationship targets, the entity type setting, notes' `updatedFrom`, members with disabled and invited ones, row mapping, **Test source** (signed in, a refused token, a missing token), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 3 products, 15 components, 260 features, 140 subfeatures, 12 initiatives, 8 objectives, 20 key results, 18 releases, 3 release groups, 230 users, 60 companies, 900 notes, 48 members and 6 teams, with cursor paging, a cursor that is refused with another filter, and one 429) through the Inlet core into a DuckDB warehouse: check, refused token, discover, a first sync (1,575 rows over 15 streams), three new and two changed features, a new user, a renamed company, four new and two changed notes and a new member, and an incremental sync (113 rows: 25 in the incremental streams, the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Productboard's own API reference (REST API v2), in the shape it documents; it was not captured from a real workspace.
- **Not tested against a real Productboard workspace yet**, and not yet run in the desktop app. A run with a real workspace may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
