'use strict';
// Code the LiveChat config cannot say on its own.
//
// LiveChat's list actions take their settings (limit, sort order, filters) on
// the first page only; the next pages are asked for with { page_id } and
// nothing else, as the Agent Chat API reference says. A config's JSON body
// always sends every key it names, even as null, so these give the right body
// for the first page and for the next ones.

const customersBody = (pageId) => (pageId ? { page_id: pageId } : { limit: 100, sort_order: 'asc' });

const archivesBody = (pageId, from) => (pageId ? { page_id: pageId } : { limit: 100, sort_order: 'asc', filters: { from } });

module.exports = { customersBody, archivesBody };
