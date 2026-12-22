'use strict';
// The Shopify source of Rosetta Inlet: reads orders and their line items,
// products and their variants, customers, collections and locations of a
// Shopify store through the GraphQL Admin API
// (https://<store>.myshopify.com/admin/api/<version>/graphql.json).
//
// Lists are read sorted by updatedAt, oldest first, with cursor paging
// (first: 250, after). Incremental streams keep the latest updatedAt they
// saw and read from it on the next sync (`updated_at:>=`, so the records of
// that second are read again and kept once by their id). Line items and
// variants come with their order or product, so they are read again
// whenever it changes.
//
// Sign-in is an Admin API access token (shpat_), or the client credentials
// of an app made in the Dev Dashboard and installed on the store.

const DEFAULT_API_VERSION = '2026-10';
const T = { type: ['null', 'string'], format: 'date-time', 'x-inlet-type': 'timestamp_with_timezone' };
const S = { type: ['null', 'string'] };
const N = { type: ['null', 'number'] };
const I = { type: ['null', 'integer'] };
const B = { type: ['null', 'boolean'] };
const J = { type: ['null', 'object', 'array'], 'x-inlet-type': 'json' };
const ID = { type: 'string' };

const money = (set) => (set && set.shopMoney && set.shopMoney.amount !== undefined && set.shopMoney.amount !== null ? Number(set.shopMoney.amount) : null);
const amount = (m) => (m && m.amount !== undefined && m.amount !== null ? Number(m.amount) : null);
const int = (v) => (v === undefined || v === null || v === '' ? null : Number(v));
const iso = (v) => (v ? new Date(v).toISOString() : null);
const or = (v) => (v === undefined ? null : v);
const MONEY = '{ shopMoney { amount currencyCode } }';
const ADDRESS = '{ city provinceCode countryCodeV2 zip }';
const addressRow = (a) => (a ? { city: or(a.city), province_code: or(a.provinceCode), country_code: or(a.countryCodeV2), zip: or(a.zip) } : null);

const LINE_ITEM_FIELDS = `id name title sku vendor quantity currentQuantity unfulfilledQuantity taxable requiresShipping
  variant { id } product { id }
  originalUnitPriceSet ${MONEY} discountedUnitPriceSet ${MONEY} totalDiscountSet ${MONEY}`;
const VARIANT_FIELDS = 'id legacyResourceId title sku price compareAtPrice inventoryQuantity position taxable availableForSale createdAt updatedAt inventoryItem { id } selectedOptions { name value }';

