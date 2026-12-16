// Reads what is typed in Studio's SQL editor for a MongoDB connection:
// mongosh-style commands such as
//   db.orders.find({ status: 'paid', total: { $gt: 10 } }, { _id: 0 }).sort({ total: -1 }).limit(5)
//   db.orders.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }])
// or a plain JSON command document, { "listCollections": 1 }.
//
// The arguments are JavaScript-like literals: objects with quoted or bare
// keys, arrays, strings, numbers, true / false / null, regular expressions
// (/^a/i) and the shell's value helpers (ObjectId(), ISODate(), NumberLong()
// and so on). They are read by a small parser of its own, never with eval,
// new Function or vm: anything that is not a literal is refused with a
// message.

const { BSON, ObjectId, Long, Int32, Double, Decimal128, Timestamp, Binary, MinKey, MaxKey, BSONRegExp, UUID } = require('./vendor/mongodb.js');

const { EJSON } = BSON;

class ShellSyntaxError extends Error {}

// Extended JSON wrappers: an object with only one of these keys is the
// value it stands for ({ "$oid": "..." } is an ObjectId).
const EJSON_KEYS = new Set([
  '$oid',
  '$date',
  '$numberLong',
  '$numberInt',
  '$numberDouble',
  '$numberDecimal',
  '$binary',
  '$uuid',
  '$regularExpression',
  '$timestamp',
  '$minKey',
  '$maxKey',
  '$symbol',
]);

const isIdentStart = (c) => /[A-Za-z_$]/.test(c);
const isIdentPart = (c) => /[A-Za-z0-9_$]/.test(c);

// The value helpers of mongosh. Each takes the parsed arguments.
const toLong = (value) => {
  if (value instanceof Long) return value;
  if (typeof value === 'number') return Long.fromNumber(value);
  return Long.fromString(String(value));
};
const toDate = (args, helper) => {
  if (!args.length) return new Date();
  const [first] = args;
  const date = first instanceof Date ? new Date(first.getTime()) : new Date(first);
  if (Number.isNaN(date.getTime())) throw new ShellSyntaxError(`${helper}(): not a date: ${JSON.stringify(first)}`);
  return date;
};
const HELPERS = {
  ObjectId: (args) => (args.length && args[0] != null ? new ObjectId(String(args[0])) : new ObjectId()),
  ObjectID: (args) => HELPERS.ObjectId(args),
  ISODate: (args) => toDate(args, 'ISODate'),
  Date: (args) => toDate(args, 'Date'),
  NumberLong: (args) => toLong(args.length ? args[0] : 0),
  Long: (args) => toLong(args.length ? args[0] : 0),
  NumberInt: (args) => new Int32(Number(args.length ? args[0] : 0)),
  Int32: (args) => new Int32(Number(args.length ? args[0] : 0)),
  Double: (args) => new Double(Number(args.length ? args[0] : 0)),
  NumberDecimal: (args) => Decimal128.fromString(String(args.length ? args[0] : '0')),
  Decimal128: (args) => Decimal128.fromString(String(args.length ? args[0] : '0')),
  Timestamp: (args) => {
    if (args.length === 1 && args[0] && typeof args[0] === 'object') return new Timestamp({ t: Number(args[0].t), i: Number(args[0].i) });
    return new Timestamp({ t: Number(args[0] || 0), i: Number(args[1] || 0) });
  },
  UUID: (args) => (args.length ? new UUID(String(args[0])) : new UUID()).toBinary(),
  BinData: (args) => new Binary(Buffer.from(String(args[1] || ''), 'base64'), Number(args[0] || 0)),
  MinKey: () => new MinKey(),
  MaxKey: () => new MaxKey(),
  RegExp: (args) => new BSONRegExp(String(args[0] || ''), String(args[1] || '')),
};

class Parser {
  constructor(text) {
    this.text = String(text == null ? '' : text);
    this.pos = 0;
  }

  fail(message) {
    const before = this.text.slice(0, this.pos);
    const line = before.split('\n').length;
    const column = this.pos - before.lastIndexOf('\n');
    throw new ShellSyntaxError(`${message} (line ${line}, column ${column})`);
  }

