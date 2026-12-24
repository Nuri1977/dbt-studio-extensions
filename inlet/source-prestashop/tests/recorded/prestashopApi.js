'use strict';
// Recorded PrestaShop webservice for the tests, written by hand from
// PrestaShop's own developer documentation (devdocs.prestashop-project.org:
// Getting Started, Additional list parameters, the cheat sheet, Multilingual
// fields and the resource reference pages) and the webservice's own source
// (the dispatcher, WebserviceRequest and the JSON output), in the shape they
// document. NOT captured from a real shop: every record here is sample data
// made up for the tests.
//
// A shop installed in a folder, https://shop.example.com/boutique, so the
// webservice is at /boutique/api/<resource>. The key is the Basic auth user
// name with an empty password, or the ws_key query parameter; no key answers
// 401 with WWW-Authenticate and the text "401 Unauthorized", an unknown key
// 401 { errors: [{ code, message }] }. output_format=JSON is needed (else XML,
// which this server refuses); display=full gives every field (else only ids);
// limit=<offset>,<count> (or <count>); sort=[field_ASC,...]; filter[field]=
// [from,to] (an interval, compared as text like MySQL's BETWEEN); date_add and
// date_upd may be filtered or sorted on only with date=1 (else 400, code 32
// or 38). language=<id> gives translated fields as plain text, else each is a
// list of { id, value }, one per language. A list answers { <resource>:
// [...] }; an empty one answers []. Values are text, as PrestaShop sends
// them, except each record's id; times are the shop's wall clock
// ("YYYY-MM-DD HH:MM:SS", here Europe/Paris) with no zone, an empty date is
// "0000-00-00 00:00:00", yes/no is "1"/"0". Answers carry PSWS-Version.
// PrestaShop has no rate limit of its own; one 429 (as a host's firewall or
// CDN might send) comes on the way.

const ORIGIN = 'https://shop.example.com';
const ROOT = '/boutique/api';
const KEY = 'RECORDEDPRESTASHOPWEBSERVICEKEY1';
const VERSION = '8.2.1';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

// A wall clock time, kept as milliseconds of a naive (zone-less) clock.
const wall = (text) => Date.parse(`${text.replace(' ', 'T')}Z`);
const fmt = (t) => new Date(t).toISOString().slice(0, 19).replace('T', ' ');
const money = (n) => n.toFixed(6);
const ZERO = '0000-00-00 00:00:00';
const LANGS = [{ id: '1', iso: 'en' }, { id: '2', iso: 'fr' }];
const tr = (en, fr) => LANGS.map((l) => ({ id: l.id, value: l.iso === 'en' ? en : fr }));

const STATES = [
  [1, 'Awaiting check payment', 'En attente du paiement par chèque', '#34209E', 'cheque'],
  [2, 'Payment accepted', 'Paiement accepté', '#3498D8', 'payment'],
  [3, 'Processing in progress', 'En cours de préparation', '#3498D8', 'preparation'],
  [4, 'Shipped', 'Expédié', '#01b887', 'shipped'],
  [5, 'Delivered', 'Livré', '#01b887', ''],
  [6, 'Canceled', 'Annulé', '#2C3E50', 'order_canceled'],
  [7, 'Refunded', 'Remboursé', '#ec2e15', 'refund'],
  [8, 'Payment error', 'Erreur de paiement', '#ec2e15', 'payment_error'],
  [9, 'On backorder (paid)', 'En attente de réapprovisionnement (payé)', '#3498D8', 'outofstock'],
  [10, 'Awaiting bank wire payment', 'En attente du paiement par virement bancaire', '#34209E', 'bankwire'],
  [11, 'Remote payment accepted', 'Paiement à distance accepté', '#3498D8', 'payment'],
  [12, 'On backorder (not paid)', 'En attente de réapprovisionnement (non payé)', '#34209E', 'outofstock'],
  [13, 'Awaiting Cash On Delivery validation', 'En attente de validation du paiement à la livraison', '#34209E', 'cashondelivery'],
  [14, 'Awaiting payment', 'En attente de paiement', '#34209E', ''],
];
const PAID = new Set([2, 3, 4, 5, 9, 11]);

