// Usage: node scripts/extractability.ts <dist> [--summary file] [--strict]
// Runs trafilatura and Mozilla Readability over a sample of every template in a built site and holds
// each template to its floors in extractability.json, and every page of an everyPage template to its
// page floor. A floor is raised only by a reviewed change.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { relative, resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import { choosePages, judge, markdown, unmatched } from './extract-checks.ts';
import type { Config, PageResult } from './extract-checks.ts';
import type { Job } from './extract-worker.ts';

const args = process.argv.slice(2);
const summaryAt = args.indexOf('--summary');
const summary = summaryAt === -1 ? process.env['GITHUB_STEP_SUMMARY'] : args[summaryAt + 1];
const strict = args.includes('--strict');
const [dist] = args.filter(
  (a, i) => !a.startsWith('--') && (summaryAt === -1 || i !== summaryAt + 1),
);
if (dist === undefined) {
  throw new Error('usage: node scripts/extractability.ts <dist> [--summary file] [--strict]');
}
const root = resolve(dist);

// Exit 2 when the gate itself could not run, so a broken setup is never read as a pass.
const couldNotRun = (message: string): never => {
  process.stderr.write(`extractability gate could not run: ${message}\n`);
  if (summary !== undefined) {
    appendFileSync(
      summary,
      `## Extractability (trafilatura, Readability): could not run\n\n${message}\n`,
    );
  }
  process.exit(2);
};

// The override lets the end-to-end test hand the gate a config that fits its fixture.
const override = process.env['EXTRACT_CONFIG'];
if (override !== undefined && process.env['EXTRACT_TEST'] !== '1') {
  throw new Error('EXTRACT_CONFIG is for the test run only; set EXTRACT_TEST=1 with it');
}
const config = JSON.parse(
  readFileSync(override ?? new URL('./extractability.json', import.meta.url), 'utf8'),
) as Config;
if (!existsSync(root)) {
  couldNotRun(`no built site at ${dist}`);
}
const pathOf = (file: string): string => {
  const rel = `/${relative(root, file)}`;
  return rel.endsWith('/index.html') ? rel.slice(0, -'index.html'.length) : rel;
};
const files = new Map(
  readdirSync(root, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && e.name.endsWith('.html'))
    .map((e) => resolve(e.parentPath, e.name))
    .map((file): [string, string] => [pathOf(file), file]),
);
if (files.size === 0) {
  couldNotRun(`no built pages under ${dist}`);
}
const paths = [...files.keys()].sort();
const chosen = choosePages(config, paths);

// The test run may swap the helper for a failing command.
const helper = process.env['EXTRACT_TEST'] === '1' ? process.env['EXTRACT_HELPER'] : undefined;
const [command = 'uv', ...helperArgs] =
  helper === undefined
    ? [
        'uv',
        'run',
        '--locked',
        '--project',
        'pipeline',
        'python',
        'pipeline/scripts/trafilatura_extract.py',
      ]
    : helper.split(' ');
const run = spawnSync(command, helperArgs, {
  cwd: new URL('../', import.meta.url),
  input: JSON.stringify(chosen.map((page) => files.get(page.path))),
  encoding: 'utf8',
  maxBuffer: 1 << 30,
});
if (run.status !== 0) {
  couldNotRun(`trafilatura: ${run.error?.message ?? run.stderr.trim()}`);
}
const trafilatura = JSON.parse(run.stdout) as Record<string, string>;

const jobs: Job[] = chosen.map(({ path, template, floorOnly = false }) => {
  const file = files.get(path) ?? '';
  return { path, template, floorOnly, file, trafilatura: trafilatura[file] ?? '' };
});
// Four at most, because each worker holds its own DOM and the jobs share the machine.
const workers = Math.min(4, availableParallelism(), jobs.length);
const measure = (share: Job[]): Promise<PageResult[]> =>
  new Promise((done, fail) => {
    const worker = new Worker(new URL('./extract-worker.ts', import.meta.url), {
      workerData: { jobs: share, config },
    });
    worker.once('message', done);
    worker.once('error', fail);
    worker.once('exit', (code) => {
      fail(new Error(`a worker exited with code ${String(code)} before it answered`));
    });
  });
// Each worker takes every nth page, and the results go back into the order the pages were chosen in.
const shares = await Promise.all(
  Array.from({ length: workers }, (_, n) => measure(jobs.filter((_job, i) => i % workers === n))),
);
const results = jobs.flatMap((_job, i) => shares[i % workers]?.[Math.floor(i / workers)] ?? []);
const report = judge(results, config, strict);
for (const path of unmatched(config, paths)) {
  report.failures.push(
    `${path}: belongs to no template in extractability.json; add one with a floor`,
  );
}
const text = markdown(report);
process.stdout.write(text);
if (summary !== undefined) {
  appendFileSync(summary, text);
}
process.exit(report.failures.length > 0 ? 1 : 0);