  // Skips blanks and // or /* */ comments.
  skip() {
    const { text } = this;
    for (;;) {
      const c = text[this.pos];
      if (c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f' || c === '\v' || c === ' ' || c === '﻿') {
        this.pos += 1;
      } else if (c === '/' && text[this.pos + 1] === '/') {
        const end = text.indexOf('\n', this.pos);
        this.pos = end < 0 ? text.length : end;
      } else if (c === '/' && text[this.pos + 1] === '*') {
        const end = text.indexOf('*/', this.pos + 2);
        if (end < 0) this.fail('Unclosed /* comment');
        this.pos = end + 2;
      } else {
        return;
      }
    }
  }

  // Skips blanks and comments on the same line only.
  skipInline() {
    const { text } = this;
    for (;;) {
      const c = text[this.pos];
      if (c === ' ' || c === '\t' || c === '\r') this.pos += 1;
      else if (c === '/' && text[this.pos + 1] === '*') {
        const end = text.indexOf('*/', this.pos + 2);
        if (end < 0) this.fail('Unclosed /* comment');
        if (text.slice(this.pos, end).includes('\n')) return;
        this.pos = end + 2;
      } else return;
    }
  }

  peek() {
    this.skip();
    return this.text[this.pos];
  }

  atEnd() {
    return this.peek() === undefined;
  }

  expect(c) {
    if (this.peek() !== c) this.fail(`Expected "${c}"`);
    this.pos += 1;
  }

  identifier() {
    this.skip();
    const start = this.pos;
    if (!isIdentStart(this.text[this.pos] || '')) this.fail('Expected a name');
    while (this.pos < this.text.length && isIdentPart(this.text[this.pos])) this.pos += 1;
    return this.text.slice(start, this.pos);
  }

  string() {
    const quote = this.text[this.pos];
    this.pos += 1;
    let out = '';
    for (;;) {
      if (this.pos >= this.text.length) this.fail('Unclosed string');
      const c = this.text[this.pos];
      if (c === quote) {
        this.pos += 1;
        return out;
      }
      if (c === '\n' && quote !== '`') this.fail('Line break inside a string');
      if (c === '\\') {
        const next = this.text[this.pos + 1];
        this.pos += 2;
        if (next === 'n') out += '\n';
        else if (next === 't') out += '\t';
        else if (next === 'r') out += '\r';
        else if (next === 'b') out += '\b';
        else if (next === 'f') out += '\f';
        else if (next === 'v') out += '\v';
        else if (next === '0') out += '\0';
        else if (next === 'u') {
          if (this.text[this.pos] === '{') {
            const end = this.text.indexOf('}', this.pos);
            out += String.fromCodePoint(parseInt(this.text.slice(this.pos + 1, end), 16));
            this.pos = end + 1;
          } else {
            const hex = this.text.slice(this.pos, this.pos + 4);
            if (!/^[0-9a-fA-F]{4}$/.test(hex)) this.fail('Bad \\u escape');
            out += String.fromCharCode(parseInt(hex, 16));
            this.pos += 4;
          }
        } else if (next === 'x') {
          const hex = this.text.slice(this.pos, this.pos + 2);
          if (!/^[0-9a-fA-F]{2}$/.test(hex)) this.fail('Bad \\x escape');
          out += String.fromCharCode(parseInt(hex, 16));
          this.pos += 2;
        } else if (next === '\n') {
          // A line continuation.
        } else if (next === undefined) {
          this.fail('Unclosed string');
        } else out += next;
      } else if (quote === '`' && c === '$' && this.text[this.pos + 1] === '{') {
        this.fail('Template expressions (${...}) are not supported; write the value out');
      } else {
        out += c;
        this.pos += 1;
      }
    }
  }

  number() {
    const rest = this.text.slice(this.pos);
    const match = /^[+-]?(0[xX][0-9a-fA-F]+|0[bB][01]+|0[oO][0-7]+|(\d[\d_]*\.?[\d_]*|\.\d[\d_]*)([eE][+-]?\d+)?)/.exec(rest);
    if (!match) this.fail('Expected a number');
    this.pos += match[0].length;
    const raw = match[0].replace(/_/g, '');
    if (/^[+-]?0[xXbBoO]/.test(raw)) {
      const negative = raw.startsWith('-');
      const value = Number(raw.replace(/^[+-]/, ''));
      return negative ? -value : value;
    }
    const value = Number(raw);
    // Whole numbers too large for a JavaScript number stay exact.
    if (/^[+-]?\d+$/.test(raw) && !Number.isSafeInteger(value)) {
      try {
        return Long.fromString(raw);
      } catch {
        return value;
      }
    }
    return value;
  }