const createPrestashopApi = () => {
  let data;
  let calls = 0;
  let nextOrder;

  const orderState = (k, at) => ({
    id: k,
    unremovable: '1',
    delivery: [4, 5].includes(k) ? '1' : '0',
    hidden: '0',
    send_email: [2, 4, 6, 7, 8].includes(k) ? '1' : '0',
    module_name: [1, 10, 13].includes(k) ? ['ps_checkpayment', 'ps_wirepayment', 'ps_cashondelivery'][[1, 10, 13].indexOf(k)] : '',
    invoice: PAID.has(k) ? '1' : '0',
    color: at[3],
    logable: PAID.has(k) ? '1' : '0',
    shipped: [4, 5].includes(k) ? '1' : '0',
    paid: PAID.has(k) ? '1' : '0',
    pdf_delivery: [4, 5].includes(k) ? '1' : '0',
    pdf_invoice: PAID.has(k) ? '1' : '0',
    deleted: '0',
    name: tr(at[1], at[2]),
    template: tr(at[4], at[4]),
  });

  const customer = (k, add, upd) => ({
    id: 1 + k,
    id_default_group: k % 9 === 0 ? '2' : '3',
    id_lang: k % 4 === 0 ? '2' : '1',
    newsletter_date_add: k % 3 === 0 ? fmt(add) : ZERO,
    ip_registration_newsletter: '',
    last_passwd_gen: fmt(add),
    secure_key: `${String(k).padStart(4, '0')}a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5`.slice(0, 32),
    deleted: '0',
    passwd: '$2y$10$recordedrecordedrecordedrecordedrecordedrecordedrecor',
    lastname: ['Martin', 'Bernard', 'Dubois', 'Thomas', 'Robert'][k % 5],
    firstname: ['Camille', 'Louis', 'Emma', 'Hugo', 'Léa', 'Jules'][k % 6],
    email: `customer${1 + k}@example.com`,
    id_gender: String(1 + (k % 2)),
    birthday: k % 5 === 0 ? '0000-00-00' : `19${70 + (k % 30)}-0${1 + (k % 9)}-1${k % 10}`,
    newsletter: k % 3 === 0 ? '1' : '0',
    optin: k % 4 === 0 ? '1' : '0',
    website: '',
    company: k % 7 === 0 ? `Company ${k}` : '',
    siret: '',
    ape: '',
    outstanding_allow_amount: money(k % 7 === 0 ? 500 : 0),
    show_public_prices: '0',
    id_risk: '0',
    max_payment_days: '0',
    active: k % 30 === 29 ? '0' : '1',
    note: '',
    is_guest: k % 11 === 0 ? '1' : '0',
    id_shop: '1',
    id_shop_group: '1',
    date_add: fmt(add),
    date_upd: fmt(upd),
    reset_password_token: '',
    reset_password_validity: ZERO,
    associations: { groups: [{ id: k % 9 === 0 ? '2' : '3' }, ...(k % 13 === 0 ? [{ id: '4' }] : [])] },
  });

  const address = (k, c, add, upd) => ({
    id: 1 + k,
    id_customer: String(c),
    id_manufacturer: '0',
    id_supplier: '0',
    id_warehouse: '0',
    id_country: k % 6 === 0 ? '3' : '8',
    id_state: '0',
    alias: k >= 420 ? 'Work' : 'My address',
    company: '',
    lastname: ['Martin', 'Bernard', 'Dubois', 'Thomas', 'Robert'][(c - 1) % 5],
    firstname: ['Camille', 'Louis', 'Emma', 'Hugo', 'Léa', 'Jules'][(c - 1) % 6],
    vat_number: k % 15 === 0 ? `FR${String(10000000000 + k)}` : '',
    address1: `${1 + (k % 120)} rue de la Paix`,
    address2: '',
    postcode: String(75001 + (k % 20)),
    city: k % 6 === 0 ? 'Bruxelles' : 'Paris',
    other: '',
    phone: `01 23 45 ${String(10 + (k % 90))} ${String(10 + (k % 89))}`,
    phone_mobile: '',
    dni: '',
    deleted: k % 50 === 49 ? '1' : '0',
    date_add: fmt(add),
    date_upd: fmt(upd),
  });

  const product = (k, add, upd) => ({
    id: 1 + k,
    id_manufacturer: String(1 + (k % 12)),
    id_supplier: '0',
    id_category_default: String(3 + (k % 30)),
    new: null,
    cache_default_attribute: '0',
    id_default_image: String(1 + k),
    id_default_combination: '0',
    id_tax_rules_group: '1',
    position_in_category: String(k % 20),
    manufacturer_name: `Brand ${1 + (k % 12)}`,
    quantity: String(10 + (k % 50)),
    type: k % 25 === 24 ? 'virtual' : k % 2 === 0 ? 'combinations' : 'standard',
    id_shop_default: '1',
    reference: `REF-${String(1 + k).padStart(5, '0')}`,
    supplier_reference: '',
    location: '',
    width: '0.000000',
    height: '0.000000',
    depth: '0.000000',
    weight: (0.2 + (k % 10) / 10).toFixed(6),
    quantity_discount: '0',
    ean13: k % 4 === 0 ? String(3760000000000 + k) : '',
    isbn: '',
    upc: '',
    mpn: '',
    cache_is_pack: '0',
    cache_has_attachments: '0',
    is_virtual: k % 25 === 24 ? '1' : '0',
    state: '1',
    additional_delivery_times: '1',
    on_sale: k % 17 === 0 ? '1' : '0',
    online_only: '0',
    ecotax: '0.000000',
    minimal_quantity: '1',
    low_stock_threshold: k % 3 === 0 ? '5' : null,
    low_stock_alert: k % 3 === 0 ? '1' : '0',
    price: money(9.9 + k),
    wholesale_price: money(4 + k / 2),
    unity: '',
    unit_price_ratio: '0.000000',
    additional_shipping_cost: '0.000000',
    customizable: '0',
    text_fields: '0',
    uploadable_files: '0',
    active: k % 20 === 19 ? '0' : '1',
    redirect_type: '404',
    id_type_redirected: '0',
    available_for_order: '1',
    available_date: '0000-00-00',
    show_condition: '0',
    condition: k % 40 === 39 ? 'refurbished' : 'new',
    show_price: '1',
    indexed: '1',
    visibility: 'both',
    advanced_stock_management: '0',
    date_add: fmt(add),
    date_upd: fmt(upd),
    pack_stock_type: '3',
    meta_description: tr('', ''),
    meta_keywords: tr('', ''),
    meta_title: tr(`Shirt ${1 + k}`, `Chemise ${1 + k}`),
    link_rewrite: tr(`shirt-${1 + k}`, `chemise-${1 + k}`),
    name: tr(`Printed shirt ${1 + k}`, `Chemise imprimée ${1 + k}`),
    description: tr(`<p>A soft cotton shirt, model ${1 + k}.</p>`, `<p>Une chemise en coton, modèle ${1 + k}.</p>`),
    description_short: tr(`<p>Cotton shirt ${1 + k}</p>`, `<p>Chemise en coton ${1 + k}</p>`),
    available_now: tr('In stock', 'En stock'),
    available_later: tr('', ''),
    delivery_in_stock: tr('', ''),
    delivery_out_stock: tr('', ''),
    associations: {
      categories: [{ id: '2' }, { id: String(3 + (k % 30)) }],
      images: [{ id: String(1 + k) }],
      combinations: [],
      stock_availables: [],
    },
  });

  const combination = (j, productId, first) => ({
    id: 1 + j,
    id_product: String(productId),
    location: '',
    ean13: '',
    isbn: '',
    upc: '',
    mpn: '',
    quantity: String(j % 15),
    reference: `REF-${String(productId).padStart(5, '0')}-${['S', 'M', 'L', 'XL', 'XXL'][j % 5]}`,
    supplier_reference: '',
    wholesale_price: '0.000000',
    price: money(j % 5 === 4 ? 2 : 0),
    ecotax: '0.000000',
    weight: '0.000000',
    unit_price_impact: '0.000000',
    minimal_quantity: '1',
    low_stock_threshold: null,
    low_stock_alert: '0',
    default_on: first ? '1' : null,
    available_date: '0000-00-00',
    associations: { product_option_values: [{ id: String(1 + (j % 5)) }, { id: String(8 + (j % 3)) }], images: j % 4 === 0 ? [{ id: String(productId) }] : [] },
  });

  const category = (k, add, upd) => ({
    id: 3 + k,
    id_parent: k < 5 ? '2' : String(3 + (k % 5)),
    level_depth: k < 5 ? '2' : '3',
    nb_products_recursive: String(5 + k),
    active: k === 34 ? '0' : '1',
    id_shop_default: '1',
    is_root_category: '0',
    position: String(k % 5),
    date_add: fmt(add),
    date_upd: fmt(upd),
    name: tr(`Category ${3 + k}`, `Catégorie ${3 + k}`),
    link_rewrite: tr(`category-${3 + k}`, `categorie-${3 + k}`),
    description: tr(`<p>All of category ${3 + k}.</p>`, `<p>Toute la catégorie ${3 + k}.</p>`),
    meta_title: tr('', ''),
    meta_description: tr('', ''),
    meta_keywords: tr('', ''),
    associations: { categories: [], products: [{ id: String(1 + k) }] },
  });

  const cart = (k, add, upd) => ({
    id: 1 + k,
    id_address_delivery: k % 4 === 0 ? '0' : String(1 + (k % 420)),
    id_address_invoice: k % 4 === 0 ? '0' : String(1 + (k % 420)),
    id_currency: '1',
    id_customer: k % 4 === 0 ? '0' : String(1 + (k % 420)),
    id_guest: String(1000 + k),
    id_lang: '1',
    id_shop_group: '1',
    id_shop: '1',
    id_carrier: k % 4 === 0 ? '0' : String(1 + (k % 3)),
    recyclable: '0',
    gift: '0',
    gift_message: '',
    mobile_theme: '0',
    delivery_option: '',
    secure_key: '',
    allow_seperated_package: '0',
    date_add: fmt(add),
    date_upd: fmt(upd),
    associations: { cart_rows: Array.from({ length: 1 + (k % 3) }, (_, i) => ({ id_product: String(1 + ((k + i) % 260)), id_product_attribute: '0', id_address_delivery: '0', id_customization: '0', quantity: String(1 + i) })) },
  });

  const manufacturer = (k, add, upd) => ({
    id: 1 + k,
    active: k === 11 ? '0' : '1',
    link_rewrite: `brand-${1 + k}`,
    name: `Brand ${1 + k}`,
    date_add: fmt(add),
    date_upd: fmt(upd),
    description: tr(`<p>Brand ${1 + k} makes shirts.</p>`, `<p>La marque ${1 + k} fait des chemises.</p>`),
    short_description: tr(`Brand ${1 + k}`, `Marque ${1 + k}`),
    meta_title: tr('', ''),
    meta_description: tr('', ''),
    meta_keywords: tr('', ''),
    associations: { addresses: [] },
  });

  const carrier = (k) => ({
    id: [1, 2, 3, 4, 5, 7][k],
    deleted: k === 3 ? '1' : '0',
    is_module: k === 5 ? '1' : '0',
    id_tax_rules_group: '1',
    id_reference: String([1, 2, 3, 3, 5, 3][k]),
    name: ['Click and collect', 'My carrier', 'Colissimo', 'Colissimo', 'Chronopost', 'Colissimo'][k],
    active: k === 3 ? '0' : '1',
    is_free: k === 0 ? '1' : '0',
    url: k === 2 || k === 5 ? 'https://www.laposte.fr/outils/suivre-vos-envois?code=@' : '',
    shipping_handling: k === 0 ? '0' : '1',
    shipping_external: k === 5 ? '1' : '0',
    range_behavior: '0',
    shipping_method: k === 0 ? '0' : '2',
    max_width: '0',
    max_height: '0',
    max_depth: '0',
    max_weight: k === 2 ? '30.000000' : '0.000000',
    grade: String(k),
    external_module_name: k === 5 ? 'colissimo' : '',
    need_range: k === 5 ? '1' : '0',
    position: String(k),
    delay: tr(['Pick up in-store', 'Delivery next day!', '2 to 3 days', '2 to 3 days', 'Tomorrow before 1 pm', '2 to 3 days'][k], ['Retrait en magasin', 'Livraison le lendemain !', '2 à 3 jours', '2 à 3 jours', 'Demain avant 13 h', '2 à 3 jours'][k]),
  });

  const currency = (k) => ({
    id: 1 + k,
    names: tr(['Euro', 'US Dollar', 'British Pound'][k], ['Euro', 'Dollar des États-Unis', 'Livre sterling'][k]),
    name: ['Euro', 'US Dollar', 'British Pound'][k],
    symbol: tr(['€', '$', '£'][k], ['€', '$US', '£GB'][k]),
    iso_code: ['EUR', 'USD', 'GBP'][k],
    numeric_iso_code: ['978', '840', '826'][k],
    precision: '2',
    conversion_rate: ['1.000000', '1.082000', '0.846000'][k],
    deleted: '0',
    active: k === 2 ? '0' : '1',
    unofficial: '0',
    modified: '0',
    pattern: tr('', ''),
  });

  // An order and its lines and status history: placed at `add`, paid 2
  // hours later (but every fifth), shipped a day after that (every third).
  const placeOrder = (k, add) => {
    const id = 1 + k;
    const states = [k % 2 ? 10 : 1];
    const times = [add];
    if (k % 5 !== 4) { states.push(2); times.push(add + 2 * HOUR); }
    if (k % 3 === 0 && k % 5 !== 4) { states.push(4); times.push(add + 26 * HOUR); }
    const lines = Array.from({ length: 1 + (k % 3) }, (_, i) => {
      const productId = 1 + ((k * 7 + i) % 260);
      const qty = 1 + ((k + i) % 2);
      const unit = 9.9 + productId - 1;
      return { productId, qty, unit, attr: productId % 2 === 1 ? 1 + ((k + i) % 600) : 0 };
    });
    const products = lines.reduce((s, l) => s + l.qty * l.unit, 0);
    const shipping = k % 4 === 0 ? 0 : 7;
    const paid = PAID.has(states[states.length - 1]);
    const order = {
      id,
      id_address_delivery: String(1 + (k % 420)),
      id_address_invoice: String(1 + (k % 420)),
      id_cart: String(1 + k),
      id_currency: k % 10 === 9 ? '2' : '1',
      id_lang: '1',
      id_customer: String(1 + (k % 420)),
      id_carrier: String(1 + (k % 3)),
      current_state: String(states[states.length - 1]),
      module: k % 2 ? 'ps_wirepayment' : 'ps_checkpayment',
      invoice_number: paid ? String(1 + k) : '0',
      invoice_date: paid ? fmt(times[1]) : ZERO,
      delivery_number: states.includes(4) ? String(1 + k) : '0',
      delivery_date: states.includes(4) ? fmt(times[2]) : ZERO,
      valid: paid ? '1' : '0',
      date_add: fmt(add),
      date_upd: fmt(times[times.length - 1]),
      shipping_number: states.includes(4) ? `6A${String(10000000000 + k)}` : '',
      note: '',
      id_shop_group: '1',
      id_shop: '1',
      secure_key: 'b44a6d9efd7a0076a0fbce6b15eaf3b1',
      payment: k % 2 ? 'Bank transfer' : 'Payments by check',
      recyclable: '0',
      gift: k % 25 === 0 ? '1' : '0',
      gift_message: k % 25 === 0 ? 'Happy birthday!' : '',
      mobile_theme: '0',
      total_discounts: '0.000000',
      total_discounts_tax_incl: '0.000000',
      total_discounts_tax_excl: '0.000000',
      total_paid: money(products * 1.2 + shipping),
      total_paid_tax_incl: money(products * 1.2 + shipping),
      total_paid_tax_excl: money(products + shipping / 1.2),
      total_paid_real: money(paid ? products * 1.2 + shipping : 0),
      total_products: money(products),
      total_products_wt: money(products * 1.2),
      total_shipping: money(shipping),
      total_shipping_tax_incl: money(shipping),
      total_shipping_tax_excl: money(shipping / 1.2),
      carrier_tax_rate: '20.000',
      total_wrapping: '0.000000',
      total_wrapping_tax_incl: '0.000000',
      total_wrapping_tax_excl: '0.000000',
      round_mode: '2',
      round_type: '2',
      conversion_rate: k % 10 === 9 ? '1.082000' : '1.000000',
      reference: `ORD${String(id).padStart(6, '0')}`,
      associations: {
        order_rows: lines.map((l, i) => ({ id: String(data.details.length + 1 + i), product_id: String(l.productId), product_attribute_id: String(l.attr), product_quantity: String(l.qty), product_name: `Printed shirt ${l.productId}`, product_reference: `REF-${String(l.productId).padStart(5, '0')}`, product_ean13: '', product_isbn: '', product_upc: '', product_price: money(l.unit), id_customization: '0', unit_price_tax_incl: money(l.unit * 1.2), unit_price_tax_excl: money(l.unit) })),
      },
    };
    data.orders.push(order);
    for (const l of lines) {
      data.details.push({
        id: data.details.length + 1,
        id_order: String(id),
        product_id: String(l.productId),
        product_attribute_id: String(l.attr),
        product_quantity_reinjected: '0',
        group_reduction: '0.00',
        discount_quantity_applied: '0',
        download_hash: '',
        download_deadline: ZERO,
        id_order_invoice: paid ? String(1 + k) : '0',
        id_warehouse: '0',
        id_shop: '1',
        id_customization: '0',
        product_name: `Printed shirt ${l.productId}${l.attr ? ` - Size : ${['S', 'M', 'L', 'XL', 'XXL'][(l.attr - 1) % 5]}` : ''}`,
        product_quantity: String(l.qty),
        product_quantity_in_stock: String(l.qty),
        product_quantity_return: '0',
        product_quantity_refunded: '0',
        product_price: money(l.unit),
        reduction_percent: '0.00',
        reduction_amount: '0.000000',
        reduction_amount_tax_incl: '0.000000',
        reduction_amount_tax_excl: '0.000000',
        product_quantity_discount: '0.000000',
        product_ean13: '',
        product_isbn: '',
        product_upc: '',
        product_mpn: '',
        product_reference: `REF-${String(l.productId).padStart(5, '0')}`,
        product_supplier_reference: '',
        product_weight: '0.300000',
        tax_computation_method: '0',
        id_tax_rules_group: '1',
        ecotax: '0.000000',
        ecotax_tax_rate: '0.000',
        download_nb: '0',
        unit_price_tax_incl: money(l.unit * 1.2),
        unit_price_tax_excl: money(l.unit),
        total_price_tax_incl: money(l.unit * 1.2 * l.qty),
        total_price_tax_excl: money(l.unit * l.qty),
        total_shipping_price_tax_excl: '0.000000',
        total_shipping_price_tax_incl: '0.000000',
        purchase_supplier_price: '0.000000',
        original_product_price: money(l.unit),
        original_wholesale_price: '0.000000',
        total_refunded_tax_excl: '0.000000',
        total_refunded_tax_incl: '0.000000',
        associations: { taxes: [{ id: '1' }] },
      });
    }
    for (const [i, s] of states.entries()) data.histories.push({ id: data.histories.length + 1, id_employee: i === 0 ? '0' : '1', id_order_state: String(s), id_order: String(id), date_add: fmt(times[i]) });
    return order;
  };

  // A change to an order's status: a new history entry, and the order's
  // current state and date_upd.
  const moveOrder = (id, state, at) => {
    const order = data.orders.find((o) => o.id === id);
    order.current_state = String(state);
    order.date_upd = fmt(at);
    if (PAID.has(state) && order.valid === '0') {
      order.valid = '1';
      order.invoice_number = String(id);
      order.invoice_date = fmt(at);
      order.total_paid_real = order.total_paid;
    }
    data.histories.push({ id: data.histories.length + 1, id_employee: '1', id_order_state: String(state), id_order: String(id), date_add: fmt(at) });
  };

  const build = () => {
    data = { orders: [], details: [], histories: [] };
    data.order_states = STATES.map((s) => orderState(s[0], s));
    data.customers = Array.from({ length: 420 }, (_, k) => {
      const add = wall('2024-11-01 10:00:00') + k * 20 * HOUR;
      return customer(k, add, add + (k % 3) * HOUR);
    });
    data.addresses = Array.from({ length: 470 }, (_, k) => {
      const c = k < 420 ? 1 + k : 1 + (k - 420) * 8;
      const add = wall(data.customers[c - 1].date_add) + (k < 420 ? HOUR : 100 * DAY);
      return address(k, c, add, add + (k % 4 === 0 ? 30 * DAY : 0));
    });
    data.products = Array.from({ length: 260 }, (_, k) => {
      const add = wall('2024-10-01 08:00:00') + k * 36 * HOUR;
      return product(k, add, k % 2 === 0 ? wall('2025-03-01 09:00:00') + k * 30 * HOUR : add);
    });
    data.combinations = Array.from({ length: 600 }, (_, j) => combination(j, 1 + 2 * (j % 130), j < 130));
    for (const c of data.combinations) data.products[Number(c.id_product) - 1].associations.combinations.push({ id: String(c.id) });
    data.categories = Array.from({ length: 35 }, (_, k) => {
      const add = wall('2024-09-01 12:00:00') + k * DAY;
      return category(k, add, k < 20 ? add : wall('2025-02-01 12:00:00') + k * DAY);
    });
    data.carts = Array.from({ length: 900 }, (_, k) => {
      const add = wall('2024-12-15 08:00:00') + k * 9 * HOUR;
      return cart(k, add, add + (k % 2) * HOUR);
    });
    data.manufacturers = Array.from({ length: 12 }, (_, k) => {
      const add = wall('2024-08-01 09:00:00') + k * DAY;
      return manufacturer(k, add, k % 3 === 0 ? wall('2025-01-15 09:00:00') + k * DAY : add);
    });
    data.carriers = Array.from({ length: 6 }, (_, k) => carrier(k));
    data.currencies = Array.from({ length: 3 }, (_, k) => currency(k));
    for (let k = 0; k < 640; k += 1) placeOrder(k, wall('2024-12-01 09:00:00') + k * 14 * HOUR);
    nextOrder = 640;
    data.stock = [
      ...data.products.map((p) => ({ id_product: String(p.id), id_product_attribute: '0', quantity: String(10 + (p.id % 50)) })),
      ...data.combinations.map((c) => ({ id_product: c.id_product, id_product_attribute: String(c.id), quantity: c.quantity })),
    ].map((s, i) => ({ id: 1 + i, ...s, id_shop: '1', id_shop_group: '0', depends_on_stock: '0', out_of_stock: i % 9 === 0 ? '1' : '2', location: '' }));
    for (const s of data.stock) {
      if (s.id_product_attribute === '0') data.products[Number(s.id_product) - 1].associations.stock_availables.push({ id: String(s.id), id_product_attribute: '0' });
    }
  };
  build();

  // New and changed data between the syncs, after every time above.
  const advance = () => {
    const at = wall('2026-02-02 10:00:00');
    for (let i = 0; i < 3; i += 1) placeOrder(nextOrder++, at + i * HOUR); // 3 orders, 3 + 2 + 1 = 6 lines, 3 + 3 + 1 history entries (paid 2 hours later, the first shipped)
    moveOrder(5, 7, at + 8 * HOUR); // refunded
    moveOrder(10, 6, at + 9 * HOUR); // canceled
    data.customers.push(customer(420, at, at), customer(421, at + HOUR, at + HOUR));
    const changed = data.customers[100];
    changed.email = 'new-address@example.com';
    changed.date_upd = fmt(at + 2 * HOUR);
    data.addresses.push(address(470, 421, at, at), address(471, 422, at + HOUR, at + HOUR));
    for (const k of [7, 8]) {
      const p = data.products[k];
      p.price = money(Number(p.price) + 5);
      p.date_upd = fmt(at + (k - 4) * HOUR);
    }
    const added = product(260, at + 5 * HOUR, at + 5 * HOUR);
    data.products.push(added);
    data.stock.push({ id: data.stock.length + 1, id_product: String(added.id), id_product_attribute: '0', id_shop: '1', id_shop_group: '0', quantity: '25', depends_on_stock: '0', out_of_stock: '2', location: '' });
    data.stock[0].quantity = '3';
    data.categories[4].active = '0';
    data.categories[4].date_upd = fmt(at + 3 * HOUR);
    for (let i = 0; i < 4; i += 1) data.carts.push(cart(900 + i, at + i * HOUR, at + i * HOUR));
  };

  const RESOURCES = {
    orders: () => data.orders,
    order_details: () => data.details,
    order_histories: () => data.histories,
    order_states: () => data.order_states,
    customers: () => data.customers,
    addresses: () => data.addresses,
    products: () => data.products,
    combinations: () => data.combinations,
    categories: () => data.categories,
    carts: () => data.carts,
    stock_availables: () => data.stock,
    manufacturers: () => data.manufacturers,
    carriers: () => data.carriers,
    currencies: () => data.currencies,
  };

  const headers = { 'psws-version': VERSION, 'x-powered-by': 'PrestaShop Webservice' };
  const error = (status, code, message) => ({ status, headers, json: { errors: [{ code, message }] } });

  // The key from the Authorization header (Basic, the key as the user name)
  // or the ws_key query parameter, as the dispatcher reads it.
  const keyOf = (req) => {
    const auth = req.headers.authorization || '';
    const m = /^Basic\s+(.*)$/i.exec(auth);
    if (m) return Buffer.from(m[1], 'base64').toString().split(':')[0];
    if (req.query.has('ws_key')) return req.query.get('ws_key');
    return null;
  };

  // A translated field in the asked language (language=<id>), or the list.
  const translate = (record, language) => {
    if (!language) return record;
    const out = {};
    for (const [k, v] of Object.entries(record)) out[k] = Array.isArray(v) && v.length && v.every((x) => x && 'value' in x && Object.keys(x).length === 2) ? (v.find((x) => x.id === language) || { value: '' }).value : v;
    return out;
  };

  const handler = (req) => {
    const key = keyOf(req);
    if (key === null) return { status: 401, headers: { 'www-authenticate': 'Basic realm="Welcome to PrestaShop Webservice, please enter the authentication key as the login. No password required."' }, text: '401 Unauthorized' };
    if (!req.path.startsWith(`${ROOT}/`) && req.path !== ROOT) return { status: 404, text: '<html><body>Page not found</body></html>' };
    if (req.query.get('output_format') !== 'JSON') return { status: 406, text: 'This recorded server answers JSON only' };
    if (key === '') return error(401, 17, 'Authentication key is empty');
    if (key.length !== 32) return error(401, 18, 'Invalid authentication key format');
    if (key !== KEY) return error(401, 20, 'Authentification key is not active');
    calls += 1;
    if (calls === 11) return { status: 429, headers: { 'retry-after': '1' }, text: 'Too Many Requests' };
    if (req.method !== 'GET') return error(405, 6, 'Method Not Allowed');
    const segments = req.path.slice(ROOT.length).split('/').filter(Boolean);
    if (segments.length === 0) {
      const api = Object.fromEntries(Object.keys(RESOURCES).map((r) => [r, { description: `The ${r.replace('_', ' ')}`, get: 'true', put: 'false', post: 'false', patch: 'false', delete: 'false', head: 'true' }]));
      return { headers, json: { api } };
    }
    const resource = segments[0];
    if (resource === 'employees') return error(401, 26, 'Resource of type "employees" is not allowed with this authentication key');
    if (!RESOURCES[resource]) return error(400, 27, `Resource of type "${resource}" does not exists. Did you mean: "orders"?`);
    let rows = RESOURCES[resource]().slice();
    const dates = req.query.get('date') === '1';
    const language = req.query.get('language');
    if (language && !LANGS.some((l) => l.id === language)) return error(400, 81, 'Language is not available');
    if (req.query.has('id_shop') && req.query.get('id_shop') !== '1') return error(404, 999, 'This shop id does not exist');
    for (const [name, value] of req.query.entries()) {
      const m = /^filter\[(\w+)\]$/.exec(name);
      if (!m) continue; // eslint-disable-line no-continue
      const field = m[1];
      if (['date_add', 'date_upd'].includes(field) && !dates) return error(400, 32, `This filter does not exist. Did you mean: "${field === 'date_upd' ? 'date' : 'id'}"? The full list is: "id"`);
      const interval = /^\[([^,\]]*),([^,\]]*)\]$/.exec(value);
      if (!interval) return error(400, 33, `The filter "${field}" is malformed.`);
      const [, from, to] = interval;
      rows = rows.filter((r) => String(r[field]) >= from && String(r[field]) <= to);
    }
    if (req.query.has('sort')) {
      const m = /^\[([\w,]+)\]$/.exec(req.query.get('sort'));
      if (!m) return error(400, 37, 'The "sort" value has to be formed as this example: "field_ASC" or \'[field_1_DESC,field_2_ASC,field_3_ASC,...]\' ("field" has to be an available field)');
      const keys = m[1].split(',').map((s) => {
        const at = s.lastIndexOf('_');
        return { field: s.slice(0, at), dir: s.slice(at + 1) };
      });
      for (const k of keys) {
        if (!['ASC', 'DESC'].includes(k.dir)) return error(400, 37, 'The "sort" value has to be formed as this example: "field_ASC"');
        if (['date_add', 'date_upd'].includes(k.field) && !dates) return error(400, 38, `Unable to filter by this field. However, these are available: id`);
      }
      const cmp = (a, b) => (typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b)));
      rows.sort((a, b) => {
        for (const k of keys) {
          const c = cmp(a[k.field], b[k.field]) * (k.dir === 'DESC' ? -1 : 1);
          if (c) return c;
        }
        return 0;
      });
    }
    if (req.query.has('limit')) {
      const parts = req.query.get('limit').split(',');
      if (parts.length > 2) return error(400, 39, 'The "limit" value has to be formed as this example: "5,25" or "10"');
      const [offset, count] = parts.length === 2 ? parts.map(Number) : [0, Number(parts[0])];
      rows = rows.slice(offset, offset + count);
    }
    if (!rows.length) return { headers, json: [] };
    const full = req.query.get('display') === 'full';
    return { headers, json: { [resource]: rows.map((r) => (full ? translate(r, language) : { id: r.id })) } };
  };

  return { handler, advance, origin: ORIGIN, root: ROOT, key: KEY, version: VERSION, data: () => data };
};

module.exports = { createPrestashopApi, ORIGIN, ROOT, KEY };
