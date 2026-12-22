'use strict';
// The small expression language of Inlet connector configs (see
// CONNECTORS.md). A config never runs JavaScript; the values it computes
// (a URL, a query parameter, a stop condition, a column) are templates:
//
//   "https://{{ vars.subdomain }}.zendesk.com"        text with expressions
//   "{{ start | unix }}"                              a whole value, typed
//   "{{ not response.has_more }}"                     a condition
//
// An expression has names (config, vars, response, record, ...), paths
// (a.b, a[0], a['x-y']), literals ('text', 12, true, null, [1, 2]),
// operators (+ - * / %, == != < <= > >= in, and or not, ?? for "or else
// when missing"), filters (value | unix, value | minus('3d')) and functions
// (min(a, b), if(c, a, b)). Filters bind tighter than operators:
// `now | unix - 61` is `(now | unix) - 61`. A missing value is null and goes
// through filters and arithmetic as null instead of failing.
//
// Written for Inlet from scratch.

class ExprError extends Error {
  constructor(text, source) {
    super(source ? `${text} in {{ ${source} }}` : text);
    this.name = 'ExprError';
  }
}

// ------------------------------------------------------------- tokenizer

const PUNCT = ['==', '!=', '<=', '>=', '??', '(', ')', '[', ']', '.', ',', '|', '+', '-', '*', '/', '%', '<', '>'];
const WORDS = new Set(['and', 'or', 'not', 'in', 'true', 'false', 'null']);

const tokenize = (source) => {
  const tokens = [];
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    if (/\s/.test(c)) {
      i += 1;
      continue; // eslint-disable-line no-continue
    }
    if (c === "'" || c === '"') {
      let j = i + 1;
      let text = '';
      while (j < source.length && source[j] !== c) {
        if (source[j] === '\\' && j + 1 < source.length) {
          // \\ \' \" \n \t are escapes; any other backslash stays, so a
          // pattern like '\.com' needs no doubling.
          const next = source[j + 1];
          text += next === 'n' ? '\n' : next === 't' ? '\t' : next === '\\' || next === "'" || next === '"' ? next : `\\${next}`;
          j += 2;
        } else {
          text += source[j];
          j += 1;
        }
      }
      if (j >= source.length) throw new ExprError('a text is not closed', source);
      tokens.push({ t: 'str', v: text });
      i = j + 1;
      continue; // eslint-disable-line no-continue
    }
    const num = /^\d+(\.\d+)?([eE][-+]?\d+)?/.exec(source.slice(i));
    if (num) {
      tokens.push({ t: 'num', v: Number(num[0]) });
      i += num[0].length;
      continue; // eslint-disable-line no-continue
    }
    const word = /^[A-Za-z_][A-Za-z0-9_]*/.exec(source.slice(i));
    if (word) {
      tokens.push(WORDS.has(word[0]) ? { t: word[0] } : { t: 'name', v: word[0] });
      i += word[0].length;
      continue; // eslint-disable-line no-continue
    }
    const punct = PUNCT.find((p) => source.startsWith(p, i));
    if (!punct) throw new ExprError(`unexpected "${c}"`, source);
    tokens.push({ t: punct });
    i += punct.length;
  }
  tokens.push({ t: 'end' });
  return tokens;
};

// ---------------------------------------------------------------- parser
// Nodes: lit, name, get (obj, key), call (fn name, args), filter (value,
// name, args), unary, binary, list.

