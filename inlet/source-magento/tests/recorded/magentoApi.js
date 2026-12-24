'use strict';
// Recorded Magento / Adobe Commerce REST API (V1) for the tests, written by
// hand from Adobe's own documentation (developer.adobe.com/commerce/webapi:
// the REST reference, "Search using REST endpoints" and "Token-based
// authentication"), in the shape it documents. NOT captured from a real
// store: every record here is sample data made up for the tests.
//
// https://shop.example.com/rest/<store code>/V1/..., signed in with an
// integration's access token as Authorization: Bearer; a wrong or missing
// token answers 401 { message: "The consumer isn't authorized to access
// %resources.", parameters: { resources } }, an unknown path 404 { message:
// "Request does not match any route." }. Search endpoints (orders, invoices,
// creditmemos, shipments, customers/search, products, categories/list,
// customerGroups/search, cmsPage/search, cmsBlock/search, inventory/sources,
// salesRules/search, coupons/search) take searchCriteria[filter_groups][g]
// [filters][f][field|value|condition_type], searchCriteria[sortOrders][i]
// [field|direction], searchCriteria[pageSize] and [currentPage], and answer
// { items, search_criteria, total_count }. As Magento does, a currentPage
// past the end answers the last page again (so a client must stop by
// total_count), no pageSize answers every match, and a pageSize over the
// Web API maximum (300) is refused. Times are UTC without a zone
// ('2025-01-01 10:00:00'). store/websites, store/storeViews and
// store/storeConfigs answer plain lists. One 429 on the way (a proxy or CDN
// limit in front of the store; Magento itself documents none).

const ORIGIN = 'https://shop.example.com';
const TOKEN = 'recorded-magento-integration-token-0000';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const T0 = Date.parse('2024-12-20T00:00:00Z');
const MAX_PAGE_SIZE = 300;
const COUNTS = { orders: 640, customers: 430, products: 380, categories: 42, cmsPages: 14, cmsBlocks: 23, salesRules: 9, coupons: 300 };
const STORES = ['default', 'french', 'all'];

const mage = (t) => new Date(t).toISOString().slice(0, 19).replace('T', ' ');
const pad = (k, n) => String(k).padStart(n, '0');
const money = (x) => Math.round(x * 100) / 100;
const unauthorized = (resources) => ({ status: 401, json: { message: "The consumer isn't authorized to access %resources.", parameters: { resources } } });
const noRoute = () => ({ status: 404, json: { message: 'Request does not match any route.', trace: null } });
const FIRST = ['Ana', 'Marko', 'Elena', 'Petar', 'Ivana', 'Luka', 'Sara', 'Nikola'];
const LAST = ['Petrova', 'Jovanov', 'Stojanova', 'Nikolov', 'Trajkova', 'Ilievski'];

