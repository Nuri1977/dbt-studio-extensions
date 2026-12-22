'use strict';
// A connector's spec: the JSON Schema of its config. Inlet uses it three
// ways: the UI draws the form from it, check/discover/read get a config with
// its defaults filled in and validated, and fields marked `secret: true` go to
// Studio's keystore instead of the saved file.
//
// The keywords understood are the ones connector specs use: type, title,
// description, properties, required, default, enum, minimum, maximum,
// pattern, items, oneOf (a choice of option objects, told apart by a `const`
// property), order, examples, and the Inlet ones:
//   secret: true             a password or token
//   multiline: true          a long text field
//   x-inlet-widget: 'studio-connection'   pick one of the user's Studio connections
//   x-inlet-connection-types: ['duckdb']  which types that picker lists
//   x-inlet-widget: 'file'   a path, with a file picker

const SECRET_PLACEHOLDER = '**********';

const typeOf = (value) => {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
  return typeof value;
};

const matchesType = (value, type) => {
  const types = Array.isArray(type) ? type : [type];
  const actual = typeOf(value);
  return types.some((t) => t === actual || (t === 'number' && actual === 'integer'));
};

// The option of a oneOf that a value picks: the one whose const properties
// it matches, or else the first one it validates against.
// The value with the option's constants filled in.
const withConsts = (option, value) => ({
  ...(value || {}),
  ...Object.fromEntries(Object.entries(option.properties || {}).filter(([, p]) => p && p.const !== undefined).map(([k, p]) => [k, p.const])),
});

const pickOption = (schema, value) => {
  const options = schema.oneOf || [];
  const byConst = options.find((option) => {
    const consts = Object.entries(option.properties || {}).filter(([, p]) => p && p.const !== undefined);
    return consts.length > 0 && consts.every(([key, p]) => value && value[key] === p.const);
  });
  if (byConst) return byConst;
  // A value that leaves the option's constant out (typed by hand, or saved
  // by an older form) matches the option it otherwise fits.
  return options.find((option) => validate(option, withConsts(option, value)).length === 0);
};

// Fills in defaults (and consts) where the config leaves a field out.
// Returns a new object; the input is not changed.
const applyDefaults = (schema, value) => {
  if (!schema || typeof schema !== 'object') return value;
  if (value === undefined && schema.default !== undefined) value = JSON.parse(JSON.stringify(schema.default));
  if (value === undefined && schema.const !== undefined) value = schema.const;
  if (schema.oneOf && value && typeof value === 'object') {
    const option = pickOption(schema, value);
    return option ? applyDefaults({ ...option, type: 'object' }, value) : value;
  }
  if (schema.type === 'object' || schema.properties) {
    if (value === undefined || value === null || typeof value !== 'object' || Array.isArray(value)) return value;
    const out = { ...value };
    for (const [key, child] of Object.entries(schema.properties || {})) {
      const filled = applyDefaults(child, out[key]);
      if (filled !== undefined) out[key] = filled;
    }
    return out;
  }
  if (schema.type === 'array' && Array.isArray(value) && schema.items) return value.map((item) => applyDefaults(schema.items, item));
  return value;
};

