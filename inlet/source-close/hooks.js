'use strict';
// Hooks of the Close source (see ../core/CONNECTORS.md#hooks).
//
// Close returns each custom field of a lead, contact or opportunity as its
// own top-level key, "custom.cf_<id>": value, so their names differ from
// one organization to the next. customFields(record) gathers them into one
// object keyed by the custom field ID (cf_...), for a JSON column; null when
// the record has none.

const customFields = (record) => {
  if (!record || typeof record !== 'object') return null;
  const out = {};
  for (const [key, value] of Object.entries(record)) {
    if (key.startsWith('custom.') && key.length > 7) out[key.slice(7)] = value;
  }
  return Object.keys(out).length ? out : null;
};

module.exports = { customFields };
