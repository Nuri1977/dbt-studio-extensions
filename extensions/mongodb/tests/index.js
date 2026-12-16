// Lets `node --test tests/` (the repository's test runner) find the tests:
// Node resolves a folder argument to its index.js.
require('./main.test.js');
require('./shell.test.js');
require('./renderer.test.js');
