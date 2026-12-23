# Inlet source: Calendly

A **Calendly** source for [Rosetta Inlet](../core): reads the signed-in user, organization memberships, groups, event types, scheduled events and their invitees, routing forms and their submissions, and (on the Enterprise plan) the activity log of a Calendly account through Calendly's **API v2** (`https://api.calendly.com`), for your whole organization or for your own calendar only.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library.

> **Tested on sample data only.** The tests run against recorded responses written from Calendly's API reference, in the shape it documents. This source has **not been run against a real Calendly account yet**.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-calendly-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Calendly**, and fill in the form.

## Signing in

A personal access token, sent as a Bearer token.

1. Sign in to Calendly. To read the whole organization, sign in as an **owner or admin** of it.
2. Open the profile menu → **Developer** → **Personal access tokens** (if there is no Developer item, manage tokens from the **Integrations** page instead).
3. **Create personal access token**, give it a name and press **Next**.
4. Pick the read scopes: `users:read`, `organizations:read`, `event_types:read`, `scheduled_events:read`, `groups:read` and `routing_forms:read`, and `activity_log:read` if you will read the activity log. Press **Create**.
5. Type the code Calendly emails you, then copy the token (Calendly shows it only once) into the form.

The token is kept in Studio's keystore. Tokens made before Calendly added scopes keep access to everything and need no scopes.

## Settings

| Field | Default | Notes |
|---|---|---|
| Personal access token | required | Kept in Studio's keystore. |
| Read for | `organization` | `organization` reads the events, event types and members of everyone in your organization, and needs an owner's or admin's token (others get *Permission Denied*). `user` reads only your own events, event types and membership; groups and routing forms are left out then. |
| Start date | none | Read only events that start on or after this day (YYYY-MM-DD), and activity log entries from it. Empty for all history. |
| Read the activity log | off | Also read the organization's activity log. Calendly offers it on the Enterprise plan only, to owners and admins, with the `activity_log:read` scope. |
| Minutes to read again | `10` | Each incremental sync of the activity log also reads entries from this many minutes before the saved cursor. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `current_user` | `GET /users/me` | `uri` | Full refresh |
| `organization_memberships` | `GET /organization_memberships` | `uri` | Full refresh |
| `groups` (organization) | `GET /groups` | `uri` | Full refresh |
| `event_types` | `GET /event_types` | `uri` | Full refresh |
| `scheduled_events` | `GET /scheduled_events` | `uri` | Full refresh (from the start date) |
| `scheduled_event_invitees` | `GET /scheduled_events/{uuid}/invitees` | `uri` | Full refresh |
| `routing_forms` (organization) | `GET /routing_forms` | `uri` | Full refresh |
| `routing_form_submissions` (organization) | `GET /routing_form_submissions?form=…` | `uri` | Full refresh |
| `activity_log_entries` (Enterprise, when switched on) | `GET /activity_log_entries` | `uri` | Incremental on `occurred_at` |

- Every list is read 100 to a page (`count=100`, 1,000 for the activity log), following `pagination.next_page` until it is null. The organization (or the user) is taken from `GET /users/me`, so each stream asks for it first.
- Calendly names every record by its URI (`https://api.calendly.com/scheduled_events/<uuid>`), and the source keeps the URI as the key; `scheduled_events.uuid` and `current_user.uuid` are the last part of it. Invitees carry their event's URI in `event`.
- **Why full refresh**: Calendly's lists can be filtered only by an event's start time (`min_start_time`), not by when a record changed, so a cancellation or a no-show on an old event would be missed by an incremental read. Scheduled events are read again from the start date on each sync (future events too), and their invitees are read event by event. Only the activity log has a real time filter (`min_occurred_at`), so it is incremental, oldest first, with a look-back and one copy per key.
- Times are ISO text with microseconds in the API and timestamps with a time zone in the warehouse. Locations, custom questions, questions and answers, tracking (UTM), payments, cancellations, event memberships and guests are JSON; the most used parts (UTM source, medium and campaign, the invitee counts, the location type) are columns too.
- Rate limits: HTTP 429 answers are retried with a growing wait (Calendly sends `X-RateLimit-Reset` rather than `Retry-After`, so the wait does not follow the reset time). Calendly allows 500 requests a minute per user on paid plans and 50 on the free plan; invitees cost one request per event, so the first sync of a large organization can take a few minutes.
- Left out for now: organization invitations, group relationships, availability schedules, busy times, contacts, meeting recaps, webhook subscriptions and data compliance endpoints.

## Tests

- `npm test`: the config has no problems, sign-in, the organization or user switch, paging, rows, the activity log cursor, **Test source** (signed in, refused token, missing scope), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: an admin's organization with 12 members, 3 groups, 15 event types, 260 scheduled events of which 240 start after the start date (24 of them group events with three invitees, 288 invitees in all), 3 routing forms with 35 submissions, 300 activity log entries, and one 429) through the Inlet core into a DuckDB warehouse: check, refused token, discover, a first sync (897 rows over 9 streams), new and changed data (a new member, event type, four events, a cancellation, two submissions, six log entries) and a second sync (618 rows, 7 of them from the incremental activity log). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Calendly's own API reference (API v2), in the shape it documents; it was not captured from a real account. The exact wording of Calendly's error bodies and of its 429 answer is assumed.
- **Not tested against a real Calendly account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
