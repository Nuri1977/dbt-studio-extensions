'use strict';
// Recorded Shopify GraphQL Admin API for the tests: orders with line items,
// products with variants, customers, collections and locations in the shape
// the GraphQL Admin API reference documents, served the way the connections
// answer: first/after cursor paging, sortKey UPDATED_AT, the
// `updated_at:>='…'` search syntax, nested connections with pageInfo, node(id)
// for the rest of a nested list, a rate limit answer (THROTTLED with the
// cost extension) once, a refusal for a query whose cost passes 1,000, and the
// client credentials token endpoint. The GraphQL text is not parsed: the
// root field, nested connections and variables are read from it, and every
// field of a node is sent. Not captured from a real store.

const STORE = 'rosetta-shop.myshopify.com';
const TOKEN = 'shpat_recorded0000000000000000000000';
const CLIENT = { id: 'recorded-client-id', secret: 'shpss_recorded' };
const T0 = Date.parse('2025-01-01T00:00:00Z');
const HOUR = 3600000;
const gid = (type, n) => `gid://shopify/${type}/${n}`;
const moneyBag = (amount) => ({ shopMoney: { amount: amount.toFixed(2), currencyCode: 'EUR' }, presentmentMoney: { amount: amount.toFixed(2), currencyCode: 'EUR' } });
const isoOf = (t) => new Date(t).toISOString().replace('.000Z', 'Z');
const ADDRESS = (i) => ({ city: ['Skopje', 'Bitola', 'Berlin'][i % 3], provinceCode: null, countryCodeV2: i % 3 === 2 ? 'DE' : 'MK', zip: String(1000 + (i % 50)), address1: `Street ${i}` });

// Rough query cost, as Shopify counts it: each object 1, a connection its `first` times its node's cost.
const WEIGHT = { orders: 16, products: 3, customers: 5, collections: 4, locations: 2, lineItems: 9, variants: 3 };

const lineItemsOf = (i) => {
  const n = 1 + (i % 14); // up to 14, so some orders need a second page of line items
  return Array.from({ length: n }, (_, k) => {
    const price = 5 + ((i + k) % 20) * 2.5;
    const qty = 1 + ((i + k) % 3);
    return { id: gid('LineItem', i * 100 + k + 1), name: `Product ${1 + ((i + k) % 60)} - M`, title: `Product ${1 + ((i + k) % 60)}`, sku: `SKU-${1 + ((i + k) % 60)}-M`, vendor: 'Rosetta', quantity: qty, currentQuantity: qty, unfulfilledQuantity: i % 4 === 0 ? qty : 0, taxable: true, requiresShipping: true, variant: { id: gid('ProductVariant', 1000 + ((i + k) % 60)) }, product: { id: gid('Product', 1 + ((i + k) % 60)) }, originalUnitPriceSet: moneyBag(price), discountedUnitPriceSet: moneyBag(k === 0 && i % 5 === 0 ? price * 0.9 : price), totalDiscountSet: moneyBag(k === 0 && i % 5 === 0 ? price * 0.1 * qty : 0) };
  });
};

