# Redis for Rosetta Studio

Adds **Redis** as a database connection: a self-hosted server (such as the `redis` Docker image), Redis Cloud, Amazon ElastiCache and MemoryDB, and the servers that speak the Redis protocol (Valkey, Redis Stack, KeyDB).

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **Redis** | `redis` | node-redis, the official Redis client for Node.js ([`@redis/client`](https://www.npmjs.com/package/@redis/client) 6.4.0, the core of the [`redis`](https://www.npmjs.com/package/redis) package), bundled | none | none |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs Redis commands in the SQL Editor and Notebooks (with **Stop**), and shows its keys, grouped by prefix, in the Data tree.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.redis-<version>.zip` from this repository's `dist/` folder, and switch it on. The client is bundled; nothing else is installed.
2. **Connections → Add**, pick Redis, fill in the form and press **Test Connection** (it sends `PING`).

## The form

| Field | Default | Notes |
|---|---|---|
| Connection string | empty | Optional: `redis://...` or `rediss://...` (TLS); `valkey://` and `valkeys://` are read the same way. When set, Host and Port are hidden and not used. A user name, password and `/<database>` in it move to the fields below, so the saved string never holds the password. |
| Host / Port | `localhost` / `6379` | |
| User | empty | Optional: an ACL user (Redis 6 and later). Empty: the `default` user. |
| Password | empty | Empty when the server needs none. A user name needs a password (for an ACL user with `nopass`, type any password). |
| Database | `0` | The database index commands run in. The picker offers `db0` to `db15`; **List databases** asks the server how many it has (`CONFIG GET databases`) and how many keys each holds (`INFO keyspace`). Redis Cloud and cluster servers have only database 0. |
| Use TLS / Skip certificate check | Off | `rediss://` turns TLS on by itself. Skip the check only for a self-signed certificate. |
| Advanced: Keys shown in the Data tree | `*` | A `SCAN MATCH` pattern, such as `user:*`. |
| Advanced: Keys sampled for the Data tree | `10000` | The most keys the Data tree reads. |

The user name and password go to Studio's keystore as on other connections; there is no dbt profile or `main.conf` that holds them.

## Writing queries

Studio's editor sends text; Redis does not run SQL, so the editor takes what `redis-cli` takes, one command per line:

```
HGETALL user:1
SCAN 0 MATCH user:* COUNT 100
ZRANGE leaderboard 0 9 REV WITHSCORES
XRANGE events - + COUNT 100
SET greeting "hello world"
JSON.SET doc:1 $ '{"name": "ada"}'
FT.SEARCH idx "@name:ada" LIMIT 0 10
```

- Each line is split into arguments by `redis-cli`'s rules: spaces separate arguments; `"double quotes"` keep spaces and read the escapes `\n \r \t \b \a \\ \"` and `\xHH` (a raw byte); `'single quotes'` are literal except `\'`; a closing quote must be followed by a space or the end of the line. Nothing is evaluated: each argument goes to Redis as typed.
- Several lines run one after another on the same connection (so `MULTI` ... `EXEC` and `SELECT 2` work); the last result is shown. An error stops the script and names its line. Empty lines and lines starting with `#`, `--` or `//` are skipped.
- Module commands (RedisJSON, the Redis Query Engine, RedisTimeSeries, RedisBloom) are sent like any other command.
- **Refused** before anything is sent, with a message: `FLUSHALL`, `FLUSHDB` (they delete data), `SHUTDOWN`, `DEBUG` (they stop or stall the server), `MONITOR`, `SUBSCRIBE`, `PSUBSCRIBE`, `SSUBSCRIBE`, `SYNC`, `PSYNC` (they never end), `REPLICAOF` / `SLAVEOF`, and `HELLO`, `QUIT`, `RESET`, `CLIENT REPLY` (they would break the connection Studio reads replies on). Run those in `redis-cli` if you mean them. Everything else, writes included, runs as typed.

## Results

| Reply | Grid |
|---|---|
| a single value (`GET`, `INCR`, `DBSIZE`, `OK`, nil) | one row: `value` |
| a list (`LRANGE`, `SMEMBERS`, `KEYS`, `MGET`, `EXEC` ...) | rows `index` (from 0), `value` |
| a map (`HGETALL`, `CONFIG GET`, `XINFO STREAM`, `FT.INFO` ...) | rows `field`, `value` |
| sorted-set scores (`ZRANGE ... WITHSCORES`, `ZPOPMIN` ...) | rows `member`, `score` |
| `SCAN` / `SSCAN` / `HSCAN` / `ZSCAN` | the page's keys (or members, fields and values, members and scores), with `next_cursor` on each row (one row with an empty key when the page is empty) |
| `XRANGE` / `XREVRANGE` | rows `id` and the entry's fields |
| `FT.SEARCH` / `FT.AGGREGATE` | one row per document: `id` and its fields |
| `TS.RANGE` / `TS.REVRANGE` / `TS.GET` | rows `timestamp`, `value` |
| `INFO` | rows `section`, `field`, `value` |
| a list of maps (`XINFO GROUPS`, `COMMAND DOCS` ...) | one row per map, its keys as columns |

- Nested replies are JSON text. Text that is not UTF-8 is shown as `redis-cli` shows it, in double quotes with `\xHH` escapes (`"\xff\x00ok"`), the way it can be typed back.
- Integers are numbers while they are exact in JavaScript, and exact text beyond that (`9007199254740993`). Doubles are numbers; `inf` and `nan` are text. Each column's type is the most common reply kind (`string`, `integer`, `double`, `boolean`, `array`, `map`, `null`).
- The extension speaks RESP3 (Redis 6 and later), so maps, sets and doubles keep their kind. A server without `HELLO` (Redis 5 and older) is reached over RESP2, and the flat replies of `HGETALL`, `CONFIG GET` and `... WITHSCORES` are paired by the command's name.
- At most 10,000 rows. Notebooks: Studio's row cap is taken off the cell and applied to the reply's rows.
- **Stop** answers "Query cancelled" at once: it closes the command's connection, and from a second connection sends `CLIENT KILL ID <id>` (so a blocked `BLPOP`, `XREAD BLOCK` or `WAIT` ends on the server, behind a proxy too) and, for a running `EVAL` / `EVALSHA` / `FCALL`, `SCRIPT KILL` / `FUNCTION KILL`. Redis takes `SCRIPT KILL` only once a script has run for `busy-reply-threshold` (5 seconds by default), and only for a script that has not written; a script that wrote keeps running until it ends. Each query runs on a connection of its own; a connection is kept for the next query unless a command changed its state (`SELECT`, `MULTI`, `WATCH`, `AUTH`, `CLIENT` ...). Commands have no time limit: Stop ends them.

## Data tree

Each database with keys (`INFO keyspace`; the connection's own database first) is a schema named `db<N>`. Its keys are grouped by their prefix up to the first `:` (`user:1` and `user:2` are the table `user`; keys without a `:` are the table `(no prefix)`). The keys are found with `SCAN` (never `KEYS`), at most **Keys sampled** keys in all (10,000 by default) and 20 seconds, filtered by **Keys shown**. For each group, up to 25 keys are looked at with `TYPE` and `TTL`, and up to 5 of its hashes with one `HSCAN` page, all pipelined. The columns are:

- `key` (the primary key), `type` (typed with the group's most common Redis type, such as `hash`), `ttl` (seconds, empty when the key does not expire);
- `value` when the group has keys that are not hashes (typed with their most common type);
- the fields found in the sampled hashes (a field named like one of the columns above is shown as `field.<name>`).

The Data tree menu's **Select rows** and **Count rows** work too: the extension reads Studio's `SELECT * FROM db0.user LIMIT 100` (or a list of columns) and `SELECT COUNT(*) AS total_rows FROM db0.user` and answers with the group's keys: `key`, `type`, `ttl`, `value` (a string's text; a list's first 100 items, a set's first `SSCAN` page, a sorted set's first 100 members with scores, a stream's first 100 entries, a JSON document, a time series' last sample) and each hash field as a column. Any other SQL is refused with a message.

## dbt

There is no dbt adapter for Redis (PyPI has no `dbt-redis` or `dbt-valkey`), so this connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Rosetta

No JDBC URL is offered: the Rosetta CLI does not list Redis among its databases.

## Cluster mode

The extension talks to the one server it is given. With Redis Cluster (ElastiCache or MemoryDB in cluster mode, the OSS Cluster API of Redis Cloud), a key that lives on another shard answers `MOVED`, shown as the error. Redis Cloud's default endpoint and ElastiCache with cluster mode off answer every key.

## Tested

- 30 unit tests with a stand-in for the client (the redis-cli argument reader and glob patterns, values, grid shapes over RESP3 and RESP2, the notebook cap, refused commands, the Data tree and its SQL, Stop, the RESP2 fallback, the picker, the form).
- Live, against `redis:7` in Docker (Redis 7.4.12) with a password: 18 of 18 checks pass (Test Connection, a hash as rows, a notebook cell, an error, the Data tree, the database picker, int64, scores, binary values, a stream, `SCAN`, a transaction, quoting, refused commands, the Data tree's SQL, another database, Stop of a blocked `BLPOP` with `CLIENT KILL`, Stop of a busy Lua script with `SCRIPT KILL`, an ACL user, a wrong password, a connection string). The same 18 pass against `redis:8` (Redis 8.12.2), where `FT.SEARCH`, `FT.AGGREGATE`, `JSON.GET` and `TS.RANGE` were also checked by hand, and under Node 20 (the Node line of Studio's Electron 31) as well as Node 22.
- Not tested against Redis Cloud, ElastiCache, MemoryDB, Valkey or KeyDB (no account or image used); no free public Redis server without sign-up is known. The RESP2 path (Redis 5 and older) is covered by unit tests only.

## Logo

`assets/logo.svg` is a neutral database mark drawn for this extension. It is not Redis's logo.

## Building the bundled client

```
npm ci --prefix .build && node .build/build.mjs
```

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run pack -- redis             # from the repository root: builds dist/rosetta-studio.redis-<version>.zip
```