// The streams: the root list, its fields, the row a node becomes, the columns.
// Page sizes keep each query under Shopify's cost limit of 1,000 points.
// `pii` fields are left out when customer data is switched off.
const STREAMS = {
  orders: {
    root: 'orders',
    incremental: true,
    page: 50,
    fields: ({ pii }) => `id legacyResourceId name createdAt updatedAt processedAt cancelledAt cancelReason closedAt
      displayFinancialStatus displayFulfillmentStatus currencyCode presentmentCurrencyCode test confirmed sourceName tags note
      subtotalPriceSet ${MONEY} totalPriceSet ${MONEY} totalTaxSet ${MONEY} totalDiscountsSet ${MONEY} totalShippingPriceSet ${MONEY} totalRefundedSet ${MONEY}
      customer { id }${pii ? ` email phone shippingAddress ${ADDRESS} billingAddress ${ADDRESS}` : ''}`,
    columns: { id: ID, legacy_id: I, name: S, created_at: T, updated_at: T, processed_at: T, cancelled_at: T, cancel_reason: S, closed_at: T, financial_status: S, fulfillment_status: S, currency: S, presentment_currency: S, test: B, confirmed: B, source_name: S, tags: J, note: S, subtotal_price: N, total_price: N, total_tax: N, total_discounts: N, total_shipping: N, total_refunded: N, customer_id: S, email: S, phone: S, shipping_address: J, billing_address: J },
    row: (o) => ({ id: o.id, legacy_id: int(o.legacyResourceId), name: or(o.name), created_at: iso(o.createdAt), updated_at: iso(o.updatedAt), processed_at: iso(o.processedAt), cancelled_at: iso(o.cancelledAt), cancel_reason: or(o.cancelReason), closed_at: iso(o.closedAt), financial_status: or(o.displayFinancialStatus), fulfillment_status: or(o.displayFulfillmentStatus), currency: or(o.currencyCode), presentment_currency: or(o.presentmentCurrencyCode), test: or(o.test), confirmed: or(o.confirmed), source_name: or(o.sourceName), tags: o.tags || [], note: or(o.note), subtotal_price: money(o.subtotalPriceSet), total_price: money(o.totalPriceSet), total_tax: money(o.totalTaxSet), total_discounts: money(o.totalDiscountsSet), total_shipping: money(o.totalShippingPriceSet), total_refunded: money(o.totalRefundedSet), customer_id: o.customer ? o.customer.id : null, email: or(o.email), phone: or(o.phone), shipping_address: addressRow(o.shippingAddress), billing_address: addressRow(o.billingAddress) }),
  },
  order_line_items: {
    root: 'orders',
    incremental: true,
    page: 10,
    child: { field: 'lineItems', fields: LINE_ITEM_FIELDS, parentType: 'Order', page: 10 },
    fields: () => 'id updatedAt',
    columns: { id: ID, order_id: S, order_updated_at: T, name: S, title: S, sku: S, vendor: S, quantity: I, current_quantity: I, unfulfilled_quantity: I, taxable: B, requires_shipping: B, variant_id: S, product_id: S, original_unit_price: N, discounted_unit_price: N, total_discount: N, currency: S },
    cursor: 'order_updated_at',
    childRow: (li, o) => ({ id: li.id, order_id: o.id, order_updated_at: iso(o.updatedAt), name: or(li.name), title: or(li.title), sku: or(li.sku), vendor: or(li.vendor), quantity: or(li.quantity), current_quantity: or(li.currentQuantity), unfulfilled_quantity: or(li.unfulfilledQuantity), taxable: or(li.taxable), requires_shipping: or(li.requiresShipping), variant_id: li.variant ? li.variant.id : null, product_id: li.product ? li.product.id : null, original_unit_price: money(li.originalUnitPriceSet), discounted_unit_price: money(li.discountedUnitPriceSet), total_discount: money(li.totalDiscountSet), currency: li.originalUnitPriceSet && li.originalUnitPriceSet.shopMoney ? li.originalUnitPriceSet.shopMoney.currencyCode : null }),
  },
  products: {
    root: 'products',
    incremental: true,
    page: 100,
    fields: () => 'id legacyResourceId title handle vendor productType status tags createdAt updatedAt publishedAt totalInventory tracksInventory onlineStoreUrl priceRangeV2 { minVariantPrice { amount currencyCode } maxVariantPrice { amount currencyCode } }',
    columns: { id: ID, legacy_id: I, title: S, handle: S, vendor: S, product_type: S, status: S, tags: J, created_at: T, updated_at: T, published_at: T, total_inventory: I, tracks_inventory: B, online_store_url: S, min_price: N, max_price: N, currency: S },
    row: (p) => ({ id: p.id, legacy_id: int(p.legacyResourceId), title: or(p.title), handle: or(p.handle), vendor: or(p.vendor), product_type: or(p.productType), status: or(p.status), tags: p.tags || [], created_at: iso(p.createdAt), updated_at: iso(p.updatedAt), published_at: iso(p.publishedAt), total_inventory: or(p.totalInventory), tracks_inventory: or(p.tracksInventory), online_store_url: or(p.onlineStoreUrl), min_price: p.priceRangeV2 ? amount(p.priceRangeV2.minVariantPrice) : null, max_price: p.priceRangeV2 ? amount(p.priceRangeV2.maxVariantPrice) : null, currency: p.priceRangeV2 && p.priceRangeV2.minVariantPrice ? p.priceRangeV2.minVariantPrice.currencyCode : null }),
  },
  product_variants: {
    root: 'products',
    incremental: true,
    page: 20,
    child: { field: 'variants', fields: VARIANT_FIELDS, parentType: 'Product', page: 15 },
    fields: () => 'id updatedAt',
    columns: { id: ID, legacy_id: I, product_id: S, product_updated_at: T, title: S, sku: S, price: N, compare_at_price: N, inventory_quantity: I, position: I, taxable: B, available_for_sale: B, inventory_item_id: S, selected_options: J, created_at: T, updated_at: T },
    cursor: 'product_updated_at',
    childRow: (v, p) => ({ id: v.id, legacy_id: int(v.legacyResourceId), product_id: p.id, product_updated_at: iso(p.updatedAt), title: or(v.title), sku: or(v.sku), price: v.price === undefined || v.price === null ? null : Number(v.price), compare_at_price: v.compareAtPrice === undefined || v.compareAtPrice === null ? null : Number(v.compareAtPrice), inventory_quantity: or(v.inventoryQuantity), position: or(v.position), taxable: or(v.taxable), available_for_sale: or(v.availableForSale), inventory_item_id: v.inventoryItem ? v.inventoryItem.id : null, selected_options: v.selectedOptions || [], created_at: iso(v.createdAt), updated_at: iso(v.updatedAt) }),
  },
  customers: {
    root: 'customers',
    incremental: true,
    page: 100,
    fields: ({ pii }) => `id legacyResourceId state tags taxExempt numberOfOrders amountSpent { amount currencyCode } createdAt updatedAt verifiedEmail${pii ? ' firstName lastName defaultEmailAddress { emailAddress marketingState } defaultPhoneNumber { phoneNumber } defaultAddress { city provinceCode countryCodeV2 zip }' : ''}`,
    columns: { id: ID, legacy_id: I, state: S, tags: J, tax_exempt: B, number_of_orders: I, amount_spent: N, currency: S, created_at: T, updated_at: T, verified_email: B, first_name: S, last_name: S, email: S, email_marketing_state: S, phone: S, default_address: J },
    row: (c) => ({ id: c.id, legacy_id: int(c.legacyResourceId), state: or(c.state), tags: c.tags || [], tax_exempt: or(c.taxExempt), number_of_orders: int(c.numberOfOrders), amount_spent: amount(c.amountSpent), currency: c.amountSpent ? c.amountSpent.currencyCode : null, created_at: iso(c.createdAt), updated_at: iso(c.updatedAt), verified_email: or(c.verifiedEmail), first_name: or(c.firstName), last_name: or(c.lastName), email: c.defaultEmailAddress ? or(c.defaultEmailAddress.emailAddress) : null, email_marketing_state: c.defaultEmailAddress ? or(c.defaultEmailAddress.marketingState) : null, phone: c.defaultPhoneNumber ? or(c.defaultPhoneNumber.phoneNumber) : null, default_address: addressRow(c.defaultAddress) }),
  },
  collections: {
    root: 'collections',
    incremental: true,
    page: 100,
    fields: () => 'id legacyResourceId title handle sortOrder updatedAt productsCount { count } ruleSet { appliedDisjunctively rules { column relation condition } }',
    columns: { id: ID, legacy_id: I, title: S, handle: S, sort_order: S, updated_at: T, products_count: I, smart: B, rule_set: J },
    row: (c) => ({ id: c.id, legacy_id: int(c.legacyResourceId), title: or(c.title), handle: or(c.handle), sort_order: or(c.sortOrder), updated_at: iso(c.updatedAt), products_count: c.productsCount ? c.productsCount.count : null, smart: !!c.ruleSet, rule_set: c.ruleSet || null }),
  },
  locations: {
    root: 'locations',
    incremental: false,
    page: 100,
    fields: () => 'id legacyResourceId name isActive fulfillsOnlineOrders createdAt updatedAt address { city provinceCode countryCode zip }',
    columns: { id: ID, legacy_id: I, name: S, is_active: B, fulfills_online_orders: B, created_at: T, updated_at: T, city: S, province_code: S, country_code: S, zip: S },
    row: (l) => ({ id: l.id, legacy_id: int(l.legacyResourceId), name: or(l.name), is_active: or(l.isActive), fulfills_online_orders: or(l.fulfillsOnlineOrders), created_at: iso(l.createdAt), updated_at: iso(l.updatedAt), city: l.address ? or(l.address.city) : null, province_code: l.address ? or(l.address.provinceCode) : null, country_code: l.address ? or(l.address.countryCode) : null, zip: l.address ? or(l.address.zip) : null }),
  },
};
const PII_COLUMNS = { orders: ['email', 'phone', 'shipping_address', 'billing_address'], customers: ['first_name', 'last_name', 'email', 'email_marketing_state', 'phone', 'default_address'] };

