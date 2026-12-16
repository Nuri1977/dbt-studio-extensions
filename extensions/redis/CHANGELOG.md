# Changelog

## 0.1.0

- Redis connection: tile, form (an optional `redis://` or `rediss://` connection string, or host and port; an optional ACL user and a password; database 0 to 15 with a "List databases" picker that shows key counts; TLS with an option to skip the certificate check; the Data tree's key pattern and sample size under Advanced settings), test (`PING`), SQL Editor and Notebooks, Data tree. Works with Valkey, Redis Stack, Redis Cloud, Amazon ElastiCache and MemoryDB, and KeyDB.
- Queries are Redis commands as typed in `redis-cli`, one per line, split by `redis-cli`'s quoting rules (double quotes with escapes and `\xHH`, single quotes) and sent as typed, never evaluated. Several lines run on one connection; the last result is shown.
- `FLUSHALL`, `FLUSHDB`, `SHUTDOWN`, `DEBUG`, `MONITOR`, `SUBSCRIBE` and the other never-ending or connection-breaking commands are refused with a message.
- Replies as grids: a value, `index` / `value` lists, `field` / `value` maps, `member` / `score` pairs, `SCAN` pages with the next cursor, stream entries, `FT.SEARCH` documents, time-series samples, `INFO` lines; nested replies as JSON text. RESP3, with a RESP2 fallback for servers without `HELLO`. Int64 exact; binary values shown with `redis-cli` escapes. Up to 10,000 rows; Studio's notebook row cap applies to the rows.
- Stop: answers "Query cancelled" at once, closes the command's connection and sends `CLIENT KILL ID` (and `SCRIPT KILL` / `FUNCTION KILL` for a running script) from a second connection.
- Data tree: each database with keys as schema `db<N>`, keys grouped by their prefix before the first `:` as tables, from a bounded `SCAN` (10,000 keys and 20 seconds by default); columns `key`, `type`, `ttl`, `value` and the fields of sampled hashes. The Data tree menu's `SELECT ... FROM db<N>.<group> LIMIT n` and `SELECT COUNT(*)` are answered with the group's keys and values.
- A password in a pasted connection string moves to the keystore; the saved string never holds it.
- Bundled node-redis client (`@redis/client` 6.4.0) in `vendor/redis.js`.
- No dbt profile (no dbt adapter for Redis) and no Rosetta JDBC URL.
- Tested against Redis 7.4 (`redis:7` Docker image) and Redis 8.12 (`redis:8`).
