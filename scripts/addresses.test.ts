import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { formatAddresses, parseAddresses, reconcile, survivor } from './address-checks.ts';

const built = new Set([
  '/',
  '/hospital/a/',
  '/hospital/b/',
  '/surgery/s/',
  '/data-api/hospitals/b.json',
]);

describe('reconcile', () => {
  it('sends a page that is no longer built to the closest built page above it', () => {
    const published = ['/hospital/a/gone/', '/surgery/s/nsw/', '/surgery/s/near/here/'];
    expect(reconcile(built, published, []).redirects).toEqual([
      { from: '/hospital/a/gone/', to: '/hospital/a/' },
      { from: '/surgery/s/near/here/', to: '/surgery/s/' },
      { from: '/surgery/s/nsw/', to: '/surgery/s/' },
    ]);
  });

  it('never redirects to an address that is not built', () => {
    const table = [{ from: '/hospital/old/x/', to: '/hospital/b/x/#part' }];
    const result = reconcile(built, ['/hospital/a/gone/'], table);
    expect(result.redirects.filter((r) => !built.has(r.to))).toEqual([]);
    expect(result.redirects).toContainEqual({ from: '/hospital/old/x/', to: '/hospital/b/' });
  });

  it('drops a redirect whose source is built again, and records each built address', () => {
    const result = reconcile(built, [], [{ from: '/hospital/a/', to: '/hospital/b/' }]);
    expect(result.redirects).toEqual([]);
    expect(result.addresses).toEqual([...built].sort());
  });

  it('asks for a redirect by hand where no page above survives, and for a data file', () => {
    const result = reconcile(built, ['/guides/gone/', '/data-api/hospitals/gone.json'], []);
    expect(result.redirects).toEqual([]);
    expect(result.problems).toHaveLength(2);
    expect(survivor('/guides/gone/', built)).toBeUndefined();
  });
});

describe('the address list', () => {
  it('reads back each address it writes, under its folder', () => {
    const addresses = ['/', '/data-api/x.json', '/hospital/a/', '/hospital/a/b/', '/hospital/c/'];
    const text = formatAddresses(addresses);
    expect(text).toContain('/hospital/\n  a/\n  c/\n');
    expect(parseAddresses(text).sort()).toEqual(addresses);
    expect(() => parseAddresses('  a/\n')).toThrow(/before any folder/u);
  });
});

describe('the command', () => {
  const made: string[] = [];
  afterEach(() => {
    for (const dir of made.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  const site = (): { dist: string; data: string } => {
    const root = mkdtempSync(join(tmpdir(), 'addresses-'));
    made.push(root);
    const dist = join(root, 'dist');
    const data = join(root, 'data');
    for (const file of ['index.html', 'hospital/a/index.html']) {
      mkdirSync(join(dist, dirname(file)), { recursive: true });
      writeFileSync(join(dist, file), '');
    }
    mkdirSync(data);
    writeFileSync(
      join(data, 'addresses.txt'),
      formatAddresses(['/', '/hospital/a/', '/hospital/a/gone/']),
    );
    writeFileSync(join(data, 'redirects.json'), '{\n  "redirects": []\n}\n');
    return { dist, data };
  };
  const run = (...args: string[]): number | null =>
    spawnSync(process.execPath, [new URL('addresses.ts', import.meta.url).pathname, ...args])
      .status;

  it('fails while a published address has no redirect, and passes once it is written', () => {
    const { dist, data } = site();
    expect(run(dist, data)).toBe(1);
    expect(run(dist, data, '--write')).toBe(0);
    expect(readFileSync(join(data, 'redirects.json'), 'utf8')).toContain('"/hospital/a/gone/"');
    expect(run(dist, data)).toBe(0);
  });

  it('fails when nothing was built', () => {
    const { data } = site();
    expect(run(join(data, 'none'), data)).toBe(1);
  });
});