  regex() {
    // At "/": a regular expression literal.
    let i = this.pos + 1;
    let inClass = false;
    let source = '';
    for (;;) {
      const c = this.text[i];
      if (c === undefined || c === '\n') this.fail('Unclosed regular expression');
      if (c === '\\') {
        source += c + (this.text[i + 1] || '');
        i += 2;
        continue;
      }
      if (c === '[') inClass = true;
      else if (c === ']') inClass = false;
      else if (c === '/' && !inClass) break;
      source += c;
      i += 1;
    }
    i += 1;
    let flags = '';
    while (i < this.text.length && /[a-z]/i.test(this.text[i])) {
      flags += this.text[i];
      i += 1;
    }
    this.pos = i;
    // MongoDB's flags are i, m, s, x and u; g and y mean nothing to it.
    return new BSONRegExp(source, flags.replace(/[gy]/g, ''));
  }

  args() {
    this.expect('(');
    const items = [];
    if (this.peek() === ')') {
      this.pos += 1;
      return items;
    }
    for (;;) {
      items.push(this.value());
      const c = this.peek();
      if (c === ',') {
        this.pos += 1;
        if (this.peek() === ')') {
          this.pos += 1;
          return items;
        }
      } else if (c === ')') {
        this.pos += 1;
        return items;
      } else this.fail('Expected "," or ")"');
    }
  }

  object() {
    this.expect('{');
    const out = {};
    for (;;) {
      const c = this.peek();
      if (c === '}') {
        this.pos += 1;
        break;
      }
      let key;
      if (c === '"' || c === "'") key = this.string();
      else if (c !== undefined && /[0-9]/.test(c)) key = String(this.number());
      else if (c === '[') this.fail('Computed keys ([...]) are not supported');
      else {
        // A bare key: a name, and dotted paths such as address.city.
        this.skip();
        const start = this.pos;
        if (!isIdentStart(this.text[this.pos] || '')) this.fail('Expected a key');
        while (this.pos < this.text.length && (isIdentPart(this.text[this.pos]) || this.text[this.pos] === '.')) this.pos += 1;
        key = this.text.slice(start, this.pos);
      }
      this.expect(':');
      out[key] = this.value();
      const after = this.peek();
      if (after === ',') this.pos += 1;
      else if (after !== '}') this.fail('Expected "," or "}"');
    }
    const keys = Object.keys(out);
    if (keys.length && keys.every((key) => EJSON_KEYS.has(key)) && keys.length <= 2) {
      try {
        return EJSON.deserialize(out, { relaxed: false });
      } catch (error) {
        this.fail(`Bad extended JSON ${keys.join(', ')}: ${error.message}`);
      }
    }
    return out;
  }

  array() {
    this.expect('[');
    const out = [];
    for (;;) {
      const c = this.peek();
      if (c === ']') {
        this.pos += 1;
        return out;
      }
      out.push(this.value());
      const after = this.peek();
      if (after === ',') this.pos += 1;
      else if (after !== ']') this.fail('Expected "," or "]"');
    }
  }

