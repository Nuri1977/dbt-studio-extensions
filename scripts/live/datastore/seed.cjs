// Seeds the demo kind `customers` in namespace `studio_demo` of the
// Datastore emulator (project studio-demo) for the desktop screenshots.
// The emulator runs with --no-store-on-disk: run this again after the
// container restarts.
//   node /home/claude/b19/datastore/seed.cjs [host] [port]
const lib = require('/home/claude/rosetta-studio-extensions/extensions/datastore/vendor/datastore.js');
const host = process.argv[2] || '127.0.0.1';
const port = Number(process.argv[3] || 18081);
const projectId = 'studio-demo';
const namespaceId = 'studio_demo';
const s = (v) => ({ stringValue: v });
const i = (v) => ({ integerValue: String(v) });
const d = (v) => ({ doubleValue: v });
const b = (v) => ({ booleanValue: v });
const t = (iso) => ({ timestampValue: { seconds: String(Math.floor(Date.parse(iso) / 1000)), nanos: 0 } });
const arr = (...vals) => ({ arrayValue: { values: vals } });
const rows = [
  ['c001', 'Ada Lovelace', 'ada@example.com', 'London', 'GB', '2025-01-14T09:30:00Z', 1250.5, 12, true, ['vip', 'newsletter']],
  ['c002', 'Linus Torvalds', 'linus@example.com', 'Helsinki', 'FI', '2025-03-02T14:05:00Z', 310.0, 3, true, ['newsletter']],
  ['c003', 'Grace Hopper', 'grace@example.com', 'New York', 'US', '2025-05-21T18:45:00Z', 4890.75, 41, true, ['vip']],
  ['c004', 'Alan Turing', 'alan@example.com', 'Manchester', 'GB', '2025-07-09T08:00:00Z', 75.2, 1, false, []],
  ['c005', 'Katherine Johnson', 'katherine@example.com', 'Hampton', 'US', '2025-09-30T11:15:00Z', 2045.0, 19, true, ['vip', 'beta']],
  ['c006', 'Edsger Dijkstra', 'edsger@example.com', 'Rotterdam', 'NL', '2025-11-11T16:20:00Z', 560.4, 7, true, ['beta']],
];
(async () => {
  const client = new lib.DatastoreClient({ servicePath: host, port, sslCreds: lib.grpc.credentials.createInsecure(), projectId });
  await client.initialize();
  const mutations = rows.map(([id, name, email, city, country, signup, ltv, orders, active, tags]) => ({
    upsert: {
      key: { partitionId: { projectId, namespaceId }, path: [{ kind: 'customers', name: id }] },
      properties: {
        name: s(name), email: s(email), city: s(city), country: s(country), signup_at: t(signup),
        lifetime_value: d(ltv), orders: i(orders), active: b(active), tags: arr(...tags.map(s)),
      },
    },
  }));
  await client.commit({ projectId, mode: 'NON_TRANSACTIONAL', mutations });
  console.log(`Seeded ${rows.length} customers in namespace ${namespaceId} at ${host}:${port}`);
  await client.close();
})().catch((e) => { console.error(e.message); process.exit(1); });
