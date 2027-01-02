// Measures the pages one worker thread is given, so the gate spreads them over the processors.
import { readFileSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import { parentPort, workerData } from 'node:worker_threads';
import { measurePage, readability } from './extract-checks.ts';
import type { Config, PageResult } from './extract-checks.ts';

export interface Job {
  path: string;
  template: string;
  floorOnly: boolean;
  file: string;
  trafilatura: string;
}

const { jobs, config } = workerData as { jobs: Job[]; config: Config };
const results: PageResult[] = [];
for (const { path, template, floorOnly, file, trafilatura } of jobs) {
  // A closed JSDOM window is freed only once the event loop turns, and every hospital page is many.
  await setImmediate();
  const html = readFileSync(file, 'utf8');
  const article = readability(html);
  const extracted = { trafilatura, readability: article.text };
  results.push({ ...measurePage(html, path, template, extracted, config), floorOnly });
}
parentPort?.postMessage(results);