const order = (i, updated) => {
  const items = lineItemsOf(i);
  const subtotal = items.reduce((s, li) => s + Number(li.discountedUnitPriceSet.shopMoney.amount) * li.quantity, 0);
  const created = T0 + i * 6 * HOUR;
  return {
    id: gid('Order', 5000 + i), legacyResourceId: String(5000 + i), name: `#${1000 + i}`, createdAt: isoOf(created), updatedAt: isoOf(updated || created + (i % 3) * HOUR), processedAt: isoOf(created),
    cancelledAt: i % 25 === 0 ? isoOf(created + 2 * HOUR) : null, cancelReason: i % 25 === 0 ? 'CUSTOMER' : null, closedAt: i % 2 ? isoOf(created + 48 * HOUR) : null,
    displayFinancialStatus: i % 25 === 0 ? 'REFUNDED' : i % 7 === 0 ? 'PENDING' : 'PAID', displayFulfillmentStatus: i % 4 === 0 ? 'UNFULFILLED' : 'FULFILLED', currencyCode: 'EUR', presentmentCurrencyCode: 'EUR', test: false, confirmed: true, sourceName: i % 3 ? 'web' : 'pos', tags: i % 10 === 0 ? ['wholesale'] : [], note: null,
    subtotalPriceSet: moneyBag(subtotal), totalPriceSet: moneyBag(subtotal + 4.99), totalTaxSet: moneyBag(subtotal * 0.18 / 1.18), totalDiscountsSet: moneyBag(0), totalShippingPriceSet: moneyBag(4.99), totalRefundedSet: moneyBag(i % 25 === 0 ? subtotal + 4.99 : 0),
    customer: { id: gid('Customer', 700 + (i % 150) + 1) }, email: `customer${(i % 150) + 1}@example.com`, phone: null, shippingAddress: ADDRESS(i), billingAddress: ADDRESS(i),
    lineItems: items,
  };
};

const product = (i, updated) => {
  const n = 1 + (i % 20); // up to 20 variants, so some products need a second page
  const created = T0 + i * 24 * HOUR;
  const upd = updated || created + 12 * HOUR;
  return {
    id: gid('Product', i), legacyResourceId: String(i), title: `Product ${i}`, handle: `product-${i}`, vendor: 'Rosetta', productType: ['Shirts', 'Mugs', 'Posters'][i % 3], status: i % 15 === 0 ? 'DRAFT' : 'ACTIVE', tags: ['summer'], createdAt: isoOf(created), updatedAt: isoOf(upd), publishedAt: i % 15 === 0 ? null : isoOf(created), totalInventory: n * 10, tracksInventory: true, onlineStoreUrl: i % 15 === 0 ? null : `https://${STORE}/products/product-${i}`,
    priceRangeV2: { minVariantPrice: { amount: (5 + i).toFixed(2), currencyCode: 'EUR' }, maxVariantPrice: { amount: (5 + i + n).toFixed(2), currencyCode: 'EUR' } },
    variants: Array.from({ length: n }, (_, k) => ({ id: gid('ProductVariant', i * 100 + k), legacyResourceId: String(i * 100 + k), title: ['S', 'M', 'L', 'XL'][k % 4] + (k >= 4 ? ` / ${Math.floor(k / 4)}` : ''), sku: `SKU-${i}-${k}`, price: (5 + i + k).toFixed(2), compareAtPrice: k === 0 ? (10 + i).toFixed(2) : null, inventoryQuantity: 10 - (k % 12), position: k + 1, taxable: true, availableForSale: k % 12 !== 11, createdAt: isoOf(created), updatedAt: isoOf(upd), inventoryItem: { id: gid('InventoryItem', 90000 + i * 100 + k) }, selectedOptions: [{ name: 'Size', value: ['S', 'M', 'L', 'XL'][k % 4] }] })),
  };
};

const customer = (i, updated) => {
  const created = T0 + i * 20 * HOUR;
  return { id: gid('Customer', 700 + i), legacyResourceId: String(700 + i), state: i % 9 === 0 ? 'INVITED' : 'ENABLED', tags: i % 12 === 0 ? ['vip'] : [], taxExempt: false, numberOfOrders: String(i % 6), amountSpent: { amount: (i * 13.5).toFixed(2), currencyCode: 'EUR' }, createdAt: isoOf(created), updatedAt: isoOf(updated || created + HOUR), verifiedEmail: i % 4 !== 0, firstName: ['Ana', 'Marko', 'Elena'][i % 3], lastName: `Example${i}`, defaultEmailAddress: { emailAddress: `customer${i}@example.com`, marketingState: i % 3 ? 'SUBSCRIBED' : 'NOT_SUBSCRIBED' }, defaultPhoneNumber: i % 2 ? { phoneNumber: `+38970${String(100000 + i).slice(-6)}` } : null, defaultAddress: ADDRESS(i) };
};

