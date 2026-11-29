#!/usr/bin/env node
// Verifies a vendored jmlab-ui copy: every file listed in the MANIFEST.json
// beside this script must exist with the same sha256, and the directory must
// contain no unlisted files (MANIFEST.json itself excepted). Exits 1 with one
// message per problem; prints a one-line OK otherwise. Node built-ins only.

import {createHash} from 'node:crypto';
import {existsSync, readdirSync, readFileSync} from 'node:fs';
import {dirname, join, relative, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

const problems = [];
let manifest;
try {
  manifest = JSON.parse(readFileSync(join(here, 'MANIFEST.json'), 'utf8'));
} catch (error) {
  console.error(`check-vendored: cannot read MANIFEST.json beside this script: ${error.message}`);
  process.exit(1);
}

const listed = manifest.files ?? {};
for (const [rel, expected] of Object.entries(listed)) {
  const file = resolve(here, rel);
  if (!existsSync(file)) {
    problems.push(`${rel}: listed in MANIFEST.json but missing`);
    continue;
  }
  const actual = createHash('sha256').update(readFileSync(file)).digest('hex');
  if (actual !== expected) {
    problems.push(`${rel}: sha256 mismatch (expected ${expected}, got ${actual})`);
  }
}

function walk(dir) {
  const entries = readdirSync(dir, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    if (entry.name === 'MANIFEST.json') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.isFile()) {
      const rel = relative(here, full).split(sep).join('/');
      if (!(rel in listed)) problems.push(`${rel}: not listed in MANIFEST.json (unexpected extra file)`);
    }
  }
}
walk(here);

if (problems.length) {
  for (const problem of problems) console.error(`check-vendored: ${problem}`);
  process.exit(1);
}
console.log(`check-vendored: OK (${Object.keys(listed).length} files verified)`);