const storeDomainOf = (text) => {
  const v = String(text || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(v)) return v;
  if (/^[a-z0-9][a-z0-9-]*$/.test(v)) return `${v}.myshopify.com`;
  return null;
};

const spec = () => ({
  documentationUrl: 'https://github.com/Nuri1977/rosetta-studio-extensions/tree/main/inlet/source-shopify',
  supportsIncremental: true,
  connectionSpecification: {
    type: 'object',
    title: 'Shopify',
    required: ['store', 'credentials'],
    properties: {
      store: { type: 'string', title: 'Store', description: 'The store\'s myshopify.com address or its first part, for example rosetta-shop or rosetta-shop.myshopify.com.', examples: ['rosetta-shop.myshopify.com'], order: 0 },
      credentials: {
        title: 'Sign in with',
        type: 'object',
        order: 1,
        oneOf: [
          {
            title: 'Admin API access token',
            required: ['auth_type', 'access_token'],
            properties: {
              auth_type: { type: 'string', const: 'access_token', order: 0 },
              access_token: { type: 'string', title: 'Admin API access token', description: 'A custom app\'s Admin API access token (starts with shpat_), with read_orders, read_products, read_customers and read_locations.', secret: true, order: 1 },
            },
          },
          {
            title: 'App client credentials',
            required: ['auth_type', 'client_id', 'client_secret'],
            properties: {
              auth_type: { type: 'string', const: 'client_credentials', order: 0 },
              client_id: { type: 'string', title: 'Client ID', description: 'Of an app made in the Shopify Dev Dashboard and installed on this store.', order: 1 },
              client_secret: { type: 'string', title: 'Client secret', secret: true, order: 2 },
            },
          },
        ],
      },
      start_date: { type: 'string', title: 'Start date', description: 'Only records changed on or after this day (YYYY-MM-DD). Empty for all.', format: 'date', pattern: '^(\\d{4}-\\d{2}-\\d{2})?$', order: 2 },
      customer_data: { type: 'boolean', title: 'Read customer details', description: 'Names, emails, phones and addresses of customers and orders. Needs the app to have protected customer data access; switch off to leave them out.', default: true, order: 3 },
      api_version: { type: 'string', title: 'API version', description: 'The Admin API version, for example 2026-10.', default: DEFAULT_API_VERSION, pattern: '^\\d{4}-(01|04|07|10)$', order: 4 },
    },
  },
});