  // One literal value.
  value() {
    const c = this.peek();
    if (c === undefined) this.fail('Expected a value');
    if (c === '{') return this.object();
    if (c === '[') return this.array();
    if (c === '"' || c === "'" || c === '`') return this.string();
    if (c === '/') return this.regex();
    if (/[0-9.]/.test(c) || ((c === '-' || c === '+') && /[0-9.]/.test(this.text[this.pos + 1] || ''))) return this.number();
    if (c === '-' && this.text.startsWith('-Infinity', this.pos)) {
      this.pos += '-Infinity'.length;
      return -Infinity;
    }
    if (isIdentStart(c)) {
      const start = this.pos;
      let name = this.identifier();
      if (name === 'true') return true;
      if (name === 'false') return false;
      if (name === 'null') return null;
      if (name === 'undefined') return null;
      if (name === 'NaN') return NaN;
      if (name === 'Infinity') return Infinity;
      if (name === 'new') name = this.identifier();
      // Date.now() is the one call that is not a constructor.
      if (name === 'Date' && this.peek() === '.') {
        this.pos += 1;
        const member = this.identifier();
        if (member !== 'now') this.fail(`Date.${member} is not supported`);
        this.args();
        return Date.now();
      }
      const helper = HELPERS[name];
      if (!helper) {
        this.pos = start;
        this.fail(`"${name}" is not a value this editor understands (only literals and helpers such as ObjectId(), ISODate(), NumberLong() are; nothing is evaluated)`);
      }
      if (this.peek() !== '(') this.fail(`Expected "(" after ${name}`);
      const args = this.args();
      try {
        return helper(args);
      } catch (error) {
        if (error instanceof ShellSyntaxError) throw error;
        this.fail(`${name}(): ${error.message}`);
      }
    }
    return this.fail(`Unexpected "${c}"`);
  }
}

// One literal, the whole text.
const parseValue = (text) => {
  const parser = new Parser(text);
  const value = parser.value();
  if (!parser.atEnd()) parser.fail('Unexpected text after the value');
  return value;
};

// A script as statements:
//   { kind: 'command', doc }                       a JSON command document
//   { kind: 'use', db }                            use <database>
//   { kind: 'show', what }                         show dbs / collections
//   { kind: 'db', steps: [{ name } | { call, args }] }
// The steps of db.a.b.find({}).sort({x: 1}) are
//   [{name:'a'}, {name:'b'}, {call:'find', args:[{}]}, {call:'sort', args:[{x:1}]}].
const parseScript = (text) => {
  const parser = new Parser(text);
  const statements = [];
  for (;;) {
    while (parser.peek() === ';') parser.pos += 1;
    if (parser.atEnd()) break;
    const c = parser.peek();
    if (c === '{') {
      statements.push({ kind: 'command', doc: parser.object() });
    } else if (isIdentStart(c)) {
      const word = parser.identifier();
      if (word === 'use' || word === 'show') {
        parser.skipInline();
        const start = parser.pos;
        while (parser.pos < parser.text.length && !/[\s;]/.test(parser.text[parser.pos])) parser.pos += 1;
        const arg = parser.text.slice(start, parser.pos);
        if (!arg) parser.fail(`"${word}" needs a name`);
        statements.push(word === 'use' ? { kind: 'use', db: arg } : { kind: 'show', what: arg.toLowerCase() });
      } else if (word === 'db') {
        const steps = [];
        for (;;) {
          const mark = parser.pos;
          const next = parser.peek();
          if (next === '.') {
            parser.pos += 1;
            steps.push({ name: parser.identifier() });
          } else if (next === '[') {
            parser.pos += 1;
            const q = parser.peek();
            if (q !== '"' && q !== "'") parser.fail('Expected a quoted collection name');
            steps.push({ name: parser.string() });
            parser.expect(']');
          } else if (next === '(') {
            const last = steps[steps.length - 1];
            if (!last || last.call || last.args) parser.fail('Unexpected "("');
            steps[steps.length - 1] = { call: last.name, args: parser.args() };
          } else {
            parser.pos = mark;
            break;
          }
        }
        if (!steps.length) parser.fail('Expected db.<collection>.<method>(...)');
        statements.push({ kind: 'db', steps });
      } else {
        parser.pos -= word.length;
        parser.fail(
          /^(select|with|insert|update|delete|create|drop|show|explain)$/i.test(word)
            ? 'MongoDB does not run SQL here: write a mongosh command such as db.orders.find({ status: "paid" }).limit(10), or a JSON command document such as { "listCollections": 1 }'
            : `Expected db.<collection>.<method>(...), use <database>, show dbs / collections, or a JSON command document, not "${word}"`,
        );
      }
    } else {
      parser.fail(`Unexpected "${c}"`);
    }
    // Statements end at ";" or at a line break.
    const end = parser.pos;
    const after = parser.peek();
    if (after !== undefined && after !== ';' && !parser.text.slice(end, parser.pos).includes('\n')) {
      parser.fail(`Unexpected "${after}"`);
    }
  }
  return statements;
};

module.exports = { Parser, parseValue, parseScript, ShellSyntaxError, HELPERS };
