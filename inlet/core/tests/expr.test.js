'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const expr = require('../lib/expr');

const scope = {
  config: { subdomain: ' https://Acme.example.com/x ', start_date: null, days: 7, tags: ['a', 'b'], empty: '' },
  now: '2026-12-22T08:00:00.000Z',
  response: { data: [{ id: 'x1', n: 2 }, { id: 'x2', n: 5 }], has_more: false, error: 'bad', 'odd-key': 1 },
};
const r = (t) => expr.render(t, scope);

test('expr: a whole template keeps its type, mixed text interpolates', () => {
  assert.equal(r('{{ config.days }}'), 7);
  assert.equal(r('{{ config.days }}d'), '7d');
  assert.equal(r('{{ response.data }}').length, 2);
  assert.equal(r('a {{ config.missing }} b'), 'a  b');
  assert.equal(r('no braces'), 'no braces');
  assert.equal(r('{{ response.data[1].id }} {{ response["odd-key"] }} {{ response.data[-1].n }}'), 'x2 1 5');
});

test('expr: operators, missing values and "or else"', () => {
  assert.equal(r('{{ 1 + 2 * 3 }}'), 7);
  assert.equal(r('{{ (1 + 2) * 3 }}'), 9);
  assert.equal(r("{{ 'a' + 1 }}"), 'a1');
  assert.equal(r('{{ config.start_date ?? 5 }}'), 5);
  assert.equal(r('{{ config.empty or "x" }}'), 'x');
  assert.equal(r('{{ config.empty ?? "x" }}'), '');
  assert.equal(r('{{ config.nope.deeper + 1 }}'), null);
  assert.equal(r('{{ not response.has_more and 2 > 1 }}'), true);
  assert.equal(r("{{ 'b' in config.tags }}"), true);
  assert.equal(r('{{ 4 / 0 }}'), null);
  assert.equal(r('{{ -config.days }}'), -7);
});

test('expr: filters and functions', () => {
  assert.equal(r('{{ config.subdomain | trim | lower | host | before(".") }}'), 'acme');
  assert.equal(r('{{ now | unix }}'), 1797926400);
  assert.equal(r('{{ now | unix - 61 }}'), 1797926339, 'filters bind tighter than arithmetic');
  assert.equal(r('{{ now | minus_days(1) }}'), '2026-12-21T08:00:00.000Z');
  assert.equal(r("{{ now | minus('1d12h') | date }}"), '2026-12-20');
  assert.equal(r("{{ '2025-01-01' | unix }}"), 1735689600);
  assert.equal(r('{{ 1735689600 | iso }}'), '2025-01-01T00:00:00.000Z');
  assert.equal(r('{{ 1735689600000 | iso }}'), '2025-01-01T00:00:00.000Z');
  assert.equal(r("{{ '30d' | seconds }}"), 2592000);
  assert.equal(r('{{ response.data | map("id") | join("|") }}'), 'x1|x2');
  assert.equal(r('{{ response.data | length }}'), 2);
  assert.equal(r('{{ config.nothing | length }}'), 0);
  assert.equal(r('{{ "a:b" | base64 }}'), 'YTpi');
  assert.equal(r("{{ 'abc-123' | match('-(\\d+)', 1) }}"), '123');
  assert.equal(r("{{ 'x_test_y' | matches('_test_') }}"), true);
  assert.equal(r('{{ response.error | type }}'), 'text');
  assert.equal(r('{{ if(response.has_more, "more", "done") }}'), 'done');
  assert.equal(r('{{ min(3, null, 1) }} {{ max("2025-01-02", "2025-01-01") }}'), '1 2025-01-02');
  assert.equal(r('{{ coalesce(null, "", "z") }}'), 'z');
  assert.equal(r('{{ config.nothing | unix }}'), null, 'a missing value stays missing through a filter');
  assert.equal(r('{{ config.nothing | default("d") }}'), 'd');
});

test('expr: no way out to JavaScript', () => {
  assert.equal(r('{{ response.__proto__ }}'), null);
  assert.equal(r('{{ response.constructor }}'), null);
  assert.equal(r('{{ config.tags.length }}'), null);
  assert.throws(() => r('{{ process.exit(1) }}'), /no function exit|unexpected/);
  assert.throws(() => r('{{ config | eval }}'), /there is no filter eval/);
});

test('expr: mistakes are reported with the template', () => {
  assert.throws(() => expr.compile('{{ a + }}'), /unexpected "end" in \{\{ a \+ \}\}/);
  assert.throws(() => expr.compile("{{ 'open }}"), /text is not closed/);
  assert.deepEqual(expr.checkTemplates({ a: { b: ['{{ ok }}', '{{ (bad }}'] } }, ''), ['a.b[1]: expected ")" but found "the end" in {{ (bad }}']);
});

test('expr: renderDeep leaves out null query values when asked', () => {
  const out = expr.renderDeep({ a: '{{ config.days }}', b: '{{ config.start_date }}', c: ['{{ 1 }}'] }, scope, null, { dropNull: true });
  assert.deepEqual(out, { a: 7, c: [1] });
});
