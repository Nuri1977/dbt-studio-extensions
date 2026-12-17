# Amazon DynamoDB

Adds [Amazon DynamoDB](https://aws.amazon.com/dynamodb/) as a database connection in Rosetta DBT Studio: a table store in an AWS region, or DynamoDB Local in Docker. Studio talks to DynamoDB's JSON API directly with Node's own `fetch`, signing each request with AWS Signature Version 4 (written with `node:crypto`), so there is no AWS SDK and nothing to install. Queries are **PartiQL**, DynamoDB's own SQL-compatible query language.

> **Tested on DynamoDB Local only.** Real AWS regions are untested: the regional endpoints, Signature V4 and the error messages follow AWS's documentation (the signer passes AWS's published test vectors, and a request with a made-up key to `dynamodb.us-east-1.amazonaws.com` got AWS's "unknown key" answer), but no query was run against a real AWS account. DynamoDB Local does not check signatures or IAM permissions.

- **Connect** with a region (`us-east-1`), an optional endpoint (empty for the region's AWS endpoint, `https://dynamodb.<region>.amazonaws.com`; `http://localhost:8000` for DynamoDB Local), an access key ID and secret access key, and a session token for temporary credentials. **Test Connection** calls `ListTables`; **List tables** shows the names. The keys are kept in Studio's keystore.
- **SQL Editor and Notebooks**: write PartiQL, with `ExecuteStatement`:
  - `SELECT id, carrier FROM "flights" WHERE id = 3` (a key condition is a cheap Query; any other WHERE scans the table),
  - an index: `SELECT * FROM "flights"."by_carrier" WHERE carrier = 'AA'`,
  - writes: `INSERT INTO "flights" VALUE {'id': 9, 'carrier': 'AA'}`, `UPDATE "flights" SET dep_delay = 5 WHERE id = 9`, `DELETE FROM "flights" WHERE id = 9`.
  Pages are read with `NextToken` up to 10,000 rows. PartiQL has no `LIMIT`: a trailing `LIMIT n` (as Studio's "Select top 100" writes it) and the notebook row cap become a row cap, and no more pages are read past it. Scripts run statement by statement; the last result is shown.
- **Results**: one column per attribute, the key attributes first (or the SELECT list's order), then the others by name; an attribute an item does not have is empty. Numbers come back as numbers when exact and as text when not (DynamoDB numbers have up to 38 digits); maps, lists and sets as JSON text; binary as base64. A column's type is the DynamoDB type seen (`string`, `number`, `map`, `string set`...), or `mixed`.
- **Data tree**: the tables of the region (or those named under Advanced settings), grouped under "DynamoDB <region>" (or the endpoint's host). Each table lists its key schema first (`number · partition key`, `string · sort key`), then the attributes its indexes use (`string · GSI by_carrier partition key`), then the attributes seen in a few sampled items (a `Scan` with a limit, 20 items by default; 0 shows the keys only). Each global and local secondary index is listed as a view, `flights (GSI by_carrier)`, with its keys and projected attributes. "Select top 100" on a table or an index view works: Studio's generated names are put right to `"flights"` and `"flights"."by_carrier"`.
- **Stop** aborts the HTTP request that is running (an `AbortController`) and reads no more pages. A page reads at most 1 MB, so nothing long keeps running on the server.
- Strongly consistent reads are under Advanced settings (twice the read cost on AWS).

## dbt

There is no dbt adapter for DynamoDB, so this connection has no dbt badge and no dbt profile (`capabilities.dbt: false`). There is no Rosetta CLI JDBC URL either.

## Notes

- PartiQL for DynamoDB has no joins, subqueries, `GROUP BY`, aggregates such as `COUNT(*)`, or `LIMIT` (Studio's row cap stands in for it).
- On AWS, a SELECT without a key condition is a full table scan and costs read capacity for every item it reads; sampling for the Data tree reads 20 items per table.
- Tables are created and changed outside Studio, with AWS's own tools: PartiQL has no `CREATE TABLE`.
- The secret access key and session token are sent to no one: they only sign the requests.

## Install

**Settings → Extensions → Install from file**, pick `dbt-studio.dynamodb-<version>.zip` from this repository's `dist/` folder, and switch it on. Nothing else is installed.

## Tests

```
npm test                      # unit tests, no database (incl. AWS's Signature V4 test vectors)
node --test tests/live.js     # live tests, with DYNAMODB_HOST (and DYNAMODB_PORT) set to DynamoDB Local
```

Tested against DynamoDB Local (the `amazon/dynamodb-local` Docker image, `-sharedDb -inMemory`). No public DynamoDB endpoint that needs no sign-up exists; AWS needs an account (the free tier still needs a sign-up).
