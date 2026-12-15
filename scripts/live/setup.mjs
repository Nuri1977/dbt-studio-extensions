// One-time setup of the local servers in scripts/live/compose.yml that need
// more than `docker compose up`: Dremio's first user and the space the live
// tests use. Reads the same environment variables as the tests
// (scripts/live/local.env). Safe to run again.
const dremio = async () => {
  const host = process.env.DREMIO_HOST;
  if (!host) return;
  const base = `http://${host}:${process.env.DREMIO_PORT || 9047}`;
  const user = process.env.DREMIO_USER;
  const password = process.env.DREMIO_PASSWORD;
  const space = process.env.DREMIO_SPACE || 'studio_live';
  const json = (body) => ({ 'Content-Type': 'application/json', ...body });
  const first = await fetch(`${base}/apiv2/bootstrap/firstuser`, {
    method: 'PUT',
    headers: json({ Authorization: '_dremionull' }),
    body: JSON.stringify({ userName: user, firstName: 'Studio', lastName: 'Live', email: 'studio-live@example.invalid', createdAt: Date.now(), password }),
  });
  console.log(`dremio first user: ${first.status}`);
  const login = await fetch(`${base}/apiv2/login`, { method: 'POST', headers: json(), body: JSON.stringify({ userName: user, password }) });
  if (!login.ok) throw new Error(`dremio login: ${login.status}`);
  const { token } = await login.json();
  const created = await fetch(`${base}/api/v3/catalog`, {
    method: 'POST',
    headers: json({ Authorization: `_dremio${token}` }),
    body: JSON.stringify({ entityType: 'space', name: space }),
  });
  console.log(`dremio space ${space}: ${created.status}${created.status === 409 ? ' (already there)' : ''}`);
};

const only = process.argv.slice(2);
if (!only.length || only.includes('dremio')) await dremio();
