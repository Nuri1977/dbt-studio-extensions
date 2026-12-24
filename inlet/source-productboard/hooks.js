'use strict';
// Code the Productboard config cannot say on its own. Template functions
// only; every request is still sent the config's way.
//
// Written from Productboard's own REST API v2 reference
// (developer.productboard.com).

// Productboard's entity type for each entity stream.
const ENTITY_TYPES = {
  products: 'product',
  components: 'component',
  features: 'feature',
  subfeatures: 'subfeature',
  initiatives: 'initiative',
  objectives: 'objective',
  key_results: 'keyResult',
  releases: 'release',
  release_groups: 'releaseGroup',
  users: 'user',
  companies: 'company',
};

const entityType = (streamName) => ENTITY_TYPES[streamName] || null;

// The body of POST /v2/entities/search: one entity type, and, when the read
// has a start (the saved cursor or the start date), entities updated from
// then on. Without a start every entity of the type is asked for. The
// filter has no "updated after" without a start, so the key is left out
// rather than sent as null.
const entitySearch = (streamName, start) => {
  const type = entityType(streamName);
  if (!type) throw new Error(`No Productboard entity type for the stream ${streamName}`);
  const filter = { type: [type] };
  const t = start === null || start === undefined || start === '' ? NaN : Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(String(start)) ? `${start}T00:00:00Z` : String(start));
  if (Number.isFinite(t)) filter.updatedAt = { from: new Date(t).toISOString() };
  return { data: { filter } };
};

// The pageCursor of a links.next URL (absolute or relative), or null on the
// last page. Productboard says to treat the cursor as an opaque string, so
// it is taken out of the link decoded and sent back unchanged; the request's
// own query (and, for a search, its body) goes with it again.
const pageCursor = (next) => {
  if (next === null || next === undefined || next === '') return null;
  try {
    return new URL(String(next), 'https://api.productboard.com/').searchParams.get('pageCursor') || null;
  } catch (error) {
    return null;
  }
};

// The first relationship of a kind in an inline relationships list
// ({ data: [{ type, target: { id, type } }] }), as its target's id (or
// another key of the target): an entity's parent, a note's customer.
const related = (relationships, kind, key = 'id') => {
  const list = relationships && Array.isArray(relationships.data) ? relationships.data : Array.isArray(relationships) ? relationships : [];
  const found = list.find((r) => r && r.type === kind && r.target);
  return found ? found.target[key] ?? null : null;
};

module.exports = { entityType, entitySearch, pageCursor, related };
