# Inlet source: Trello

A **Trello** source for [Rosetta Inlet](../core): reads boards, lists, cards, checklists, labels, members and actions from Trello through Trello's REST API (`https://api.trello.com/1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-trello-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Trello**, and fill in the form.

## Signing in

An API key and a token. Make a Power-Up in the Trello Power-Up admin portal (trello.com/power-ups/admin), open its **API key** page, copy the key, then follow the **Token** link next to it to make a token for your Trello user. The key and token go in an `Authorization: OAuth …` header, never in the address. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | The API key of a Power-Up you made in the Trello Power-Up admin portal (trello.com/power-ups/admin → your Power-Up → API key). |
| Token | required | A token made for that key with read access (the Token link next to the API key). It reads what your Trello user can see. Kept in Studio's keystore. |
| Boards | none | Only these boards, by their ID (the 24 characters in the board's JSON, not the short link), separated by commas. Empty for every board you are a member of. |
| Closed boards | `false` | Also read boards that are closed (archived). |
| Start date | none | Actions on or after this day (YYYY-MM-DD). Empty for all history. |

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `boards` | `GET /members/me/boards` | `id` | full refresh |
| `lists` | `GET /boards/{id}/lists` | `id` | full refresh |
| `cards` | `GET /boards/{id}/cards/all` | `id` | full refresh |
| `checklists` | `GET /boards/{id}/checklists` | `id` | full refresh |
| `labels` | `GET /boards/{id}/labels` | `id` | full refresh |
| `members` | `GET /boards/{id}/members` | `board_id, id` | full refresh |
| `actions` | `GET /boards/{id}/actions` | `id` | `date` |

- Cards, lists, checklists, labels and members are read in full on every sync (Trello has no "changed since" filter for them); `date_last_activity` says when a card last changed.
- Actions (the board's history: card moves, comments, check items) are incremental by `date`, read newest first, 1,000 at a time with `before`. Comments are actions of type `commentCard`, with their text in `text`.
- Closed boards are read only when **Closed boards** is on; closed lists and cards on open boards are always read (`closed` says so).
- Rate limits (HTTP 429) are waited out and retried.

## Tests

- `npm test`: the config has no problems, row and schema mapping, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: three boards (one closed), 8 lists, 170 cards, 23 checklists, 12 labels, 6 members and 2,500 actions (2,300 on one board, three pages of 1,000), and one 429) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (2,721 rows over 7 streams), new and changed data, and an incremental sync (5 new actions; the two new cards in the full refresh). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Trello's own API reference, in the shape it documents; it was not captured from a real board.
- **Not tested against a real Trello board yet**, and not yet run in the desktop app. A run with a real board may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
