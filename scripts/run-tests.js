// Cross-platform test runner (works on Windows, macOS, Linux and Node 20+):
//   node scripts/run-tests.js tests/unit
// Finds *.test.js files in the folder and runs them with the built-in node:test runner, one file at a time.
const { readdirSync } = require('fs');
const { join } = require('path');
const { spawnSync } = require('child_process');

const dir = process.argv[2];
if (!dir) { console.error('usage: node scripts/run-tests.js <folder>'); process.exit(2); }
const files = readdirSync(dir).filter((f) => f.endsWith('.test.js')).sort().map((f) => join(dir, f));
if (!files.length) { console.error(`No *.test.js files in ${dir}`); process.exit(2); }
const r = spawnSync(process.execPath, ['--test', '--test-concurrency=1', ...files], { stdio: 'inherit' });
process.exit(r.status === null ? 1 : r.status);
