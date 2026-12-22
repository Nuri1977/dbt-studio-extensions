'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const expr = require('../../core/lib/expr');
const definition = require('../connector.json');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { subdomain: 'rosetta', credentials: { auth_type: 'api_token', email: 'a@example.com', api_token: 't' } };

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('the subdomain is read from a name, a domain or a link', async () => {
  const sub = (v) => expr.render(definition.vars.subdomain, { config: { subdomain: v } });
  assert.equal(sub('rosetta'), 'rosetta');
  assert.equal(sub('https://Rosetta.zendesk.com/agent'), 'rosetta');
  assert.equal(sub('help.example.com'), null);
  const status = await source().check({ ...config, subdomain: 'help.example.com' });
  assert.equal(status.connectionStatus.status, 'FAILED');
  assert.match(status.connectionStatus.message, /first part of your Zendesk address/);
});

test('rows: times as ISO, nested values as JSON, missing fields null', async () => {
  const streams = await source().streams(config);
  const tickets = streams.find((s) => s.name === 'tickets');
  const row = tickets.toRow({ id: 5, subject: 'x', created_at: '2025-01-01T10:00:00Z', via: { channel: 'web' }, extra: 1 }, {});
  assert.equal(row.created_at, '2025-01-01T10:00:00.000Z');
  assert.deepEqual(row.via, { channel: 'web' });
  assert.equal(row.assignee_id, null);
  assert.equal('extra' in row, false);
  assert.equal(tickets.getJsonSchema().properties.updated_at['x-inlet-type'], 'timestamp_with_timezone');
  assert.deepEqual(tickets.getJsonSchema().properties.id, { type: 'integer' });
  // A comment row takes the ticket, audit and time from its ticket event.
  const comments = streams.find((s) => s.name === 'ticket_comments');
  const c = comments.toRow({ id: 9, body: 'hi', event_type: 'Comment' }, { parent: { id: 77, ticket_id: 5, created_at: '2025-02-01T00:00:00Z', via: { channel: 'email' }, metadata: { a: 1 } } });
  assert.deepEqual([c.ticket_id, c.audit_id, c.created_at, c.via.channel, c.metadata.a], [5, 77, '2025-02-01T00:00:00.000Z', 'email', 1]);
});

test('spec: tokens are hidden; exports and lists are named', () => {
  const [token, oauth] = definition.spec.properties.credentials.oneOf;
  assert.equal(token.properties.api_token.secret, true);
  assert.equal(oauth.properties.access_token.secret, true);
  assert.deepEqual(definition.streams.map((s) => s.name), ['tickets', 'ticket_comments', 'users', 'organizations', 'groups', 'ticket_fields', 'satisfaction_ratings']);
});