const collection = (i) => ({ id: gid('Collection', 300 + i), legacyResourceId: String(300 + i), title: `Collection ${i}`, handle: `collection-${i}`, sortOrder: 'BEST_SELLING', updatedAt: isoOf(T0 + i * 72 * HOUR), productsCount: { count: 5 * i, precision: 'EXACT' }, ruleSet: i % 3 === 0 ? { appliedDisjunctively: false, rules: [{ column: 'TAG', relation: 'EQUALS', condition: 'summer' }] } : null });
const location = (i) => ({ id: gid('Location', 60 + i), legacyResourceId: String(60 + i), name: ['Main warehouse', 'Skopje shop', 'Pop-up'][i - 1], isActive: i !== 3, fulfillsOnlineOrders: i === 1, createdAt: '2024-01-10T09:00:00Z', updatedAt: '2025-06-01T09:00:00Z', address: { city: i === 1 ? 'Skopje' : 'Bitola', provinceCode: null, countryCode: 'MK', zip: '1000' } });

const createShopifyApi = () => {
  let data;
  let calls = 0;
  let throttledOnce = false;
  let accessToken = null;
  let issued = 0;
  const build = () => {
    data = {
      orders: Array.from({ length: 400 }, (_, k) => order(k + 1)),
      products: Array.from({ length: 60 }, (_, k) => product(k + 1)),
      customers: Array.from({ length: 150 }, (_, k) => customer(k + 1)),
      collections: Array.from({ length: 12 }, (_, k) => collection(k + 1)),
      locations: Array.from({ length: 3 }, (_, k) => location(k + 1)),
    };
  };
  build();
  const cursorOf = (n) => Buffer.from(JSON.stringify({ last_id: n })).toString('base64');
  const offsetOf = (c) => (c ? JSON.parse(Buffer.from(c, 'base64').toString()).last_id : 0);
  const gqlError = (message, code, extra = {}) => ({ json: { errors: [{ message, extensions: { code, ...extra } }] } });
  const cost = (requested) => ({ requestedQueryCost: requested, actualQueryCost: requested, throttleStatus: { maximumAvailable: 2000, currentlyAvailable: 1900, restoreRate: 100 } });

  const connection = (rows, first, after, child, childFirst) => {
    const start = offsetOf(after);
    const page = rows.slice(start, start + first);
    const nodes = page.map((n) => {
      if (!child) return n;
      const list = n[child];
      return { ...n, [child]: { nodes: list.slice(0, childFirst), pageInfo: { hasNextPage: list.length > childFirst, endCursor: cursorOf(Math.min(childFirst, list.length)) } } };
    });
    return { nodes, pageInfo: { hasNextPage: start + first < rows.length, endCursor: cursorOf(start + page.length) } };
  };

  const handler = (req) => {
    if (req.method === 'POST' && req.path === '/admin/oauth/access_token') {
      const b = req.body || {};
      if (b.grant_type !== 'client_credentials' || b.client_id !== CLIENT.id || b.client_secret !== CLIENT.secret) return { status: 400, json: { error: 'invalid_client', error_description: 'Client authentication failed' } };
      issued += 1;
      accessToken = `shpca_recorded${issued}`;
      return { json: { access_token: accessToken, scope: 'read_orders,read_products,read_customers,read_locations', expires_in: 86399 } };
    }
    const m = req.path.match(/^\/admin\/api\/(\d{4}-\d{2})\/graphql\.json$/);
    if (!m || req.method !== 'POST') return { status: 404, json: { errors: 'Not Found' } };
    const t = req.headers['x-shopify-access-token'];
    if (t !== TOKEN && t !== accessToken) return { status: 401, json: { errors: '[API] Invalid API key or access token (unrecognized login or wrong password)' } };
    calls += 1;
    const { query = '', variables = {} } = req.body || {};
    if ((query.match(/{/g) || []).length !== (query.match(/}/g) || []).length) return gqlError('syntax error, unexpected end of file', 'GRAPHQL_PARSE_FAILED');
    if (/\bshop\s*{/.test(query)) return { json: { data: { shop: { name: 'Rosetta Shop', myshopifyDomain: STORE, currencyCode: 'EUR', ianaTimezone: 'Europe/Skopje' } }, extensions: { cost: cost(1) } } };
    // The rest of a nested list.
    if (/node\(id: \$id\)/.test(query)) {
      const field = /\.\.\. on (Order|Product) \{ (lineItems|variants)\(first: (\d+)/.exec(query);
      const [, type, child, first] = field;
      const parent = (type === 'Order' ? data.orders : data.products).find((x) => x.id === variables.id);
      const list = parent[child];
      const start = offsetOf(variables.after);
      const page = list.slice(start, start + Number(first));
      return { json: { data: { node: { [child]: { nodes: page, pageInfo: { hasNextPage: start + page.length < list.length, endCursor: cursorOf(start + page.length) } } } }, extensions: { cost: cost(Number(first) * WEIGHT[child]) } } };
    }
    const root = /^\s*query[^{]*\{\s*(\w+)\(/.exec(query);
    if (!root || !data[root[1]]) return gqlError(`Field '${root ? root[1] : '?'}' doesn't exist on type 'QueryRoot'`, 'undefinedField');
    const name = root[1];
    const first = Number(variables.first || (/first: (\d+)/.exec(query) || [])[1]);
    if (!first || first > 250) return gqlError('The first argument must be between 1 and 250', 'BAD_REQUEST');
    const nested = /(lineItems|variants)\(first: (\d+)\)/.exec(query);
    const requested = first * ((nested ? 1 : WEIGHT[name]) + (nested ? Number(nested[2]) * WEIGHT[nested[1]] : 0)) + 2;
    if (requested > 1000) return { json: { errors: [{ message: `Query cost is ${requested}, which exceeds the single query max cost limit (1000).`, extensions: { code: 'MAX_COST_EXCEEDED', cost: requested, maxCost: 1000 } }] } };
    if (calls === 6 && !throttledOnce) {
      throttledOnce = true;
      return { json: { errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED', documentation: 'https://shopify.dev/api/usage/rate-limits' } }], extensions: { cost: { requestedQueryCost: requested, actualQueryCost: null, throttleStatus: { maximumAvailable: 2000, currentlyAvailable: Math.max(0, requested - 100), restoreRate: 100 } } } } };
    }
    let rows = data[name].slice();
    if (variables.query) {
      const f = /^updated_at:>='([^']+)'$/.exec(variables.query);
      if (!f) return gqlError(`query not recorded: ${variables.query}`, 'BAD_REQUEST');
      const from = Date.parse(f[1]);
      rows = rows.filter((r) => Date.parse(r.updatedAt) >= from);
    }
    if (/sortKey: UPDATED_AT/.test(query)) rows.sort((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt) || (a.id < b.id ? -1 : 1));
    return { json: { data: { [name]: connection(rows, first, variables.after, nested && nested[1], nested && Number(nested[2])) }, extensions: { cost: cost(requested) } } };
  };

  return {
    store: STORE,
    token: TOKEN,
    client: CLIENT,
    handler,
    // A while later: 5 new orders, 2 orders refunded, a product edited,
    // 3 new customers and one changed; the client credentials token expires.
    advance: () => {
      const now = Date.now() - 120000;
      for (let k = 1; k <= 5; k += 1) data.orders.push(order(400 + k, now + k * 1000));
      for (const i of [3, 150]) Object.assign(data.orders[i - 1], { updatedAt: isoOf(now + 10000 + i), displayFinancialStatus: 'REFUNDED' });
      data.products[9] = product(10, now + 20000);
      for (let k = 1; k <= 3; k += 1) data.customers.push(customer(150 + k, now + 30000 + k));
      data.customers[19].updatedAt = isoOf(now + 40000);
      accessToken = 'expired';
    },
    data: () => data,
  };
};

module.exports = { createShopifyApi, STORE, TOKEN, CLIENT, lineItemsOf };
