#!/usr/bin/env node
// One-command local verification: JS syntax checks, Python compile check, engine unit tests, bridge e2e.
// Usage: node scripts/verify.mjs [js]   ("js" runs only the node --check steps; CI uses that before its separate steps)
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NODE = process.execPath;
const PYTHON = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const mode = process.argv[2] || 'all';

const hostJs = readdirSync(path.join(ROOT, 'host')).filter((f) => f.endsWith('.js')).sort().map((f) => path.join('host', f));
const jsFiles = ['index.js', 'client.js', ...hostJs];

const steps = [
  ...jsFiles.map((file) => ({ name: `node --check ${file}`, cmd: NODE, args: ['--check', file] })),
  { name: `python -m py_compile native/swoop_bridge.py`, cmd: PYTHON, args: ['-m', 'py_compile', path.join('native', 'swoop_bridge.py')] },
  { name: 'node --test tests/engine.test.mjs', cmd: NODE, args: ['--test', 'tests/engine.test.mjs'] },
  { name: 'node --test tests/bridge.e2e.test.mjs', cmd: NODE, args: ['--test', 'tests/bridge.e2e.test.mjs'] },
];

const chosen = mode === 'js' ? steps.filter((s) => s.name.startsWith('node --check ')) : steps;
const results = [];

for (const step of chosen) {
  console.log(`\n=== ${step.name} ===`);
  const r = spawnSync(step.cmd, step.args, { cwd: ROOT, stdio: 'inherit' });
  const code = r.error ? 1 : (r.status ?? 1);
  if (r.error) console.error(`spawn failed: ${r.error.message}`);
  const ok = code === 0;
  results.push({ name: step.name, code, ok });
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${step.name} (exit ${code}${r.signal ? `, signal ${r.signal}` : ''})`);
}

console.log('\n=== summary ===');
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  exit=${r.code}  ${r.name}`);
const failed = results.filter((r) => !r.ok);
console.log(`${results.length - failed.length}/${results.length} steps passed`);
process.exit(failed.length ? 1 : 0);
