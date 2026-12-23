# Inlet source: SurveyMonkey

A **SurveyMonkey** source for [Rosetta Inlet](../core): reads the signed-in user, survey folders, surveys, their questions and collectors, survey responses, contact lists and contacts of a SurveyMonkey account through SurveyMonkey's **API v3** (`https://api.surveymonkey.com/v3`, or the EU or Canada data center).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library.

> **Tested on sample data only.** The tests run against recorded responses written from SurveyMonkey's API reference, in the shape it documents. This source has **not been run against a real SurveyMonkey account yet**.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-surveymonkey-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → SurveyMonkey**, and fill in the form.

## Signing in

The access token of an app of your own, sent as a Bearer token. SurveyMonkey gives API access to paid plans; everyone who uses the app must be on the same SurveyMonkey team.

1. Sign in to the SurveyMonkey developer portal, `developer.surveymonkey.com`, with your SurveyMonkey account.
2. Open **My Apps** and create an app (a draft app). In its **Scopes**, switch on the read scopes `users_read`, `surveys_read`, `collectors_read`, `responses_read`, `responses_read_detail` and `contacts_read`.
3. Open the app's **Settings** and copy the **Access Token** into the form.
4. A draft app's token works for 90 days. To keep it working, deploy the app as **Private** before then.
5. Pick the **Data center** your account is kept in (most are `api.surveymonkey.com`; EU accounts `api.eu.surveymonkey.com`, Canadian accounts `api.surveymonkey.ca`). **Test source** says when it is the wrong one.

The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Access token | required | Your app's access token. Kept in Studio's keystore. |
| Data center | `api.surveymonkey.com` | `api.eu.surveymonkey.com` for EU accounts, `api.surveymonkey.ca` for Canada. |
| Surveys | all | Only these surveys, by ID, separated by commas. Fewer surveys use fewer of SurveyMonkey's daily requests (see Limits). |
| Start date | none | Read only responses changed on or after this day (YYYY-MM-DD). Empty for all responses. Surveys, questions, collectors and contacts are always read whole. |
| Minutes to read again | `10` | Each incremental sync also reads responses changed this many minutes before the saved cursor. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `current_user` | `GET /users/me` | `id` | Full refresh |
| `survey_folders` | `GET /survey_folders` | `id` | Full refresh |
| `surveys` | `GET /surveys` | `id` | Full refresh |
| `survey_questions` | `GET /surveys/{id}/details` | `survey_id`, `id` | Full refresh |
| `collectors` | `GET /surveys/{id}/collectors` | `id` | Full refresh |
| `survey_responses` | `GET /surveys/{id}/responses/bulk` | `id` | Incremental on `date_modified` |
| `contact_lists` | `GET /contact_lists` | `id` | Full refresh |
| `contacts` | `GET /contacts` | `id` | Full refresh |

- Lists are read 1,000 to a page (`per_page=1000`; responses 100, the most `responses/bulk` gives), following `links.next` until it is gone.
- Surveys are listed with `include=response_count,date_created,date_modified,language,question_count,analyze_url,preview`, so their counts and times come with the list. Questions come from each survey's details, with their page (`page_id`, `page_position`, `page_title`) beside them; a question's choices, rows and columns, with the IDs that responses answer with, are in `answers` (JSON). Collectors come with `include=type,status,response_count,date_created,date_modified,url`.
- **Responses** are read survey by survey, only for surveys with at least one response, oldest change first (`sort_by=date_modified`, `sort_order=ASC`), and only those changed since the saved cursor (`start_modified_at`, in SurveyMonkey's `YYYY-MM-DDTHH:MM:SS` form with no offset, read as UTC), less **Minutes to read again**; rows read twice keep one copy by key. A response that is finished later (partial → completed) is read again. The answers are in `pages` (JSON), page by page and question by question, as choice, row and column IDs and text; join them to `survey_questions.answers` for the wording.
- **Why surveys are full refresh**: `GET /surveys` can be filtered by `start_modified_at`, but a survey's `date_modified` does not change when responses arrive, so an incremental read would keep stale response counts. Surveys are few (1,000 to a request), so they are read whole.
- Times are ISO text (`+00:00`) in the API and timestamps with a time zone in the warehouse.
- Rate limits (HTTP 429, error 1040) are waited out and retried with a growing wait.
- Left out for now: survey pages on their own (their ID, position and title are on each question), response answers as one row per answer, contact fields and the contacts of each list, groups and workgroups, webhooks, benchmarks and survey templates.

## Limits

- **Daily requests**: SurveyMonkey allows draft and private apps 120 requests a minute and, to start with, **500 a day** (reset at midnight GMT). A sync asks for each survey's details, collectors and responses (at least three requests per survey, more for surveys with over 100 changed responses), and lists the surveys once per survey stream. With many surveys, pick a few in **Surveys**, sync less often, or ask SurveyMonkey for a higher limit.
- Basic (free) plans may read only a few responses per survey through the API; SurveyMonkey answers others with error 1005 (402), and the sync stops with that message.
- Deleted surveys, responses and contacts are not reported by the API; full refresh streams drop them on the next sync, but a deleted response stays in the warehouse.

## Tests

- `npm test`: the config has no problems, sign-in and data center, the survey list, rows, the response cursor and its time form, **Test source** (signed in, refused token, wrong data center, missing scope), the survey filter, an incremental read, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 12 surveys (2 with no responses) with 90 questions and 16 collectors, 750 responses (20 changed in 2024, before the start date), 3 folders, 4 contact lists, 1,250 contacts, and one 429) through the Inlet core into a DuckDB warehouse: check, refused token, discover, a first sync (2,106 rows over 8 streams), new and changed data (a new survey, a new collector, five new and two finished responses, three new contacts) and a second sync (1,400 rows, 12 of them from the incremental responses). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from SurveyMonkey's own API reference (API v3), in the shape it documents; it was not captured from a real account. The parts of the reference that cover survey details, collectors, bulk responses, folders and contacts could not be read in full while this source was written, so those answers follow SurveyMonkey's published shape as far as it is known and should be checked against a real account first.
- **Not tested against a real SurveyMonkey account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
