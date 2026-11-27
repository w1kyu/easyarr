#!/usr/bin/env node
// License guard for npm dependencies that ship in the dashboard image (SPEC §14.1, §20):
// production dependencies of every workspace package must use a permissive license. Copyleft
// (GPL, AGPL, LGPL, SSPL, EUPL, …) and unknown licenses fail, unless a package is reviewed below.
import { execFileSync } from 'node:child_process';

const ALLOWED = new Set([
  'MIT',
  'ISC',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'Apache-2.0',
  '0BSD',
  'BlueOak-1.0.0',
  'CC0-1.0',
  'Unlicense',
  'OFL-1.1', // fonts (inter-ui): may be bundled and sold with software, only not sold alone
  'Python-2.0',
  'CC-BY-4.0',
]);

// Reviewed by hand: package → license from its LICENSE file, and why the metadata is missing.
const REVIEWED = {
  'fast-shallow-equal': 'Unlicense (LICENSE file; package.json has no license field)',
  'react-universal-interface': 'Unlicense (LICENSE file; package.json has no license field)',
};

const out = execFileSync('pnpm', ['-r', 'licenses', 'list', '--prod', '--json'], {
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
});
const byLicense = JSON.parse(out);

// "(MIT OR Apache-2.0)" passes when one option is allowed; "MIT AND X" needs every part.
function allowed(expr) {
  const e = expr.replace(/^\(|\)$/g, '').trim();
  if (/ OR /.test(e)) return e.split(/ OR /).some((x) => allowed(x));
  if (/ AND /.test(e)) return e.split(/ AND /).every((x) => allowed(x));
  return ALLOWED.has(e);
}

const problems = [];
let count = 0;
for (const [license, pkgs] of Object.entries(byLicense)) {
  for (const pkg of pkgs) {
    count++;
    if (allowed(license) || REVIEWED[pkg.name]) continue;
    problems.push(`${pkg.name}@${pkg.versions.join(',')}: ${license}`);
  }
}

if (problems.length) {
  console.error('Dependency license check failed. Not allowed in the dashboard image:');
  for (const p of problems) console.error(`  - ${p}`);
  console.error(
    'Replace the package, or review it and add it to REVIEWED in scripts/check-licenses.mjs.',
  );
  process.exit(1);
}
console.log(`Dependency licenses OK (${count} production packages).`);
