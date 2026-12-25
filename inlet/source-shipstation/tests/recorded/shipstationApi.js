'use strict';
// Recorded ShipStation API (v1) for the tests, written by hand in the shape of
// ShipStation's API documentation (shipstation.com/docs/api); NOT captured
// from a real account. Every name in it is made up.
//
// Basic auth with the API key and secret. Lists take page and pageSize (at
// most 500) and answer { orders | shipments, total, page, pages }; stores,
// carriers and warehouses answer a bare list. Times are US Pacific with no
// zone; orders take modifyDateStart and shipments createDateStart in the same
// form ("2026-12-01 08:15:00"). Errors are { Message, ExceptionMessage }; one
// 429 on the way.

const { toPacific } = require('../../hooks');

const ORIGIN = 'https://ssapi.shipstation.com';
const KEY = 'ss-recorded-key';
const SECRET = 'ss-recorded-secret';
const HOUR = 3600000;
const DAY = 24 * HOUR;
const BASIC = `Basic ${Buffer.from(`${KEY}:${SECRET}`).toString('base64')}`;

// Pacific text as ShipStation writes it, and back to a UTC time.
const pt = (t) => `${toPacific(t).replace(' ', 'T')}.0000000`;
const back = (text) => require('../../hooks').pacific(text);

const createShipStationApi = () => {
  let calls = 0;
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const order = (k, t) => ({ orderId: 9000 + k, orderNumber: `SO-${1000 + k}`, orderKey: `key-${k}`, orderDate: pt(t - DAY), createDate: pt(t - DAY), modifyDate: pt(t), paymentDate: pt(t - DAY), shipByDate: null, orderStatus: k % 5 ? 'shipped' : 'awaiting_shipment', customerId: 500 + (k % 30), customerUsername: `buyer${k % 30}`, customerEmail: `buyer${k % 30}@shop.example`, billTo: { name: `Buyer ${k % 30}` }, shipTo: { name: `Buyer ${k % 30}`, city: 'Portland', state: 'OR', country: 'US' }, items: [{ sku: `SKU-${k % 7}`, quantity: 1 + (k % 3), unitPrice: 12.5 }], orderTotal: 25 + k, amountPaid: 25 + k, taxAmount: 2, shippingAmount: 5, carrierCode: 'stamps_com', serviceCode: 'usps_priority_mail', advancedOptions: { storeId: 100 + (k % 3), warehouseId: 70 }, tagIds: k % 4 ? null : [3] });
  // 120 orders, one changed every 12 hours over the last 60 days (the newest today).
  const orders = Array.from({ length: 120 }, (_, k) => order(k, MIDNIGHT - (119 - k) * 12 * HOUR + HOUR));
  const shipment = (k, t) => ({ shipmentId: 3000 + k, orderId: 9000 + k, orderNumber: `SO-${1000 + k}`, createDate: pt(t), shipDate: new Date(t).toISOString().slice(0, 10), shipmentCost: 7.35, insuranceCost: 0, trackingNumber: `9400${k}`, carrierCode: 'stamps_com', serviceCode: 'usps_priority_mail', packageCode: 'package', voided: k === 7, voidDate: k === 7 ? pt(t + HOUR) : null, warehouseId: 70, shipTo: { name: 'Buyer', country: 'US' }, weight: { value: 16, units: 'ounces' }, shipmentItems: [{ sku: `SKU-${k % 7}`, quantity: 1 }] });
  // 60 shipments, one a day over the last 60 days.
  const shipments = Array.from({ length: 60 }, (_, k) => shipment(k, MIDNIGHT - (59 - k) * DAY + HOUR));
  const stores = [0, 1, 2].map((k) => ({ storeId: 100 + k, storeName: `Store ${k}`, marketplaceId: k, marketplaceName: ['Manual Orders', 'Shopify', 'Amazon'][k], accountName: null, email: `store${k}@shop.example`, active: k !== 2, createDate: pt(MIDNIGHT - 400 * DAY), modifyDate: pt(MIDNIGHT - 30 * DAY) }));
  const carriers = ['stamps_com', 'ups', 'fedex', 'dhl_express'].map((code, k) => ({ name: code.toUpperCase(), code, accountNumber: `A${k}`, requiresFundedAccount: k === 0, balance: k === 0 ? 120.5 : 0, nickname: null, shippingProviderId: 10 + k, primary: k === 0 }));
  const warehouses = [0, 1].map((k) => ({ warehouseId: 70 + k, warehouseName: `Warehouse ${k}`, originAddress: { city: 'Portland' }, returnAddress: { city: 'Portland' }, createDate: pt(MIDNIGHT - 500 * DAY), isDefault: k === 0 }));

  const paged = (req, key, rows, field) => {
    const size = Number(req.query.get('pageSize') || 100);
    if (size > 500) return { status: 400, json: { Message: 'The request is invalid.', ExceptionMessage: 'pageSize must be 500 or less' } };
    const from = req.query.get(field);
    if (from && !/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(from)) return { status: 400, json: { Message: 'The request is invalid.', ExceptionMessage: `${field} is not a date` } };
    const date = field === 'modifyDateStart' ? 'modifyDate' : 'createDate';
    const kept = from ? rows.filter((r) => Date.parse(back(r[date])) >= Date.parse(back(from))) : rows;
    const page = Number(req.query.get('page') || 1);
    return { json: { [key]: kept.slice((page - 1) * size, page * size), total: kept.length, page, pages: Math.max(1, Math.ceil(kept.length / size)) } };
  };

  const handler = (req) => {
    if (req.headers.authorization !== BASIC) return { status: 401, json: { Message: 'Unauthorized', ExceptionMessage: '401 Unauthorized: the API key or secret is wrong' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { Message: 'Too many requests' } };
    if (req.path === '/orders') return paged(req, 'orders', orders, 'modifyDateStart');
    if (req.path === '/shipments') return paged(req, 'shipments', shipments, 'createDateStart');
    if (req.path === '/stores') return { json: stores };
    if (req.path === '/carriers') return { json: carriers };
    if (req.path === '/warehouses') return { json: warehouses };
    return { status: 404, json: { Message: 'No HTTP resource was found that matches the request URI.' } };
  };

  return {
    key: KEY,
    secret: SECRET,
    handler,
    // An order changes today, a new order comes in and a new shipment is made.
    advance: () => {
      orders[5] = order(5, MIDNIGHT + 2 * HOUR);
      orders.push(order(120, MIDNIGHT + 3 * HOUR));
      shipments.push(shipment(60, MIDNIGHT + 2 * HOUR));
    },
  };
};

module.exports = { createShipStationApi, ORIGIN };
