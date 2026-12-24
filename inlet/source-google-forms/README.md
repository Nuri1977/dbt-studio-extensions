# Inlet source: Google Forms

A **Google Forms** source for [Rosetta Inlet](../core): reads forms, their items and questions, their responses and one row per answer through the **Google Forms API v1** (`https://forms.googleapis.com/v1`), with the forms found through the **Google Drive API v3** (`https://www.googleapis.com/drive/v3`) or given by ID.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with a few small template functions in [hooks.js](hooks.js) that read the Form IDs setting and turn the API's nested items and answers into rows (they send no requests). It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Google's Forms API and Drive API references, in the shape they document. This source has **not been run against a real Google account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-google-forms-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Google Forms**, and fill in the form.

## Signing in

The Forms API has no call that lists forms, so the source asks Google Drive for the files that are forms (`files.list` with `mimeType = 'application/vnd.google-apps.form'`), or reads the forms you name. Either way it needs three read-only scopes:

- `https://www.googleapis.com/auth/forms.body.readonly` (the forms and their questions),
- `https://www.googleapis.com/auth/forms.responses.readonly` (the responses),
- `https://www.googleapis.com/auth/drive.metadata.readonly` (the forms' Drive files: name, owner, times; not their contents).

First, in a Google Cloud project, turn on the **Google Forms API** and the **Google Drive API** (**APIs & Services → Library**). Then pick one way to sign in:

- **Service account key** (best for a team): **IAM & Admin → Service Accounts → Create service account**, then **Keys → Add key → JSON**, and paste the whole file. A service account sees only what is shared with it, so share each form with its email (in the form's editor, **⋮ → Add collaborators**; forms offer no viewer role, so it becomes an editor, though the source only reads). The source asks Google for the three scopes above itself.
- **OAuth refresh token** (reads as you): make an OAuth client (**APIs & Services → Credentials → Create credentials → OAuth client ID**), authorize it once as a user who can open the forms, with the three scopes above, and paste the client ID, client secret and refresh token.

**Test source** asks Drive for one form the account can open (or, with **Form IDs**, reads the first form named), so it checks the sign-in, both APIs and the sharing at once. The key, the client secret and the refresh token are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Sign in with | required | A service account key, or an OAuth client and refresh token. |
| Form IDs | none | Only these forms: IDs or edit links (`https://docs.google.com/forms/d/<form ID>/edit`), separated by commas. Not the responder link (`/forms/d/e/.../viewform`), whose ID the API does not take; the source says so. Empty for every form in Drive that the account can open (not in the trash). |
| Start date | none | Read responses last sent on or after this day (YYYY-MM-DD). Empty for every response. |
| Minutes to read again | `5` | Each incremental sync also reads responses sent this many minutes before the saved cursor. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `form_files` | Drive `GET /drive/v3/files` (forms not in the trash), or `GET /drive/v3/files/{id}` for each given ID | `id` | Full refresh |
| `forms` | `GET /v1/forms/{formId}` | `form_id` | Full refresh |
| `items` | `GET /v1/forms/{formId}`: each item (questions, grids, sections, text, images, videos) | `form_id`, `item_id` | Full refresh |
| `questions` | `GET /v1/forms/{formId}`: each question; a grid gives one question per row | `form_id`, `question_id` | Full refresh |
| `responses` | `GET /v1/forms/{formId}/responses` | `form_id`, `response_id` | Incremental on `last_submitted_time` |
| `answers` | the same list: one row per answer of each response | `form_id`, `response_id`, `question_id` | Incremental on `last_submitted_time` |

- **Paging**: Drive by `pageToken` and `nextPageToken`, 1,000 a page (Drive may send fewer while more follow), oldest form first (`orderBy=createdTime`), with a `fields` list so the owners, times and link come back; responses by `pageToken` and `nextPageToken`, 5,000 a page (the API's most; it may send fewer).
- **Incremental**: responses are asked for with the API's only filter, `timestamp > <time>` (RFC 3339 UTC), from the saved cursor less **Minutes to read again** (or the start date). The API says the filter is on when a response was submitted; the source keeps `last_submitted_time`, which changes when a respondent edits a response and sends it again, so an edited response comes again and replaces the old row. A form whose Drive file was made after where the read starts is read whole, so its responses are never left out.
- **Answers** are a flattened view of `responses.answers`: `value` is the first text value (the choice, the text typed, the scale or rating number, `YYYY-MM-DD` dates, `HH:MM` times) or the first file's name; `values` keeps every value (a checkbox question gives one per box ticked; an Other choice gives the text typed); `file_uploads` the Drive IDs, names and types of uploaded files; `score`, `correct` and `feedback` the grade on a quiz. Join them to `questions` on `form_id` and `question_id`.
- **Questions** keep the item's place (`position`), the grid row (`row`, `row_title`), the type (`RADIO`, `CHECKBOX`, `DROP_DOWN`, `TEXT`, `PARAGRAPH_TEXT`, `SCALE`, `DATE`, `TIME`, `FILE_UPLOAD`, `RATING`, `GRID_RADIO`, `GRID_CHECKBOX`), the options (`__other_option__` for Other), and on a quiz the points and correct answers; the whole question is kept in `question` (JSON).
- **Forms** carry the Drive file's `created_time` and `modified_time`, whether the form is a quiz, collects emails (`email_collection_type`), is published and accepts responses (empty for older forms without publish settings), and the linked Google Sheet.
- Errors are Google's (`error.message`). Rate limits (HTTP 429, and 403 `rateLimitExceeded`) are retried with a growing wait.
- **Limits**: the responses list has no filter on when a response was first made, and a response that a form owner deletes is not reported, so deleted responses stay in the warehouse until a full refresh. When an edited response no longer answers a question, its old answer row stays (answers are keyed by question) until a full refresh. A form that is shared with the account later but was made before the saved cursor is read only from the saved cursor; reset the stream to read its older responses.
- Left out for now: watches (push notifications), form revisions, the uploaded files' contents, and the responses' Google Sheet.

## Tests

- `npm test`: the config has no problems, form IDs and edit links (and responder links named back), items, questions (grid rows) and answers from the API's nesting, the sign-in and its scopes, error texts, the response filter and paging, the Drive list and files.get for given IDs, **Test source** (Drive's forms, a given form, a refused token, a form not found, no forms, bad IDs), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: five forms in Drive in pages of four, plus one in the trash and a spreadsheet that are left out; a survey with a section, an Other choice, a scale and a drop-down; a quiz with grades; a registration form with dates, times and file uploads; an empty older form; a weekly pulse with a three-row grid and a rating; 2,290 responses, in pages of 500, with one 429) through the Inlet core into a DuckDB warehouse: check, a refused service account key, discover, a first sync from a start date ten days back (6,170 rows: 5 forms, 20 items, 18 questions, 1,346 responses, 4,776 answers), then five new responses, an edited quiz response and a new form, and an incremental sync (10 responses and 32 answers; the forms read whole).
- The recorded data was written from Google's Forms API and Drive API references, in the shape they document; it was not captured from a real account.
- **Not tested against a real Google account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