const createShopifySource = (inlet) => {
  const { Source, Stream } = inlet.kit;
  const http = inlet.kit.http;
  const sessions = new WeakMap();

  const session = (config) => {
    if (sessions.has(config)) return sessions.get(config);
    const domain = storeDomainOf(config.store);
    if (!domain) throw http.configError('The store must be its myshopify.com address, for example rosetta-shop.myshopify.com.');
    const c = config.credentials || {};
    const base = `https://${domain}`;
    let token = c.auth_type === 'client_credentials' ? null : c.access_token;
    let until = c.auth_type === 'client_credentials' ? 0 : Infinity;
    const getToken = async (fresh) => {
      if (!fresh && token && Date.now() < until) return token;
      if (c.auth_type !== 'client_credentials') return token;
      const res = await http.request({ method: 'POST', url: `${base}/admin/oauth/access_token`, form: { grant_type: 'client_credentials', client_id: c.client_id, client_secret: c.client_secret }, retries: 2, errorText: (s, b) => (b && (b.error_description || b.error || b.errors)) || '' }).catch((error) => {
        if (error.status === 400 || error.status === 401 || error.status === 403) {
          error.failureType = 'config_error';
          error.message = `Shopify refused the client credentials: ${(error.body && (error.body.error_description || error.body.error || error.body.errors)) || error.status}. Check that the app is installed on ${domain}.`;
        }
        throw error;
      });
      token = res.body.access_token;
      until = Date.now() + Math.max(60, Number(res.body.expires_in || 86399) - 300) * 1000;
      return token;
    };
    const version = config.api_version || DEFAULT_API_VERSION;
    // One GraphQL call; waits out the store's rate limit (THROTTLED) and
    // turns GraphQL errors into a message.
    const gql = async (query, variables, signal) => {
      for (let attempt = 0; ; attempt += 1) {
        const t = await getToken(); // eslint-disable-line no-await-in-loop
        let res;
        try {
          res = await http.request({ method: 'POST', url: `${base}/admin/api/${version}/graphql.json`, json: { query, variables }, signal, headers: { 'x-shopify-access-token': t }, errorText: (s, b) => (b && (typeof b.errors === 'string' ? b.errors : b.errors && JSON.stringify(b.errors))) || '' }); // eslint-disable-line no-await-in-loop
        } catch (error) {
          if (error.status === 401 && attempt === 0 && c.auth_type === 'client_credentials') {
            await getToken(true); // eslint-disable-line no-await-in-loop
            continue; // eslint-disable-line no-continue
          }
          if (error.status === 401) error.message = `Shopify refused the access token for ${domain}: ${(error.body && error.body.errors) || 'invalid'}.`;
          if (error.status === 404) error.message = `Shopify has no store at ${domain}, or no Admin API version ${version}.`;
          throw error;
        }
        const body = res.body || {};
        const errors = body.errors || [];
        if (errors.length) {
          if (errors.some((e) => e.extensions && e.extensions.code === 'THROTTLED') && attempt < 20) {
            const cost = body.extensions && body.extensions.cost;
            const s = cost && cost.throttleStatus;
            const wait = s ? Math.max(1, (cost.requestedQueryCost - s.currentlyAvailable) / (s.restoreRate || 50)) : 2;
            await http.sleep(Math.min(wait, 30) * 1000, signal); // eslint-disable-line no-await-in-loop
            continue; // eslint-disable-line no-continue
          }
          const denied = errors.find((e) => e.extensions && e.extensions.code === 'ACCESS_DENIED');
          const e = new Error(`Shopify: ${errors.map((x) => x.message).join('; ')}${denied ? ' (check the app\'s access scopes, or switch off Read customer details)' : ''}`);
          if (denied) e.failureType = 'config_error';
          throw e;
        }
        return body.data;
      }
    };
    const s = { gql, domain, version, shop: null };
    sessions.set(config, s);
    return s;
  };

  const queryFilter = (since) => (since ? `updated_at:>='${since.replace(/\.\d{3}Z$/, 'Z')}'` : null);

  class ShopifyStream extends Stream {
    constructor(name, config) {
      const def = STREAMS[name];
      const pii = config.customer_data !== false;
      const columns = { ...def.columns };
      if (!pii) for (const c of PII_COLUMNS[name] || []) delete columns[c];
      const cursor = def.cursor || 'updated_at';
      super({
        name,
        primaryKey: 'id',
        cursorField: def.incremental ? [cursor] : [],
        sourceDefinedCursor: !!def.incremental,
        incremental: def.incremental,
        recordsSortedByCursor: !!def.incremental,
        stateCheckpointInterval: 1000,
        jsonSchema: { type: 'object', properties: columns },
      });
      this.def = def;
      this.config = config;
      this.pii = pii;
      this.cursor = cursor;
      this.columnNames = Object.keys(columns);
    }

    query() {
      const def = this.def;
      const sorted = def.incremental ? ', sortKey: UPDATED_AT' : '';
      const child = def.child ? ` ${def.child.field}(first: ${def.child.page}) { nodes { ${def.child.fields} } pageInfo { hasNextPage endCursor } }` : '';
      return `query Inlet($first: Int!, $after: String, $query: String) {
  ${def.root}(first: $first, after: $after, query: $query${sorted}) {
    nodes { ${def.fields({ pii: this.pii })}${child} }
    pageInfo { hasNextPage endCursor }
  }
}`;
    }

    // The rest of a parent's children, past the first page.
    async *moreChildren(s, parent, after, signal) {
      const { field, fields, parentType } = this.def.child;
      const q = `query InletMore($id: ID!, $after: String) { node(id: $id) { ... on ${parentType} { ${field}(first: 100, after: $after) { nodes { ${fields} } pageInfo { hasNextPage endCursor } } } } }`;
      let cursor = after;
      for (;;) {
        const data = await s.gql(q, { id: parent.id, after: cursor }, signal); // eslint-disable-line no-await-in-loop
        const conn = data.node && data.node[field];
        if (!conn) return;
        for (const n of conn.nodes || []) yield n;
        if (!conn.pageInfo.hasNextPage) return;
        cursor = conn.pageInfo.endCursor;
      }
    }

    pick(row) {
      const out = {};
      for (const c of this.columnNames) out[c] = row[c] === undefined ? null : row[c];
      return out;
    }

    async *readRecords({ syncMode, streamState, signal }) {
      const s = session(this.config);
      const start = this.config.start_date ? `${this.config.start_date}T00:00:00Z` : null;
      const since = this.def.incremental ? (syncMode === 'incremental' && streamState && streamState[this.cursor]) || start : null;
      const query = this.query();
      let after = null;
      for (;;) {
        const data = await s.gql(query, { first: this.def.page, after, query: queryFilter(since) }, signal); // eslint-disable-line no-await-in-loop
        const conn = data[this.def.root];
        for (const node of conn.nodes || []) {
          if (this.def.child) {
            const kids = node[this.def.child.field] || { nodes: [], pageInfo: {} };
            for (const k of kids.nodes || []) yield this.pick(this.def.childRow(k, node));
            if (kids.pageInfo && kids.pageInfo.hasNextPage) {
              for await (const k of this.moreChildren(s, node, kids.pageInfo.endCursor, signal)) yield this.pick(this.def.childRow(k, node));
            }
          } else yield this.pick(this.def.row(node));
        }
        if (!conn.pageInfo || !conn.pageInfo.hasNextPage) return;
        after = conn.pageInfo.endCursor;
      }
    }
  }

  class ShopifySource extends Source {
    constructor() {
      super({
        type: 'source-shopify',
        displayName: 'Shopify',
        description: 'Reads orders, line items, products, variants, customers, collections and locations from a Shopify store.',
        icon: inlet.kit.badgeIcon('SH', '#5e8e3e'),
        documentationUrl: spec().documentationUrl,
      });
    }

    spec() {
      return spec();
    }

    async checkConnection(config) {
      const s = session(config);
      const data = await s.gql('query { shop { name myshopifyDomain currencyCode ianaTimezone } }', {});
      const shop = data.shop;
      // One small read of each list, so a missing scope shows now and not in the sync.
      const missing = [];
      for (const [name, root] of [['orders', 'orders'], ['products', 'products'], ['customers', 'customers'], ['locations', 'locations']]) {
        try {
          await s.gql(`query { ${root}(first: 1) { nodes { id } } }`, {}); // eslint-disable-line no-await-in-loop
        } catch (error) {
          if (error.failureType === 'config_error') missing.push(name);
          else throw error;
        }
      }
      if (missing.length === 4) return [false, `Connected to ${shop.name}, but the app can read none of orders, products, customers or locations. Give it read_orders, read_products, read_customers and read_locations.`];
      return [true, `Connected to ${shop.name} (${shop.myshopifyDomain}, ${shop.currencyCode}), Admin API ${s.version}.${missing.length ? ` No access to: ${missing.join(', ')}.` : ''}`];
    }

    async streams(config) {
      return Object.keys(STREAMS).map((name) => new ShopifyStream(name, config));
    }
  }

  return new ShopifySource();
};

module.exports = { createShopifySource, STREAMS, storeDomainOf, spec, DEFAULT_API_VERSION };
