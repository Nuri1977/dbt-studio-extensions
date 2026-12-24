'use strict';
// Code the Campaign Monitor config cannot say on its own.
//
// readClients, a stream that reads itself: the clients to read come either
// from the Client IDs setting or, when it is empty, from GET /clients.json
// (which only an account's API key may call). Each client's details come from
// GET /clients/{id}.json, which works with the account's key and with the
// client's own key. The details answer also holds the client's own API key
// and billing details; only the basic details are kept, so no key is ever
// written to the warehouse.
//
// Written from Campaign Monitor's own API reference (API v3.3).

async function* readClients({ vars, send, signal }) {
  let ids = Array.isArray(vars.client_ids) ? vars.client_ids.slice() : [];
  if (!ids.length) {
    const res = await send({ path: '/clients.json' });
    ids = (Array.isArray(res.body) ? res.body : []).map((c) => c && c.ClientID).filter(Boolean);
  }
  for (const id of ids) {
    if (signal && signal.aborted) return;
    const res = await send({ path: '/clients/{{ client.id | urlencode }}.json' }, { client: { id } }); // eslint-disable-line no-await-in-loop
    const basic = (res.body && res.body.BasicDetails) || {};
    yield {
      client_id: basic.ClientID || id,
      name: basic.CompanyName ?? null,
      country: basic.Country ?? null,
      time_zone: basic.TimeZone ?? null,
      primary_contact_name: basic.PrimaryContactName ?? null,
      primary_contact_email: basic.PrimaryContactEmail ?? null,
    };
  }
}

module.exports = { readClients };
