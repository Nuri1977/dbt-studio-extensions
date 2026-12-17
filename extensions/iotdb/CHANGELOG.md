# Changelog

## 0.1.0

- Apache IoTDB connection: tile, form (host, REST port, HTTPS with a trust-the-certificate option, user and password, data model, database with a "List databases" picker), test, SQL Editor and Notebooks, Data tree.
- IoTDB SQL over the REST service, with Node's own HTTP client and Basic auth: the tree model through the REST API v2 (`/rest/v2/query`, `/rest/v2/nonQuery`), and the table model of IoTDB 2.x (`/rest/table/v1/query`, `/nonQuery`).
- Tree model answers (column by column, times apart) turned into rows with a Time column; times as ISO text with the server's precision (ms, us, ns), INT64 past 2^53 as exact text.
- Statements without rows (INSERT, CREATE, DELETE, ...) run through `/nonQuery`; comments taken out before sending; `USE` within a run in the table model.
- Row cap: `LIMIT 50000` on a SELECT without its own (before SLIMIT / ALIGN BY in the tree model), `row_limit` on other statements; the notebook cap put on the query itself.
- The Data tree menu's SQL (`` `root.demo`.room1 ``) put back together as a path.
- Stop ends the query on the server: `SHOW QUERIES`, then `KILL QUERY '<id>'`, then drops the request.
- Data tree: tree model databases with their devices (Time and the timeseries with data type, encoding, compression); table model databases with tables, views and columns marked time, tag, attribute or field.
- No dbt profile (no dbt adapter for IoTDB) and no Rosetta JDBC URL.
- Tested against Apache IoTDB 2.0.12 (`apache/iotdb` Docker image).