const createMagentoApi = () => {
  let data;
  let calls = 0;
  let limited = 0;

  const address = (k, type, parentId) => ({
    address_type: type,
    entity_id: 2 * k + (type === 'billing' ? 1 : 2),
    parent_id: parentId,
    firstname: FIRST[k % 8],
    lastname: LAST[k % 6],
    email: `customer${k % 430}@example.com`,
    street: [`${k % 90 + 1} Main Street`],
    city: ['Skopje', 'Bitola', 'Ohrid'][k % 3],
    postcode: `${1000 + (k % 9) * 100}`,
    country_id: 'MK',
    telephone: `+389 70 ${pad(k % 1000000, 6)}`,
  });

  const order = (k, created, updated, status) => {
    const id = k + 1;
    const guest = k % 9 === 0;
    const qty = 1 + (k % 3);
    const price = money(19.9 + (k % 40) * 2.5);
    const subtotal = money(price * qty);
    const discount = k % 10 === 0 ? money(-subtotal * 0.1) : 0;
    const tax = money((subtotal + discount) * 0.18);
    const grand = money(subtotal + discount + tax + 5);
    const state = status === 'canceled' ? 'canceled' : status === 'complete' ? 'complete' : status === 'closed' ? 'closed' : status === 'pending' ? 'new' : 'processing';
    const item = { item_id: 10 * id, order_id: id, product_id: 1 + (k % COUNTS.products), sku: `MB-${pad(1 + (k % COUNTS.products), 4)}`, name: `Product ${1 + (k % COUNTS.products)}`, product_type: 'simple', qty_ordered: qty, qty_invoiced: k % 8 === 7 ? 0 : qty, price, base_price: price, row_total: subtotal, tax_amount: tax, tax_percent: 18, created_at: mage(created), updated_at: mage(updated) };
    return {
      entity_id: id,
      increment_id: pad(id, 9),
      state,
      status,
      store_id: k % 6 === 5 ? 2 : 1,
      store_name: k % 6 === 5 ? 'Main Website\nMain Website Store\nFrench Store View' : 'Main Website\nMain Website Store\nDefault Store View',
      customer_id: guest ? null : 1 + (k % COUNTS.customers),
      customer_email: `customer${k % 430}@example.com`,
      customer_firstname: FIRST[k % 8],
      customer_lastname: LAST[k % 6],
      customer_group_id: guest ? 0 : 1,
      customer_is_guest: guest ? 1 : 0,
      customer_note_notify: 1,
      base_currency_code: 'EUR',
      global_currency_code: 'EUR',
      order_currency_code: 'EUR',
      store_currency_code: 'EUR',
      subtotal,
      base_subtotal: subtotal,
      discount_amount: discount,
      tax_amount: tax,
      shipping_amount: 5,
      grand_total: grand,
      base_grand_total: grand,
      total_paid: k % 8 === 7 ? null : grand,
      total_refunded: status === 'closed' ? grand : null,
      total_qty_ordered: qty,
      total_item_count: 1,
      weight: qty * 0.5,
      coupon_code: k % 10 === 0 ? 'WELCOME10' : null,
      discount_description: k % 10 === 0 ? 'WELCOME10' : null,
      shipping_description: 'Flat Rate - Fixed',
      quote_id: 5000 + id,
      remote_ip: `203.0.113.${k % 250}`,
      protect_code: `pc${pad(id, 8)}`,
      email_sent: 1,
      items: [item],
      billing_address: address(k, 'billing', id),
      payment: { entity_id: id, parent_id: id, method: ['checkmo', 'banktransfer', 'cashondelivery'][k % 3], amount_ordered: grand, base_amount_ordered: grand, amount_paid: k % 8 === 7 ? null : grand, additional_information: [['Check / Money order', 'Bank Transfer Payment', 'Cash On Delivery'][k % 3]] },
      status_histories: status === 'complete' ? [{ entity_id: 9000 + id, parent_id: id, status: 'complete', comment: 'Shipped', is_customer_notified: 1, entity_name: 'order', created_at: mage(updated) }] : [],
      extension_attributes: {
        shipping_assignments: [{ shipping: { address: address(k, 'shipping', id), method: 'flatrate_flatrate', total: { shipping_amount: 5, base_shipping_amount: 5 } }, items: [item] }],
        payment_additional_info: [{ key: 'method_title', value: ['Check / Money order', 'Bank Transfer Payment', 'Cash On Delivery'][k % 3] }],
        applied_taxes: [{ code: 'VAT', title: 'VAT', percent: 18, amount: tax, base_amount: tax }],
        item_applied_taxes: [],
        converting_from_quote: false,
      },
      created_at: mage(created),
      updated_at: mage(updated),
    };
  };

  const statusOf = (k) => (k % 23 === 0 ? 'canceled' : k % 14 === 3 ? 'closed' : k % 5 === 4 || k % 8 === 7 ? (k % 8 === 7 ? 'pending' : 'processing') : 'complete');
  const orderCreated = (k) => T0 + k * 12 * HOUR + k * 1000;
  const orderUpdated = (k) => orderCreated(k) + (k % 7 === 0 ? 30 * DAY : (k % 3) * HOUR);

  const invoice = (o, at) => ({
    entity_id: o.entity_id,
    increment_id: o.increment_id,
    order_id: o.entity_id,
    state: 2,
    store_id: o.store_id,
    base_currency_code: 'EUR',
    order_currency_code: 'EUR',
    store_currency_code: 'EUR',
    global_currency_code: 'EUR',
    subtotal: o.subtotal,
    discount_amount: o.discount_amount,
    tax_amount: o.tax_amount,
    shipping_amount: o.shipping_amount,
    grand_total: o.grand_total,
    base_grand_total: o.base_grand_total,
    total_qty: o.total_qty_ordered,
    billing_address_id: o.billing_address.entity_id,
    email_sent: 1,
    transaction_id: o.payment.method === 'banktransfer' ? `BT-${pad(o.entity_id, 7)}` : null,
    items: o.items.map((i) => ({ entity_id: i.item_id, parent_id: o.entity_id, order_item_id: i.item_id, product_id: i.product_id, sku: i.sku, name: i.name, qty: i.qty_ordered, price: i.price, row_total: i.row_total, tax_amount: i.tax_amount })),
    comments: [],
    created_at: mage(at),
    updated_at: mage(at),
  });

  const shipment = (o, at) => ({
    entity_id: o.entity_id,
    increment_id: o.increment_id,
    order_id: o.entity_id,
    store_id: o.store_id,
    customer_id: o.customer_id,
    billing_address_id: o.billing_address.entity_id,
    shipping_address_id: o.billing_address.entity_id + 1,
    total_qty: o.total_qty_ordered,
    total_weight: o.weight,
    email_sent: o.entity_id % 4 === 0 ? 0 : 1,
    items: o.items.map((i) => ({ entity_id: i.item_id, parent_id: o.entity_id, order_item_id: i.item_id, product_id: i.product_id, sku: i.sku, name: i.name, qty: i.qty_ordered, price: i.price, weight: 0.5 })),
    tracks: [{ entity_id: o.entity_id, parent_id: o.entity_id, order_id: o.entity_id, carrier_code: o.entity_id % 2 ? 'ups' : 'dhl', title: o.entity_id % 2 ? 'United Parcel Service' : 'DHL', track_number: `1Z${pad(o.entity_id, 12)}`, qty: o.total_qty_ordered, weight: o.weight, created_at: mage(at), updated_at: mage(at) }],
    comments: [],
    packages: [],
    created_at: mage(at),
    updated_at: mage(at),
  });

  const creditMemo = (o, n, at) => ({
    entity_id: n,
    increment_id: pad(n, 9),
    order_id: o.entity_id,
    invoice_id: o.entity_id,
    state: 2,
    creditmemo_status: null,
    store_id: o.store_id,
    base_currency_code: 'EUR',
    order_currency_code: 'EUR',
    subtotal: o.subtotal,
    adjustment: 0,
    adjustment_positive: 0,
    adjustment_negative: 0,
    shipping_amount: o.shipping_amount,
    tax_amount: o.tax_amount,
    grand_total: o.grand_total,
    base_grand_total: o.base_grand_total,
    email_sent: 1,
    items: o.items.map((i) => ({ entity_id: 100 * n, parent_id: n, order_item_id: i.item_id, product_id: i.product_id, sku: i.sku, name: i.name, qty: i.qty_ordered, price: i.price, row_total: i.row_total })),
    comments: [{ entity_id: n, parent_id: n, comment: 'Refund requested by the customer', is_customer_notified: 0, is_visible_on_front: 0, created_at: mage(at) }],
    created_at: mage(at),
    updated_at: mage(at),
  });

  const customer = (k, created, updated) => ({
    id: k + 1,
    group_id: k % 25 === 0 ? 2 : 1,
    default_billing: String(k + 1),
    default_shipping: String(k + 1),
    created_at: mage(created),
    updated_at: mage(updated),
    created_in: k % 6 === 5 ? 'French Store View' : 'Default Store View',
    ...(k % 4 === 0 ? { dob: `19${70 + (k % 30)}-0${1 + (k % 9)}-15` } : {}),
    email: `customer${k}@example.com`,
    firstname: FIRST[k % 8],
    lastname: LAST[k % 6],
    ...(k % 11 === 0 ? { middlename: 'M.' } : {}),
    gender: k % 3,
    store_id: k % 6 === 5 ? 2 : 1,
    website_id: 1,
    ...(k % 37 === 0 ? { confirmation: `c0nf${pad(k, 28)}` } : {}),
    addresses: [{ id: k + 1, customer_id: k + 1, region: { region_code: null, region: null, region_id: 0 }, region_id: 0, country_id: 'MK', street: [`${k % 90 + 1} Main Street`], telephone: `+389 70 ${pad(k, 6)}`, postcode: '1000', city: 'Skopje', firstname: FIRST[k % 8], lastname: LAST[k % 6], default_shipping: true, default_billing: true }],
    disable_auto_group_change: 0,
    extension_attributes: { is_subscribed: k % 3 === 0 },
  });

  const product = (k, created, updated) => {
    const id = k + 1;
    const configurable = k % 19 === 0;
    return {
      id,
      sku: `MB-${pad(id, 4)}`,
      name: `Product ${id}`,
      attribute_set_id: configurable ? 9 : 4,
      price: configurable ? 0 : money(19.9 + (k % 40) * 2.5),
      status: k % 29 === 0 ? 2 : 1,
      visibility: configurable || k % 19 !== 1 ? 4 : 1,
      type_id: configurable ? 'configurable' : k % 31 === 0 ? 'virtual' : 'simple',
      created_at: mage(created),
      updated_at: mage(updated),
      ...(k % 31 === 0 ? {} : { weight: 0.5 }),
      extension_attributes: {
        website_ids: [1],
        category_links: [{ position: k % 10, category_id: String(3 + (k % 40)) }, ...(k % 4 === 0 ? [{ position: 0, category_id: '3' }] : [])],
        stock_item: { item_id: id, product_id: id, stock_id: 1, qty: k % 17 === 0 ? 0 : 10 + (k % 50), is_in_stock: k % 17 !== 0, manage_stock: true },
      },
      product_links: [],
      options: [],
      media_gallery_entries: k % 2 ? [{ id, media_type: 'image', label: null, position: 1, disabled: false, types: ['image', 'small_image', 'thumbnail'], file: `/m/b/mb-${pad(id, 4)}.jpg` }] : [],
      tier_prices: [],
      custom_attributes: [
        { attribute_code: 'description', value: `<p>Description of product ${id}</p>` },
        { attribute_code: 'url_key', value: `product-${id}` },
        { attribute_code: 'tax_class_id', value: '2' },
      ],
    };
  };

  const category = (id, updated) => {
    // 1 is the root, 2 the store's root category (Default Category); 3 and
    // up hang under 2, every fifth one level deeper under the one before.
    const parent = id === 1 ? 0 : id === 2 ? 1 : id % 5 === 0 ? id - 1 : 2;
    const level = id === 1 ? 0 : id === 2 ? 1 : id % 5 === 0 ? 3 : 2;
    const path = id === 1 ? '1' : id === 2 ? '1/2' : id % 5 === 0 ? `1/2/${id - 1}/${id}` : `1/2/${id}`;
    return { id, parent_id: parent, name: id === 1 ? 'Root Catalog' : id === 2 ? 'Default Category' : `Category ${id}`, is_active: id % 13 !== 0, position: id, level, children: '', created_at: mage(T0 - 400 * DAY + id * HOUR), updated_at: mage(updated), path, available_sort_by: [], include_in_menu: id !== 41, custom_attributes: [{ attribute_code: 'url_key', value: `category-${id}` }, { attribute_code: 'display_mode', value: 'PRODUCTS' }] };
  };

  const cmsPage = (id) => ({ id, identifier: id === 1 ? 'no-route' : id === 2 ? 'home' : `page-${id}`, title: id === 1 ? '404 Not Found' : id === 2 ? 'Home Page' : `Page ${id}`, page_layout: id === 2 ? '1column' : '2columns-right', meta_title: id === 2 ? 'Welcome' : null, meta_keywords: id === 2 ? 'shop, store' : null, meta_description: id === 2 ? 'Our shop' : null, content_heading: `Heading ${id}`, content: `<p>Content of page ${id}</p>`, creation_time: mage(T0 - 200 * DAY + id * DAY), update_time: mage(T0 + id * DAY), sort_order: '0', active: id % 7 !== 0 });
  const cmsBlock = (id) => ({ id, identifier: `block-${id}`, title: `Block ${id}`, content: `<div>Block ${id}</div>`, creation_time: mage(T0 - 100 * DAY + id * DAY), update_time: mage(T0 + id * HOUR), active: id % 6 !== 0 });
  const salesRule = (id) => ({
    rule_id: id,
    name: id === 3 ? 'Black Friday codes' : `Promotion ${id}`,
    store_labels: [{ store_id: 0, store_label: `Promotion ${id}` }],
    description: id % 2 ? `Discount ${id}` : null,
    website_ids: [1],
    customer_group_ids: id % 3 === 0 ? [1, 2] : [0, 1, 2, 3],
    from_date: '2025-01-01',
    ...(id % 4 === 0 ? { to_date: '2025-12-31' } : {}),
    uses_per_customer: id % 2,
    is_active: id !== 9,
    condition: { condition_type: 'Magento\\SalesRule\\Model\\Rule\\Condition\\Combine', conditions: [], aggregator_type: 'all', operator: null, value: '1' },
    action_condition: { condition_type: 'Magento\\SalesRule\\Model\\Rule\\Condition\\Product\\Combine', conditions: [], aggregator_type: 'all', operator: null, value: '1' },
    stop_rules_processing: id === 3,
    is_advanced: true,
    sort_order: id,
    simple_action: ['by_percent', 'by_fixed', 'cart_fixed', 'buy_x_get_y'][id % 4],
    discount_amount: 10 + id,
    discount_qty: 0,
    discount_step: 0,
    apply_to_shipping: false,
    times_used: id * 7,
    is_rss: true,
    coupon_type: id === 3 ? 'AUTO' : id <= 5 ? 'SPECIFIC_COUPON' : 'NO_COUPON',
    use_auto_generation: id === 3,
    uses_per_coupon: id === 3 ? 1 : 0,
    simple_free_shipping: '0',
    extension_attributes: { reward_points_delta: 0 },
  });
  // Coupons 1, 2, 4 and 5 are the specific codes of rules 1, 2, 4 and 5;
  // the rest are rule 3's generated codes.
  const coupon = (id, at) => {
    const specific = { 1: 1, 2: 2, 3: 4, 4: 5 }[id];
    return { coupon_id: id, rule_id: specific || 3, code: specific ? (specific === 1 ? 'WELCOME10' : `PROMO${specific}`) : `BF-${pad(id * 7919 % 100000, 5)}`, usage_limit: specific ? 0 : 1, usage_per_customer: specific ? 1 : 0, times_used: id % 5 === 0 ? 1 : 0, is_primary: !!specific, created_at: mage(at), ...(specific ? {} : { expiration_date: '2025-12-01 00:00:00' }), type: specific ? 0 : 1 };
  };

  const build = () => {
    const orders = Array.from({ length: COUNTS.orders }, (_, k) => order(k, orderCreated(k), orderUpdated(k), statusOf(k)));
    data = {
      orders,
      // Every order but the pending ones is invoiced an hour after it was placed.
      invoices: orders.filter((o, k) => k % 8 !== 7).map((o) => invoice(o, orderCreated(o.entity_id - 1) + HOUR)),
      // Shipped a day after (every fifth order still processing is not).
      shipments: orders.filter((o, k) => k % 5 !== 4 && k % 8 !== 7 && k % 23 !== 0).map((o) => shipment(o, orderCreated(o.entity_id - 1) + DAY)),
      creditMemos: orders.filter((o, k) => k % 14 === 3).map((o, i) => creditMemo(o, i + 1, orderCreated(o.entity_id - 1) + 3 * DAY)),
      customers: Array.from({ length: COUNTS.customers }, (_, k) => customer(k, T0 - 200 * DAY + k * 16 * HOUR + k * 1000, T0 - 200 * DAY + k * 16 * HOUR + k * 1000 + (k % 4) * 2 * DAY)),
      products: Array.from({ length: COUNTS.products }, (_, k) => product(k, T0 - 300 * DAY + k * DAY, T0 + k * 18 * HOUR + k * 1000)),
      categories: Array.from({ length: COUNTS.categories }, (_, k) => category(k + 1, T0 + k * DAY)),
      customerGroups: [
        { id: 0, code: 'NOT LOGGED IN', tax_class_id: 3, tax_class_name: 'Retail Customer' },
        { id: 1, code: 'General', tax_class_id: 3, tax_class_name: 'Retail Customer' },
        { id: 2, code: 'Wholesale', tax_class_id: 3, tax_class_name: 'Retail Customer' },
        { id: 3, code: 'Retailer', tax_class_id: 3, tax_class_name: 'Retail Customer' },
      ],
      websites: [
        { id: 0, code: 'admin', name: 'Admin', default_group_id: 0 },
        { id: 1, code: 'base', name: 'Main Website', default_group_id: 1 },
      ],
      storeViews: [
        { id: 0, code: 'admin', name: 'Admin', website_id: 0, store_group_id: 0, is_active: 1 },
        { id: 1, code: 'default', name: 'Default Store View', website_id: 1, store_group_id: 1, is_active: 1 },
        { id: 2, code: 'french', name: 'French Store View', website_id: 1, store_group_id: 1, is_active: 0 },
      ],
      storeConfigs: [
        { id: 1, code: 'default', website_id: 1, locale: 'en_US', base_currency_code: 'EUR', default_display_currency_code: 'EUR', timezone: 'Europe/Skopje', weight_unit: 'kgs', base_url: `${ORIGIN}/`, base_link_url: `${ORIGIN}/`, base_static_url: `${ORIGIN}/static/`, base_media_url: `${ORIGIN}/media/`, secure_base_url: `${ORIGIN}/`, secure_base_link_url: `${ORIGIN}/` },
        { id: 2, code: 'french', website_id: 1, locale: 'fr_FR', base_currency_code: 'EUR', default_display_currency_code: 'EUR', timezone: 'Europe/Paris', weight_unit: 'kgs', base_url: `${ORIGIN}/fr/`, base_link_url: `${ORIGIN}/fr/`, base_static_url: `${ORIGIN}/static/`, base_media_url: `${ORIGIN}/media/`, secure_base_url: `${ORIGIN}/fr/`, secure_base_link_url: `${ORIGIN}/fr/` },
      ],
      cmsPages: Array.from({ length: COUNTS.cmsPages }, (_, k) => cmsPage(k + 1)),
      cmsBlocks: Array.from({ length: COUNTS.cmsBlocks }, (_, k) => cmsBlock(k + 1)),
      sources: [
        { source_code: 'default', name: 'Default Source', enabled: true, description: 'Default Source', latitude: 0, longitude: 0, country_id: 'US', postcode: '00000', use_default_carrier_config: true, carrier_links: [] },
        { source_code: 'skopje_wh', name: 'Skopje warehouse', enabled: true, contact_name: 'Ana Petrova', email: 'warehouse@example.com', phone: '+389 2 000 0000', latitude: 41.9981, longitude: 21.4254, country_id: 'MK', region: 'Skopje', city: 'Skopje', street: '1 Industrial Zone', postcode: '1000', use_default_carrier_config: false, carrier_links: [{ carrier_code: 'flatrate', position: 1 }] },
        { source_code: 'bitola_store', name: 'Bitola store', enabled: false, latitude: 41.0297, longitude: 21.3292, country_id: 'MK', city: 'Bitola', postcode: '7000', use_default_carrier_config: true, carrier_links: [] },
      ],
      salesRules: Array.from({ length: COUNTS.salesRules }, (_, k) => salesRule(k + 1)),
      coupons: Array.from({ length: COUNTS.coupons }, (_, k) => coupon(k + 1, T0 + k * HOUR)),
    };
  };
  build();

  const SEARCH = {
    '/orders': ['orders', 'Magento_Sales::actions_view'],
    '/invoices': ['invoices', 'Magento_Sales::sales_invoice'],
    '/creditmemos': ['creditMemos', 'Magento_Sales::sales_creditmemo'],
    '/shipments': ['shipments', 'Magento_Sales::shipment'],
    '/customers/search': ['customers', 'Magento_Customer::customer'],
    '/products': ['products', 'Magento_Catalog::products'],
    '/categories/list': ['categories', 'Magento_Catalog::categories'],
    '/customerGroups/search': ['customerGroups', 'Magento_Customer::group'],
    '/cmsPage/search': ['cmsPages', 'Magento_Cms::page'],
    '/cmsBlock/search': ['cmsBlocks', 'Magento_Cms::block'],
    '/inventory/sources': ['sources', 'Magento_InventoryApi::source', true],
    '/salesRules/search': ['salesRules', 'Magento_SalesRule::quote'],
    '/coupons/search': ['coupons', 'Magento_SalesRule::quote'],
  };
  const LISTS = { '/store/websites': 'websites', '/store/storeViews': 'storeViews', '/store/storeConfigs': 'storeConfigs' };

  const compare = (a, b) => (typeof a === 'number' && typeof b === 'number' ? a - b : String(a ?? '').localeCompare(String(b ?? '')));
  const matches = (cond, v, value) => {
    switch (cond || 'eq') {
      case 'eq': return String(v) === String(value);
      case 'neq': return String(v) !== String(value);
      case 'gteq': case 'moreq': return v !== null && v !== undefined && compare(v, value) >= 0;
      case 'gt': return v !== null && v !== undefined && compare(v, value) > 0;
      case 'lteq': return v !== null && v !== undefined && compare(v, value) <= 0;
      case 'lt': return v !== null && v !== undefined && compare(v, value) < 0;
      case 'in': return String(value).split(',').includes(String(v));
      default: return null;
    }
  };

  // searchCriteria as Magento reads it from the query: groups of filters
  // (OR inside a group, AND between groups), sort orders, page size and
  // current page.
  const criteria = (query) => {
    const groups = [];
    const sorts = [];
    const out = { present: false };
    for (const [key, value] of query) {
      if (!key.startsWith('searchCriteria')) continue; // eslint-disable-line no-continue
      out.present = true;
      let m = /^searchCriteria\[filter_groups\]\[(\d+)\]\[filters\]\[(\d+)\]\[(field|value|condition_type)\]$/.exec(key);
      if (m) {
        groups[m[1]] = groups[m[1]] || [];
        groups[m[1]][m[2]] = { ...(groups[m[1]][m[2]] || {}), [m[3]]: value };
        continue; // eslint-disable-line no-continue
      }
      m = /^searchCriteria\[sortOrders\]\[(\d+)\]\[(field|direction)\]$/.exec(key);
      if (m) {
        sorts[m[1]] = { ...(sorts[m[1]] || {}), [m[2]]: value };
        continue; // eslint-disable-line no-continue
      }
      if (key === 'searchCriteria[pageSize]') out.pageSize = value;
      else if (key === 'searchCriteria[currentPage]') out.currentPage = value;
      else out.unknown = key;
    }
    return { ...out, groups: groups.filter(Boolean).map((g) => g.filter(Boolean)), sorts: sorts.filter(Boolean) };
  };

  const search = (req, rows, optional) => {
    const c = criteria(req.query);
    if (!c.present && !optional) return { status: 400, json: { message: '"%fieldName" is required. Enter and try again.', parameters: { fieldName: 'searchCriteria' } } };
    if (c.unknown) return { status: 400, json: { message: 'Property "%fieldName" does not have accessor method "%accessor" in class "%className".', parameters: { fieldName: c.unknown, accessor: 'get', className: 'Magento\\Framework\\Api\\SearchCriteriaInterface' } } };
    const size = c.pageSize === undefined ? null : Number(c.pageSize);
    if (size !== null && (!Number.isInteger(size) || size < 1)) return { status: 400, json: { message: 'The "%1" value is invalid. Enter a whole number and try again.', parameters: [c.pageSize] } };
    if (size !== null && size > MAX_PAGE_SIZE) return { status: 400, json: { message: 'Maximum SearchCriteria pageSize is %max', parameters: { max: MAX_PAGE_SIZE } } };
    let found = rows;
    for (const group of c.groups) {
      for (const f of group) if (matches(f.condition_type, 0, f.value) === null) return { status: 400, json: { message: 'Invalid condition type "%1".', parameters: [f.condition_type] } };
      found = found.filter((r) => group.some((f) => matches(f.condition_type, r[f.field === 'entity_id' && !('entity_id' in r) ? 'id' : f.field], f.value)));
    }
    if (c.sorts.length) {
      found = found.slice().sort((a, b) => {
        for (const s of c.sorts) {
          const field = s.field === 'entity_id' && !('entity_id' in a) ? 'id' : s.field;
          const d = compare(a[field], b[field]) * (String(s.direction || 'DESC').toUpperCase() === 'ASC' ? 1 : -1);
          if (d) return d;
        }
        return 0;
      });
    }
    let page = found;
    let current = c.currentPage === undefined ? 1 : Number(c.currentPage);
    if (size !== null) {
      // Past the end, Magento answers the last page again.
      const last = Math.max(1, Math.ceil(found.length / size));
      if (!Number.isInteger(current) || current < 1) current = 1;
      current = Math.min(current, last);
      page = found.slice((current - 1) * size, current * size);
    }
    const searchCriteria = { filter_groups: c.groups.map((g) => ({ filters: g.map((f) => ({ field: f.field, value: f.value, condition_type: f.condition_type || 'eq' })) })), ...(c.sorts.length ? { sort_orders: c.sorts.map((s) => ({ field: s.field, direction: s.direction })) } : {}), ...(size !== null ? { page_size: size, current_page: current } : {}) };
    return { json: { items: page, search_criteria: searchCriteria, total_count: found.length } };
  };

  const handler = (req) => {
    const m = /^\/rest\/([a-z][a-z0-9_]*)\/V1(\/.*)$/.exec(req.path);
    if (!m) return noRoute();
    if (!STORES.includes(m[1])) return { status: 400, json: { message: 'The store that was requested wasn\'t found. Verify the store and try again.' } };
    const p = m[2];
    const entry = SEARCH[p];
    const list = LISTS[p];
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return unauthorized(entry ? entry[1] : 'Magento_Backend::store');
    calls += 1;
    if (calls === 7) limited += 1;
    if (calls === 7) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Too many requests. Try again later.' } };
    if (req.method !== 'GET') return { status: 405, json: { message: 'Request does not match any route.' } };
    if (list) return { json: data[list] };
    if (entry) return search(req, data[entry[0]], entry[2]);
    return noRoute();
  };

  return {
    token: TOKEN,
    origin: ORIGIN,
    handler,
    data: () => data,
    limited: () => limited,
    // Three new orders (two invoiced, one shipped) and order 101 refunded;
    // two new customers and one changed; one new product and two changed; a
    // new category, CMS page, cart price rule and two coupons.
    advance: () => {
      const now = Date.now();
      const at = (minutes) => now - minutes * 60 * 1000;
      for (let j = 0; j < 3; j += 1) {
        const k = COUNTS.orders + j;
        const o = order(k, at(60 - j * 10), at(50 - j * 10), j === 2 ? 'pending' : 'processing');
        data.orders.push(o);
        if (j < 2) data.invoices.push(invoice(o, at(45 - j * 10)));
        if (j === 0) data.shipments.push(shipment(o, at(30)));
      }
      const old = data.orders[100];
      Object.assign(old, { state: 'closed', status: 'closed', total_refunded: old.grand_total, updated_at: mage(at(20)) });
      data.creditMemos.push(creditMemo(old, data.creditMemos.length + 1, at(20)));
      data.customers.push(customer(COUNTS.customers, at(40), at(40)), customer(COUNTS.customers + 1, at(35), at(35)));
      Object.assign(data.customers[12], { group_id: 2, updated_at: mage(at(25)) });
      data.products.push(product(COUNTS.products, at(55), at(55)));
      Object.assign(data.products[5], { price: 99.5, updated_at: mage(at(15)) });
      Object.assign(data.products[6], { status: 2, updated_at: mage(at(14)) });
      data.categories.push(category(COUNTS.categories + 1, at(10)));
      data.cmsPages.push(cmsPage(COUNTS.cmsPages + 1));
      data.salesRules.push(salesRule(COUNTS.salesRules + 1));
      data.coupons.push(coupon(COUNTS.coupons + 1, at(5)), coupon(COUNTS.coupons + 2, at(4)));
    },
  };
};

module.exports = { createMagentoApi, ORIGIN };
