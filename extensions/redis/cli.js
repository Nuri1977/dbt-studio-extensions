// Reads what is typed in the SQL editor the way redis-cli reads a line:
// each line is one command, split into arguments by spaces, with double
// quoted strings ("a b", escapes \n \r \t \b \a \\ \" and \xHH) and single
// quoted strings ('a b', only \' is an escape). Nothing is evaluated: every
// argument goes to Redis as the bytes typed.
//
// Also here: Redis glob patterns (SCAN MATCH, KEYS) as regular
// expressions, to filter keys on this side.

class CliSyntaxError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CliSyntaxError';
  }
}

const isSpace = (ch) => ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '\v' || ch === '\f';
const isHex = (ch) => /^[0-9a-fA-F]$/.test(ch || '');

// One line as its arguments (Buffers), as redis-cli's sdssplitargs does:
// a quote may start in the middle of an argument (a"b c" is `ab c`), and a
// closing quote must be followed by a space or the end of the line.
const splitArgs = (line) => {
  const args = [];
  const text = String(line);
  let i = 0;
  while (i < text.length) {
    while (i < text.length && isSpace(text[i])) i += 1;
    if (i >= text.length) break;
    const bytes = [];
    const push = (str) => bytes.push(Buffer.from(str, 'utf8'));
    let inDouble = false;
    let inSingle = false;
    let done = false;
    while (!done) {
      const ch = text[i];
      if (inDouble) {
        if (ch === undefined) throw new CliSyntaxError('A double quote is not closed');
        if (ch === '\\' && text[i + 1] === 'x' && isHex(text[i + 2]) && isHex(text[i + 3])) {
          bytes.push(Buffer.from([parseInt(text.slice(i + 2, i + 4), 16)]));
          i += 3;
        } else if (ch === '\\' && text[i + 1] !== undefined) {
          i += 1;
          const escaped = { n: '\n', r: '\r', t: '\t', b: '\b', a: '\x07' }[text[i]];
          push(escaped !== undefined ? escaped : text[i]);
        } else if (ch === '"') {
          if (text[i + 1] !== undefined && !isSpace(text[i + 1])) {
            throw new CliSyntaxError('A closing double quote must be followed by a space or the end of the line');
          }
          done = true;
        } else {
          push(ch);
        }
      } else if (inSingle) {
        if (ch === undefined) throw new CliSyntaxError('A single quote is not closed');
        if (ch === '\\' && text[i + 1] === "'") {
          push("'");
          i += 1;
        } else if (ch === "'") {
          if (text[i + 1] !== undefined && !isSpace(text[i + 1])) {
            throw new CliSyntaxError('A closing single quote must be followed by a space or the end of the line');
          }
          done = true;
        } else {
          push(ch);
        }
      } else if (ch === undefined || isSpace(ch)) {
        done = true;
      } else if (ch === '"') {
        inDouble = true;
      } else if (ch === "'") {
        inSingle = true;
      } else {
        push(ch);
      }
      if (ch !== undefined) i += 1;
    }
    args.push(Buffer.concat(bytes));
  }
  return args;
};

// A line that holds no command: empty, or a comment (# , -- or //, which no
// Redis command starts with).
const isComment = (line) => /^\s*(#|--|\/\/)/.test(line);

// The commands of a script: one per line, with the line number for
// messages.
const parseScript = (text) => {
  const commands = [];
  String(text == null ? '' : text)
    .split(/\r?\n/)
    .forEach((line, index) => {
      if (!line.trim() || isComment(line)) return;
      let args;
      try {
        args = splitArgs(line);
      } catch (error) {
        throw new CliSyntaxError(`Line ${index + 1}: ${error.message}`);
      }
      if (args.length) commands.push({ line: index + 1, text: line.trim(), args });
    });
  return commands;
};

// A Redis glob pattern (* ? [abc] [^a] [a-z] and \x) as a regular
// expression over the whole key.
const globToRegExp = (pattern) => {
  const text = String(pattern);
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '*') out += '[\\s\\S]*';
    else if (ch === '?') out += '[\\s\\S]';
    else if (ch === '\\' && i + 1 < text.length) {
      i += 1;
      out += text[i].replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&');
    } else if (ch === '[') {
      const end = text.indexOf(']', i + 2);
      if (end < 0) {
        out += '\\[';
      } else {
        let body = text.slice(i + 1, end);
        let negate = false;
        if (body.startsWith('^')) {
          negate = true;
          body = body.slice(1);
        }
        const inner = body.replace(/\\(.)/g, '$1').replace(/[\\\]^]/g, '\\$&');
        out += `[${negate ? '^' : ''}${inner}]`;
        i = end;
      }
    } else out += ch.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&');
  }
  return new RegExp(`^${out}$`);
};

// Text as a glob that matches it literally.
const globEscape = (text) => String(text).replace(/[*?[\]\\]/g, '\\$&');

module.exports = { splitArgs, parseScript, isComment, globToRegExp, globEscape, CliSyntaxError };
