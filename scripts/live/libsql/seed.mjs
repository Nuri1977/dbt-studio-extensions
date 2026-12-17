// Seeds the demo data of a libSQL server (sqld): the table flights (8 rows)
// and the view delayed_flights, in the server's one database ("main").
// Usage: node seed.mjs [server URL, default http://127.0.0.1:28085] [auth token]
// Safe to run again: it drops and makes both.
const url = (process.argv[2] || 'http://127.0.0.1:28085').replace(/\/+$/, '');
const token = process.argv[3] || process.env.LIBSQL_AUTH_TOKEN || '';

const statements = [
  'DROP VIEW IF EXISTS delayed_flights',
  'DROP TABLE IF EXISTS flights',
  `CREATE TABLE flights (
  flight_id INTEGER PRIMARY KEY,
  carrier TEXT NOT NULL,
  flight_no INTEGER NOT NULL,
  origin TEXT NOT NULL,
  dest TEXT NOT NULL,
  departs DATETIME NOT NULL,
  delay_minutes INTEGER
)`,
  `INSERT INTO flights (carrier, flight_no, origin, dest, departs, delay_minutes) VALUES
  ('AA', 100, 'JFK', 'LAX', '2026-12-01 08:00:00', 5),
  ('AA', 101, 'LAX', 'JFK', '2026-12-01 13:30:00', 0),
  ('DL', 200, 'ATL', 'SEA', '2026-12-01 09:15:00', 22),
  ('DL', 201, 'SEA', 'ATL', '2026-12-01 17:45:00', -3),
  ('UA', 300, 'ORD', 'SFO', '2026-12-02 07:05:00', 41),
  ('UA', 301, 'SFO', 'ORD', '2026-12-02 15:20:00', 12),
  ('WN', 400, 'DAL', 'HOU', '2026-12-02 10:00:00', 0),
  ('B6', 500, 'BOS', 'MCO', '2026-12-03 06:40:00', 67)`,
  `CREATE VIEW delayed_flights AS
SELECT carrier, flight_no, origin, dest, delay_minutes
FROM flights
WHERE delay_minutes >= 15`,
];

const requests = statements.map((sql) => ({ type: 'execute', stmt: { sql } }));
requests.push({ type: 'close' });
const response = await fetch(`${url}/v2/pipeline`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  body: JSON.stringify({ baton: null, requests }),
});
if (!response.ok) throw new Error(`HTTP ${response.status}: ${await response.text()}`);
const { results } = await response.json();
results.slice(0, statements.length).forEach((r, i) => {
  if (r.type !== 'ok') throw new Error(`${statements[i].split('\n')[0]}: ${JSON.stringify(r.error)}`);
});
console.log(`Seeded ${url}: flights (8 rows), delayed_flights (view)`);
