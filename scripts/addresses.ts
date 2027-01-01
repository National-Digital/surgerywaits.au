// Usage: node scripts/addresses.ts <dist> [--write]
// data/addresses.txt lists every page and data address a release has published. Each one the build no
// longer holds needs a redirect in data/redirects.json. --write records the new addresses and adds the
// redirects; without it the command fails when either file is behind the build.
import { glob, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { formatAddresses, parseAddresses, reconcile } from './address-checks.ts';
import type { Redirect } from './address-checks.ts';

const out = (s: string): void => {
  process.stdout.write(`${s}\n`);
};
const args = process.argv.slice(2);
const write = args.includes('--write');
const [dist, data = new URL('../data/', import.meta.url).pathname] = args.filter(
  (a) => !a.startsWith('--'),
);
if (dist === undefined) {
  throw new Error('usage: node scripts/addresses.ts <dist> [data] [--write]');
}

const built = new Set<string>();
for await (const file of glob(['**/index.html', 'data-api/**/*.json'], { cwd: resolve(dist) })) {
  built.add(`/${file.replace(/index\.html$/u, '')}`);
}
if (!built.has('/')) {
  out(`FAIL no built site under ${dist}`);
  process.exit(1);
}
const listFile = resolve(data, 'addresses.txt');
const tableFile = resolve(data, 'redirects.json');
const listed = await readFile(listFile, 'utf8');
const table = await readFile(tableFile, 'utf8');
const result = reconcile(
  built,
  parseAddresses(listed),
  (JSON.parse(table) as { redirects: Redirect[] }).redirects,
);
const nextList = formatAddresses(result.addresses);
const nextTable = `${JSON.stringify({ redirects: result.redirects }, null, 2)}\n`;
for (const problem of result.problems) {
  out(`FAIL ${problem}`);
}
const behind = [
  ...(nextList === listed ? [] : [listFile]),
  ...(nextTable === table ? [] : [tableFile]),
];
if (write) {
  await writeFile(listFile, nextList);
  await writeFile(tableFile, nextTable);
} else {
  for (const file of behind) {
    out(`FAIL ${file} is behind the build: run npm run addresses -- <dist> --write`);
  }
}
out(
  `${String(built.size)} built address(es), ${String(result.addresses.length)} published, ` +
    `${String(result.redirects.length)} redirect(s), ${String(result.problems.length)} problem(s)`,
);
process.exit(result.problems.length > 0 || (!write && behind.length > 0) ? 1 : 0);
