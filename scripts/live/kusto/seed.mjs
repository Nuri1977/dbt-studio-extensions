// Seeds the demo database of the Kusto emulator: the table Flights (8 rows),
// the function DelayedFlights() and the materialized view DelaysByCarrier.
// Usage: node seed.mjs [cluster URL, default http://127.0.0.1:28084]
// The database is volatile (kept in memory): run this again after the
// container restarts.
const cluster = (process.argv[2] || 'http://127.0.0.1:28084').replace(/\/+$/, '');

const commands = [
  ['NetDefaultDB', '.create database demo volatile ifnotexists'],
  ['demo', '.create-merge table Flights (carrier:string, flight_no:int, origin:string, dest:string, departs:datetime, delay_minutes:int)'],
  ['demo', '.drop materialized-view DelaysByCarrier ifexists'],
  ['demo', '.clear table Flights data'],
  ['demo', `.ingest inline into table Flights <|
AA,100,JFK,LAX,2026-12-01T08:00:00Z,5
AA,101,LAX,JFK,2026-12-01T13:30:00Z,0
DL,200,ATL,SEA,2026-12-01T09:15:00Z,22
DL,201,SEA,ATL,2026-12-01T17:45:00Z,-3
UA,300,ORD,SFO,2026-12-02T07:05:00Z,41
UA,301,SFO,ORD,2026-12-02T15:20:00Z,12
WN,400,DAL,HOU,2026-12-02T10:00:00Z,0
B6,500,BOS,MCO,2026-12-03T06:40:00Z,67`],
  ['demo', '.create-or-alter function with (docstring="Flights delayed 15 minutes or more", folder="views") DelayedFlights() { Flights | where delay_minutes >= 15 | project carrier, flight_no, origin, dest, delay_minutes }'],
  ['demo', '.create materialized-view with (backfill=true) DelaysByCarrier on table Flights { Flights | summarize flights=count(), total_delay=sum(delay_minutes) by carrier }'],
];

for (const [db, csl] of commands) {
  const response = await fetch(`${cluster}/v1/rest/mgmt`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8', Accept: 'application/json' },
    body: JSON.stringify({ db, csl }),
  });
  const text = await response.text();
  if (!response.ok) {
    console.error(`${csl.split('\n')[0]}\n  HTTP ${response.status}: ${text.slice(0, 400)}`);
    process.exit(1);
  }
  console.log(`ok: ${csl.split('\n')[0].slice(0, 90)}`);
}
