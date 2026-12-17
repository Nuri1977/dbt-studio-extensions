# Changelog

## 0.1.0

- Amazon DynamoDB connection: tile, form (region, endpoint for DynamoDB Local or a custom endpoint, access key ID, secret access key, session token, strongly consistent reads, items sampled for the Data tree, table filter), Test Connection (`ListTables`) and a "List tables" button.
- DynamoDB's JSON API over Node's own `fetch`, signed with AWS Signature Version 4 written with `node:crypto` (checked against AWS's published test vectors). No SDK.
- SQL Editor and Notebooks queries in PartiQL (`ExecuteStatement`), pages read with `NextToken` up to 10,000 rows; a trailing `LIMIT n` and the notebook row cap become a row cap. Items flattened from AttributeValues into columns, key attributes first; exact numbers, sets, lists and maps as JSON text.
- Data tree: tables with their key schema, the attributes their indexes use and attributes sampled from a few items; each GSI and LSI as a view. Studio's generated SQL for tables and index views is rewritten to PartiQL names.
- Stop aborts the running request (`AbortController`) and reads no more pages.
- Plain messages for an unknown key, a wrong secret, an expired token, a refused permission, a missing table, a bad statement and nothing listening.
- No dbt profile and no Rosetta JDBC URL.
- Tested against DynamoDB Local only; real AWS regions are untested.