const parse = (source) => {
  const tokens = tokenize(source);
  let pos = 0;
  const peek = () => tokens[pos];
  const take = (t) => {
    if (tokens[pos].t !== t) throw new ExprError(`expected "${t}" but found "${tokens[pos].t === 'end' ? 'the end' : tokens[pos].v !== undefined ? tokens[pos].v : tokens[pos].t}"`, source);
    pos += 1;
    return tokens[pos - 1];
  };
  const accept = (t) => (tokens[pos].t === t ? tokens[pos++] : null); // eslint-disable-line no-plusplus

  const args = () => {
    const out = [];
    if (accept(')')) return out;
    for (;;) {
      out.push(orExpr());
      if (accept(')')) return out;
      take(',');
    }
  };

  const primary = () => {
    const tok = peek();
    if (accept('num') || accept('str')) return { k: 'lit', v: tok.v };
    if (accept('true')) return { k: 'lit', v: true };
    if (accept('false')) return { k: 'lit', v: false };
    if (accept('null')) return { k: 'lit', v: null };
    if (accept('(')) {
      const inner = orExpr();
      take(')');
      return inner;
    }
    if (accept('[')) {
      const items = [];
      if (!accept(']')) {
        for (;;) {
          items.push(orExpr());
          if (accept(']')) break;
          take(',');
        }
      }
      return { k: 'list', items };
    }
    if (accept('name')) {
      if (accept('(')) return { k: 'call', fn: tok.v, args: args() };
      return { k: 'name', v: tok.v };
    }
    throw new ExprError(`unexpected "${tok.t === 'end' ? 'end' : tok.v !== undefined ? tok.v : tok.t}"`, source);
  };

  const postfix = () => {
    let node = primary();
    for (;;) {
      if (accept('.')) {
        const key = take('name');
        node = { k: 'get', obj: node, key: { k: 'lit', v: key.v } };
      } else if (accept('[')) {
        const key = orExpr();
        take(']');
        node = { k: 'get', obj: node, key };
      } else return node;
    }
  };

  const filtered = () => {
    let node = postfix();
    while (accept('|')) {
      const name = take('name').v;
      node = { k: 'filter', value: node, name, args: accept('(') ? args() : [] };
    }
    return node;
  };

  const unary = () => {
    if (accept('-')) return { k: 'unary', op: '-', arg: unary() };
    return filtered();
  };

  const binaryLevel = (next, ops) => () => {
    let node = next();
    for (;;) {
      const op = ops.find((o) => peek().t === o);
      if (!op) return node;
      pos += 1;
      node = { k: 'binary', op, left: node, right: next() };
    }
  };
  const mul = binaryLevel(unary, ['*', '/', '%']);
  const add = binaryLevel(mul, ['+', '-']);
  const coalesce = binaryLevel(add, ['??']);
  const compare = () => {
    const left = coalesce();
    const op = ['==', '!=', '<=', '>=', '<', '>', 'in'].find((o) => peek().t === o);
    if (!op) return left;
    pos += 1;
    return { k: 'binary', op, left, right: coalesce() };
  };
  const notExpr = () => (accept('not') ? { k: 'unary', op: 'not', arg: notExpr() } : compare());
  const andExpr = binaryLevel(notExpr, ['and']);
  const orExpr = binaryLevel(andExpr, ['or']);

  const tree = orExpr();
  if (peek().t !== 'end') throw new ExprError(`unexpected "${peek().v !== undefined ? peek().v : peek().t}"`, source);
  return tree;
};

// ----------------------------------------------------------------- values

const missing = (v) => v === null || v === undefined;
const BLOCKED = new Set(['__proto__', 'prototype', 'constructor']);

// Only a value's own data: no prototype, no methods.
const getKey = (obj, key) => {
  if (missing(obj)) return null;
  if (Array.isArray(obj)) {
    if (typeof key === 'number') return obj[key < 0 ? obj.length + key : key] ?? null;
    return null;
  }
  if (typeof obj !== 'object') return null;
  const k = String(key);
  if (BLOCKED.has(k) || !Object.prototype.hasOwnProperty.call(obj, k)) return null;
  return obj[k] ?? null;
};

// A time as milliseconds since 1970: a Date, an ISO text or date, or a
// number (seconds when it is below 10^11, else milliseconds). null when the
// value is not a time.
const toTime = (v) => {
  if (missing(v) || v === '') return null;
  if (v instanceof Date) return Number.isFinite(v.getTime()) ? v.getTime() : null;
  if (typeof v === 'number' || (typeof v === 'string' && /^\d+(\.\d+)?$/.test(v.trim()))) {
    const n = Number(v);
    return Math.abs(n) < 1e11 ? n * 1000 : n;
  }
  if (typeof v === 'string') {
    const t = Date.parse(v);
    return Number.isFinite(t) ? t : null;
  }
  return null;
};
const toIso = (v) => {
  const t = toTime(v);
  return t === null ? null : new Date(t).toISOString();
};

