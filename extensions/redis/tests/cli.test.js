const test = require('node:test');
const assert = require('node:assert/strict');
const { splitArgs, parseScript, globToRegExp, globEscape, CliSyntaxError } = require('../cli.js');

const texts = (line) => splitArgs(line).map((arg) => arg.toString('utf8'));

test('arguments are split on spaces, as redis-cli does', () => {
  assert.deepEqual(texts('GET user:1'), ['GET', 'user:1']);
  assert.deepEqual(texts('  SCAN   0 MATCH user:*\tCOUNT 100  '), ['SCAN', '0', 'MATCH', 'user:*', 'COUNT', '100']);
  assert.deepEqual(texts(''), []);
});

test('double quotes keep spaces and read escapes; \\xHH gives a raw byte', () => {
  assert.deepEqual(texts('SET k "a b"'), ['SET', 'k', 'a b']);
  assert.deepEqual(texts('SET k "line\\nnext \\"q\\" \\\\ \\t"'), ['SET', 'k', 'line\nnext "q" \\ \t']);
  assert.deepEqual([...splitArgs('SET k "\\xff\\x00a"')[2]], [0xff, 0x00, 0x61]);
  assert.deepEqual(texts('FT.SEARCH idx "@name:ada"'), ['FT.SEARCH', 'idx', '@name:ada']);
  assert.deepEqual(texts('SET k ""'), ['SET', 'k', '']);
  // An unknown escape is the character itself.
  assert.deepEqual(texts('SET k "\\q\\xzz"'), ['SET', 'k', 'qxzz']);
});

test('single quotes are literal except \\\'', () => {
  assert.deepEqual(texts("JSON.SET doc $ '{\"a\":1}'"), ['JSON.SET', 'doc', '$', '{"a":1}']);
  assert.deepEqual(texts("SET k 'it\\'s \\n'"), ['SET', 'k', "it's \\n"]);
});

test('a quote may start inside an argument; a closing quote needs a space after it', () => {
  assert.deepEqual(texts('SET a"b c" x'), ['SET', 'ab c', 'x']);
  assert.throws(() => splitArgs('SET "a"b'), CliSyntaxError);
  assert.throws(() => splitArgs("SET 'a'b"), /closing single quote/);
  assert.throws(() => splitArgs('SET "abc'), /not closed/);
  assert.throws(() => splitArgs("SET 'abc"), /not closed/);
});

test('a script: one command per line, comments and empty lines skipped, line numbers kept', () => {
  const commands = parseScript('# setup\nSET a 1\n\n-- read\nGET a\n// done\n  INCR a  ');
  assert.deepEqual(commands.map((c) => [c.line, c.args.map(String)]), [[2, ['SET', 'a', '1']], [5, ['GET', 'a']], [7, ['INCR', 'a']]]);
  assert.throws(() => parseScript('GET a\nSET b "x'), /Line 2: A double quote is not closed/);
  assert.deepEqual(parseScript(''), []);
  assert.deepEqual(parseScript(null), []);
});

test('glob patterns as Redis matches them', () => {
  const match = (pattern, key) => globToRegExp(pattern).test(key);
  assert.equal(match('*', 'anything:at:all'), true);
  assert.equal(match('user:*', 'user:1'), true);
  assert.equal(match('user:*', 'users:1'), false);
  assert.equal(match('h?llo', 'hello'), true);
  assert.equal(match('h[ae]llo', 'hallo'), true);
  assert.equal(match('h[^e]llo', 'hello'), false);
  assert.equal(match('h[a-b]llo', 'hbllo'), true);
  assert.equal(match('a\\*b', 'a*b'), true);
  assert.equal(match('a\\*b', 'axb'), false);
  assert.equal(match('app.(prod)+:*', 'app.(prod)+:x'), true);
  assert.equal(match(`${globEscape('we*ird[1]')}:*`, 'we*ird[1]:x'), true);
  assert.equal(match(`${globEscape('we*ird[1]')}:*`, 'weXird1:x'), false);
});
