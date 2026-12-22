# Evidence from real-account tests

Screenshots from testing extensions against real accounts go here, one folder per extension, named after its folder in [TESTING.md](../TESTING.md):

- `evidence/inlet/<name>/` for an Inlet source, like `evidence/inlet/source-stripe/`
- `evidence/extensions/<name>/` for a database connection extension, like `evidence/extensions/clickhouse/`

Number the files by step (`1-source.png`, `2-streams.png` and so on), then update the extension's row in [TESTING.md](../TESTING.md). How to test and what each step shows: [TESTING.md](../TESTING.md#how-to-test).

**Never show keys, passwords, tokens or account IDs in a screenshot.** Hide or crop them before you save it. A key that has been in a screenshot counts as leaked: revoke it and make a new one.

These folders are not part of any installable zip.