// A duration as seconds: a number of seconds, or text like 30d, 12h, 15m,
// 45s, 2w ("3d12h" works too).
const UNIT = { w: 604800, d: 86400, h: 3600, m: 60, s: 1 };
const toSeconds = (v) => {
  if (missing(v) || v === '') return null;
  if (typeof v === 'number') return v;
  const text = String(v).trim();
  if (/^-?\d+(\.\d+)?$/.test(text)) return Number(text);
  const parts = [...text.matchAll(/(\d+(?:\.\d+)?)\s*([wdhms])/g)];
  if (!parts.length || parts.map((p) => p[0]).join('').replace(/\s/g, '') !== text.replace(/\s/g, '')) return null;
  return parts.reduce((sum, [, n, u]) => sum + Number(n) * UNIT[u], 0);
};

const typeName = (v) => (missing(v) ? 'null' : Array.isArray(v) ? 'array' : typeof v === 'string' ? 'text' : typeof v);

const textOf = (v) => (missing(v) ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

const shiftTime = (v, seconds) => {
  const t = toTime(v);
  if (t === null || seconds === null) return null;
  return new Date(t + seconds * 1000).toISOString();
};

const regex = (pattern) => {
  if (typeof pattern !== 'string' || pattern.length > 500) throw new ExprError('a pattern must be text');
  return new RegExp(pattern);
};

// Filters: value | name(args). A null value stays null unless the filter
// says otherwise (default, string, json, length, type).
const FILTERS = {
  default: { nullable: true, fn: (v, d) => (missing(v) || v === '' ? d : v) },
  string: { nullable: true, fn: (v) => textOf(v) },
  json: { nullable: true, fn: (v) => JSON.stringify(v === undefined ? null : v) },
  length: { nullable: true, fn: (v) => (missing(v) ? 0 : typeof v === 'string' || Array.isArray(v) ? v.length : typeof v === 'object' ? Object.keys(v).length : 0) },
  type: { nullable: true, fn: typeName },
  number: { fn: (v) => (Number.isFinite(Number(v)) && v !== '' ? Number(v) : null) },
  int: { fn: (v) => (Number.isFinite(Number(v)) && v !== '' ? Math.trunc(Number(v)) : null) },
  round: { fn: (v, places = 0) => (Number.isFinite(Number(v)) ? Number(Number(v).toFixed(places)) : null) },
  unix: { fn: (v) => { const t = toTime(v); return t === null ? null : Math.floor(t / 1000); } },
  unix_ms: { fn: (v) => toTime(v) },
  iso: { fn: toIso },
  date: { fn: (v) => { const t = toIso(v); return t && t.slice(0, 10); } },
  plus: { fn: (v, d) => shiftTime(v, toSeconds(d)) },
  minus: { fn: (v, d) => shiftTime(v, toSeconds(d) === null ? null : -toSeconds(d)) },
  plus_days: { fn: (v, n) => shiftTime(v, Number(n) * 86400) },
  minus_days: { fn: (v, n) => shiftTime(v, -Number(n) * 86400) },
  seconds: { fn: toSeconds },
  lower: { fn: (v) => textOf(v).toLowerCase() },
  upper: { fn: (v) => textOf(v).toUpperCase() },
  trim: { fn: (v) => textOf(v).trim() },
  base64: { fn: (v) => Buffer.from(textOf(v)).toString('base64') },
  urlencode: { fn: (v) => encodeURIComponent(textOf(v)) },
  // The host of a link, or the text itself: 'https://a.b.com/x' -> 'a.b.com'.
  host: { fn: (v) => textOf(v).trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/[/?#].*$/, '') },
  before: { fn: (v, sep) => { const s = textOf(v); const i = s.indexOf(sep); return i < 0 ? s : s.slice(0, i); } },
  after: { fn: (v, sep) => { const s = textOf(v); const i = s.indexOf(sep); return i < 0 ? '' : s.slice(i + String(sep).length); } },
  replace: { fn: (v, a, b = '') => textOf(v).split(String(a)).join(String(b)) },
  // The match of a pattern (or one of its groups), or null.
  match: { fn: (v, pattern, group = 0) => { const m = regex(pattern).exec(textOf(v)); return m ? m[group] ?? null : null; } },
  matches: { nullable: true, fn: (v, pattern) => regex(pattern).test(textOf(v)) },
  split: { fn: (v, sep = ',') => textOf(v).split(String(sep)).map((s) => s.trim()).filter((s) => s !== '') },
  join: { fn: (v, sep = ',') => (Array.isArray(v) ? v.map(textOf).join(String(sep)) : textOf(v)) },
  first: { fn: (v) => (Array.isArray(v) ? v[0] ?? null : v) },
  last: { fn: (v) => (Array.isArray(v) ? v[v.length - 1] ?? null : v) },
  keys: { fn: (v) => (typeof v === 'object' && !Array.isArray(v) ? Object.keys(v) : []) },
  values: { fn: (v) => (typeof v === 'object' && !Array.isArray(v) ? Object.values(v) : Array.isArray(v) ? v : []) },
  // A list of objects -> the list of one field of each.
  map: { fn: (v, key) => (Array.isArray(v) ? v.map((item) => getKey(item, key)) : []) },
  compact: { fn: (v) => (Array.isArray(v) ? v.filter((item) => !missing(item) && item !== '') : v) },
};

const compareValues = (a, b) => {
  if (typeof a === 'number' && typeof b === 'number') return a < b ? -1 : a > b ? 1 : 0;
  const x = textOf(a);
  const y = textOf(b);
  return x < y ? -1 : x > y ? 1 : 0;
};

const equal = (a, b) => {
  if (missing(a) && missing(b)) return true;
  if (missing(a) || missing(b)) return false;
  if (typeof a === 'object' || typeof b === 'object') return JSON.stringify(a) === JSON.stringify(b);
  return a === b;
};

const truthy = (v) => !(missing(v) || v === false || v === 0 || v === '' || (Array.isArray(v) && v.length === 0));

const FUNCTIONS = {
  if: (c, a, b = null) => (truthy(c) ? a : b),
  min: (...xs) => { const ok = xs.filter((x) => !missing(x)); return ok.length ? ok.reduce((m, x) => (compareValues(x, m) < 0 ? x : m)) : null; },
  max: (...xs) => { const ok = xs.filter((x) => !missing(x)); return ok.length ? ok.reduce((m, x) => (compareValues(x, m) > 0 ? x : m)) : null; },
  coalesce: (...xs) => xs.find((x) => !missing(x) && x !== '') ?? null,
  concat: (...xs) => xs.map(textOf).join(''),
  // Seconds between two times (b - a), or null.
  seconds_between: (a, b) => { const x = toTime(a); const y = toTime(b); return x === null || y === null ? null : (y - x) / 1000; },
};

// ------------------------------------------------------------- evaluator

const evaluate = (node, scope, fns) => {
  switch (node.k) {
    case 'lit':
      return node.v;
    case 'list':
      return node.items.map((n) => evaluate(n, scope, fns));
    case 'name':
      return getKey(scope, node.v);
    case 'get':
      return getKey(evaluate(node.obj, scope, fns), evaluate(node.key, scope, fns));
    case 'call': {
      const fn = (fns && Object.prototype.hasOwnProperty.call(fns, node.fn) && fns[node.fn]) || (Object.prototype.hasOwnProperty.call(FUNCTIONS, node.fn) && FUNCTIONS[node.fn]);
      if (!fn) throw new ExprError(`there is no function ${node.fn}()`);
      return fn(...node.args.map((n) => evaluate(n, scope, fns)));
    }
    case 'filter': {
      const filter = Object.prototype.hasOwnProperty.call(FILTERS, node.name) && FILTERS[node.name];
      if (!filter) throw new ExprError(`there is no filter ${node.name}`);
      const value = evaluate(node.value, scope, fns);
      if (missing(value) && !filter.nullable) return null;
      const result = filter.fn(value, ...node.args.map((n) => evaluate(n, scope, fns)));
      return result === undefined ? null : result;
    }
    case 'unary': {
      const v = evaluate(node.arg, scope, fns);
      if (node.op === 'not') return !truthy(v);
      return missing(v) ? null : -Number(v);
    }
    case 'binary': {
      const { op } = node;
      if (op === 'and') {
        const l = evaluate(node.left, scope, fns);
        return truthy(l) ? evaluate(node.right, scope, fns) : l;
      }
      if (op === 'or') {
        const l = evaluate(node.left, scope, fns);
        return truthy(l) ? l : evaluate(node.right, scope, fns);
      }
      if (op === '??') {
        const l = evaluate(node.left, scope, fns);
        return missing(l) ? evaluate(node.right, scope, fns) : l;
      }
      const l = evaluate(node.left, scope, fns);
      const r = evaluate(node.right, scope, fns);
      switch (op) {
        case '==': return equal(l, r);
        case '!=': return !equal(l, r);
        case 'in': return Array.isArray(r) ? r.some((x) => equal(x, l)) : typeof r === 'string' ? r.includes(textOf(l)) : !missing(r) && typeof r === 'object' ? getKey(r, l) !== null : false;
        case '<': return !missing(l) && !missing(r) && compareValues(l, r) < 0;
        case '<=': return !missing(l) && !missing(r) && compareValues(l, r) <= 0;
        case '>': return !missing(l) && !missing(r) && compareValues(l, r) > 0;
        case '>=': return !missing(l) && !missing(r) && compareValues(l, r) >= 0;
        case '+':
          if (missing(l) || missing(r)) return null;
          if (typeof l === 'string' || typeof r === 'string') return textOf(l) + textOf(r);
          if (Array.isArray(l) && Array.isArray(r)) return l.concat(r);
          return Number(l) + Number(r);
        default: {
          if (missing(l) || missing(r)) return null;
          const x = Number(l);
          const y = Number(r);
          if (op === '-') return x - y;
          if (op === '*') return x * y;
          if (op === '/') return y === 0 ? null : x / y;
          return y === 0 ? null : x % y;
        }
      }
    }
    default:
      throw new ExprError(`unknown node ${node.k}`);
  }
};

// ------------------------------------------------------------- templates

const WHOLE = /^\s*\{\{([\s\S]*?)\}\}\s*$/;
const PART = /\{\{([\s\S]*?)\}\}/g;
const cache = new Map();

// A compiled template: a function of (scope, functions). Text without
// {{ }} is a constant; one {{ }} that is the whole text gives a typed value;
// anything else gives text.
const compile = (template) => {
  if (typeof template !== 'string') return () => template;
  if (cache.has(template)) return cache.get(template);
  let fn;
  const whole = WHOLE.exec(template);
  if (whole && !whole[1].includes('}}') && (template.match(/\{\{/g) || []).length === 1) {
    const source = whole[1].trim();
    const tree = parse(source);
    fn = (scope, fns) => {
      try {
        return evaluate(tree, scope, fns);
      } catch (error) {
        throw error instanceof ExprError ? new ExprError(error.message.replace(/ in \{\{.*$/, ''), source) : error;
      }
    };
  } else if (template.includes('{{')) {
    const pieces = [];
    let last = 0;
    for (const m of template.matchAll(PART)) {
      pieces.push(template.slice(last, m.index));
      const source = m[1].trim();
      const tree = parse(source);
      pieces.push({ source, tree });
      last = m.index + m[0].length;
    }
    pieces.push(template.slice(last));
    fn = (scope, fns) =>
      pieces
        .map((p) => {
          if (typeof p === 'string') return p;
          try {
            return textOf(evaluate(p.tree, scope, fns));
          } catch (error) {
            throw error instanceof ExprError ? new ExprError(error.message.replace(/ in \{\{.*$/, ''), p.source) : error;
          }
        })
        .join('');
  } else fn = () => template;
  if (cache.size > 5000) cache.clear();
  cache.set(template, fn);
  return fn;
};

const render = (template, scope, fns) => compile(template)(scope, fns);

// Renders every string inside an object or list. Keys whose value comes out
// null are left out when dropNull is set (query parameters, headers).
const renderDeep = (value, scope, fns, { dropNull = false } = {}) => {
  if (typeof value === 'string') return render(value, scope, fns);
  if (Array.isArray(value)) return value.map((v) => renderDeep(v, scope, fns, { dropNull }));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const r = renderDeep(v, scope, fns, { dropNull });
      if (dropNull && missing(r)) continue; // eslint-disable-line no-continue
      out[k] = r;
    }
    return out;
  }
  return value;
};

// Every template in a value can be parsed; returns the problems.
const checkTemplates = (value, where, problems = []) => {
  if (typeof value === 'string') {
    if (value.includes('{{')) {
      try {
        compile(value);
      } catch (error) {
        problems.push(`${where}: ${error.message}`);
      }
    }
  } else if (Array.isArray(value)) value.forEach((v, i) => checkTemplates(v, `${where}[${i}]`, problems));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) checkTemplates(v, where ? `${where}.${k}` : k, problems);
  return problems;
};

module.exports = {
  ExprError,
  parse,
  compile,
  render,
  renderDeep,
  checkTemplates,
  truthy,
  toTime,
  toIso,
  toSeconds,
  getKey,
  FILTERS,
  FUNCTIONS,
};
