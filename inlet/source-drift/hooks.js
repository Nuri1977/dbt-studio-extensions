'use strict';
// Hooks of the Drift source (see ../core/CONNECTORS.md#hooks).
//
// Drift has no list of all messages and no list of all contacts: messages
// are read one conversation at a time (GET /conversations/{id}/messages,
// pages of 50 with a `next` cursor), and a contact by its ID
// (GET /contacts/{id}). So both streams are read here, from the
// conversations updated since where the read starts: the same request the
// conversations stream sends (GET /conversations/list, newest change first,
// a `next` cursor), stopping at the first page that reaches back past the
// start.
//
// readMessages: the messages of each of those conversations, made on or
// after the start (a message is never edited, so a conversation's new
// messages are the ones after the start).
//
// readContacts: the contact of each of those conversations, once, with the
// update time of the contact's newest conversation as lastConversationAt
// (the stream's cursor). A contact Drift no longer has (404) is skipped.
//
// Every request goes through `send`, so it signs in, retries 429 and 5xx and
// names errors the config's way.

const PAGE = 50;

const ms = (value) => {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Math.abs(value) < 1e11 ? value * 1000 : value;
  if (/^\d+$/.test(String(value))) return ms(Number(value));
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : null;
};

// The conversations updated on or after `start` (all of them without one),
// newest change first.
async function* changedConversations(send, start, signal) {
  const from = ms(start);
  let token = null;
  for (;;) {
    if (signal && signal.aborted) return;
    const res = await send({ path: '/conversations/list', query: { limit: PAGE, next: '{{ page.token }}' } }, { page: { token } }); // eslint-disable-line no-await-in-loop
    const body = res.body || {};
    const data = Array.isArray(body.data) ? body.data : [];
    let older = false;
    for (const conversation of data) {
      const updated = ms(conversation.updatedAt);
      if (from !== null && updated !== null && updated < from) {
        older = true;
        continue; // eslint-disable-line no-continue
      }
      yield conversation;
    }
    const pagination = body.pagination || {};
    const next = pagination.next === null || pagination.next === undefined ? '' : String(pagination.next);
    if (older || !pagination.more || !next) return;
    if (next === token) throw new Error('Drift answered the same conversation page cursor twice; stopped to avoid reading the same page forever.');
    token = next;
  }
}

// GET /conversations/{id}/messages, every page.
async function* readMessages({ start, send, signal }) {
  const from = ms(start);
  for await (const conversation of changedConversations(send, start, signal)) {
    let token = null;
    for (;;) {
      if (signal && signal.aborted) return;
      const res = await send({ path: '/conversations/{{ conversation.id }}/messages', query: { next: '{{ page.token }}' } }, { conversation: { id: conversation.id }, page: { token } }); // eslint-disable-line no-await-in-loop
      const body = res.body || {};
      const messages = (body.data && Array.isArray(body.data.messages) && body.data.messages) || [];
      for (const message of messages) {
        const created = ms(message.createdAt);
        if (from !== null && created !== null && created < from) continue; // eslint-disable-line no-continue
        yield { conversationId: conversation.id, ...message };
      }
      const pagination = body.pagination || {};
      const next = pagination.next === null || pagination.next === undefined ? '' : String(pagination.next);
      if (!next || pagination.more === false || messages.length === 0) break;
      if (next === token) throw new Error(`Drift answered the same message page cursor twice for conversation ${conversation.id}; stopped to avoid reading the same page forever.`);
      token = next;
    }
  }
}

// GET /contacts/{id} for each contact of the changed conversations.
async function* readContacts({ start, send, signal }) {
  const seen = new Set();
  for await (const conversation of changedConversations(send, start, signal)) {
    const id = conversation.contactId;
    if (id === null || id === undefined || seen.has(String(id))) continue; // eslint-disable-line no-continue
    seen.add(String(id));
    let res;
    try {
      res = await send({ path: '/contacts/{{ contact.id }}' }, { contact: { id } }); // eslint-disable-line no-await-in-loop
    } catch (error) {
      if (error.status === 404) continue; // eslint-disable-line no-continue
      throw error;
    }
    const contact = res.body && res.body.data;
    if (!contact || typeof contact !== 'object') continue; // eslint-disable-line no-continue
    yield { ...contact, lastConversationAt: conversation.updatedAt };
  }
}

module.exports = { readMessages, readContacts, changedConversations };