// Validates a value against a spec. Returns a list of problems, each with
// the path of the field, for example "database_path is required".
const validate = (schema, value, where = '') => {
  if (!schema || typeof schema !== 'object') return [];
  const name = where || 'config';
  const problems = [];
  if (value === undefined || value === null) return problems;
  if (schema.oneOf) {
    const option = pickOption(schema, value);
    if (!option) return [`${name} matches none of its options`];
    return validate({ ...option, type: option.type || 'object' }, withConsts(option, value), where);
  }
  if (schema.type && !matchesType(value, schema.type)) {
    return [`${name} must be ${Array.isArray(schema.type) ? schema.type.join(' or ') : schema.type === 'integer' ? 'a whole number' : `a ${schema.type}`}`];
  }
  if (schema.const !== undefined && value !== schema.const) problems.push(`${name} must be ${JSON.stringify(schema.const)}`);
  if (schema.enum && !schema.enum.includes(value)) problems.push(`${name} must be one of ${schema.enum.join(', ')}`);
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) problems.push(`${name} must be at least ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) problems.push(`${name} must be at most ${schema.maximum}`);
  }
  if (typeof value === 'string' && schema.pattern && !new RegExp(schema.pattern).test(value)) problems.push(`${name} does not have the expected form`);
  if (typeOf(value) === 'object') {
    for (const key of schema.required || []) {
      const v = value[key];
      if (v === undefined || v === null || v === '') problems.push(`${where ? `${where}.` : ''}${key} is required`);
    }
    for (const [key, child] of Object.entries(schema.properties || {})) {
      problems.push(...validate(child, value[key], where ? `${where}.${key}` : key));
    }
  }
  if (Array.isArray(value) && schema.items) value.forEach((item, i) => problems.push(...validate(schema.items, item, `${name}[${i}]`)));
  return problems;
};

// Paths of the secret fields that a config actually has, following the
// option of each oneOf the config picked.
const secretPaths = (schema, value, prefix = []) => {
  if (!schema || typeof schema !== 'object') return [];
  if (schema.secret) return [prefix];
  if (schema.oneOf) {
    const option = value && typeof value === 'object' ? pickOption(schema, value) : null;
    return option ? secretPaths({ ...option, type: 'object' }, value, prefix) : [];
  }
  if (schema.properties) {
    return Object.entries(schema.properties).flatMap(([key, child]) => secretPaths(child, value ? value[key] : undefined, [...prefix, key]));
  }
  return [];
};

const getAt = (obj, parts) => parts.reduce((v, k) => (v === undefined || v === null ? undefined : v[k]), obj);
const setAt = (obj, parts, val) => {
  const copy = Array.isArray(obj) ? [...obj] : { ...(obj || {}) };
  if (parts.length === 1) copy[parts[0]] = val;
  else copy[parts[0]] = setAt(copy[parts[0]], parts.slice(1), val);
  return copy;
};

// The config with every secret replaced by a placeholder, for the UI and the
// saved file. A secret that is empty stays empty.
const maskSecrets = (schema, config) =>
  secretPaths(schema, config).reduce((out, parts) => {
    const v = getAt(out, parts);
    return v === undefined || v === null || v === '' ? out : setAt(out, parts, SECRET_PLACEHOLDER);
  }, config);

// Splits a config into what is saved in the file and the secrets, as
// { config, secrets: [{ path: 'a.b', value }] }. A field still holding the
// placeholder is a secret that did not change and is left out of secrets.
const splitSecrets = (schema, config) => {
  const secrets = [];
  let out = config;
  for (const parts of secretPaths(schema, config)) {
    const v = getAt(config, parts);
    if (v === undefined || v === null || v === '') continue;
    if (v !== SECRET_PLACEHOLDER) secrets.push({ path: parts.join('.'), value: String(v) });
    out = setAt(out, parts, SECRET_PLACEHOLDER);
  }
  return { config: out, secrets };
};

// Puts secrets back into a config: `lookup(path)` returns the stored value.
const restoreSecrets = async (schema, config, lookup) => {
  let out = config;
  for (const parts of secretPaths(schema, config)) {
    if (getAt(config, parts) !== SECRET_PLACEHOLDER) continue;
    // eslint-disable-next-line no-await-in-loop
    const value = await lookup(parts.join('.'));
    out = setAt(out, parts, value === null || value === undefined ? '' : value);
  }
  return out;
};

// When a config from the UI still has placeholders (the user did not touch a
// saved secret), take the saved values for them.
const mergeSecrets = async (schema, config, lookup) => restoreSecrets(schema, config, lookup);

module.exports = {
  SECRET_PLACEHOLDER,
  applyDefaults,
  validate,
  secretPaths,
  maskSecrets,
  splitSecrets,
  restoreSecrets,
  mergeSecrets,
  pickOption,
};
