import { describe, expect, it } from 'vitest';

import { getHospitalTemplate } from './content';
import { readHealthService, readState } from './dist';
import { formatDate, formatMeasure } from './format';
import { loadHospital } from './hospital-page';
import {
  healthServiceSummary,
  hospitalSurgerySummary,
  rangeSentences,
  stateSurgerySummary,
  urgencyStateSummary,
} from './summary';
import { categoryByNumber, readCategory } from './urgency-page';
import { KINDS, listable } from './surgery-page';

const text = getHospitalTemplate().summary.wait;
const days = (value: number): string => formatMeasure('median_wait', value);

describe('rangeSentences', () => {
  it('says nothing when no figure is published', () => {
    expect(rangeSentences([], days, text)).toEqual([]);
  });

  it('names the one figure, and says when every figure is the same', () => {
    expect(rangeSentences([{ name: 'A', value: 1 }], days, text)).toEqual([
      'The one published median wait was 1 day, for A.',
    ]);
    const same = [
      { name: 'A', value: 9 },
      { name: 'B', value: 9 },
    ];
    expect(rangeSentences(same, days, text)).toEqual(['Each published median wait was 9 days.']);
  });

  it('counts the holders of a tied figure and names a single one', () => {
    const items = [
      { name: 'C', value: 30 },
      { name: 'B', value: 2 },
      { name: 'A', value: 2 },
    ];
    expect(rangeSentences(items, days, text)).toEqual([
      'The shortest published median wait was 2 days, shared by 2 of them.',
      'The longest was 30 days, for C.',
    ]);
  });
});

describe('page summaries on the fixture dist', () => {
  it('counts the current procedure rows and those with a published median', () => {
    const data = loadHospital('wollongong-hospital');
    const current = data.hospital.surgeries.filter((s) => s.kind === KINDS.procedure && !s.stale);
    const published = current.filter((s) => s.measures.median_wait?.figure.state === 'published');
    expect(hospitalSurgerySummary(data, KINDS.procedure)[0]).toBe(
      `The number of procedures reported for 2025–26, released ${formatDate(current[0]?.measures.median_wait?.figure.release ?? '')}, is ${String(current.length)}. ` +
        `The number with a published median wait is ${String(published.length)}.`,
    );
  });

  it('writes no sentence with an empty slot for any hospital, state or health service', () => {
    const state = readState('nsw');
    const category = categoryByNumber(1);
    const surgery = readCategory(category);
    const all = [
      ...hospitalSurgerySummary(loadHospital('bulli-hospital'), KINDS.procedure),
      ...stateSurgerySummary(
        'New South Wales',
        state.state,
        KINDS.procedure,
        state.surgeries.filter((s) => s.kind === KINDS.procedure),
      ),
      ...urgencyStateSummary(
        'New South Wales',
        category,
        surgery,
        listable(surgery).filter((r) => r.state === 'NSW'),
      ),
      ...healthServiceSummary(readHealthService('western-nsw')),
    ];
    expect(all.length).toBeGreaterThan(8);
    // Each block with a current figure says when it was released; Bulli has only earlier rows.
    expect(all.filter((sentence) => /released \d{1,2} \w+ \d{4}/u.test(sentence))).toHaveLength(3);
    for (const sentence of all) {
      expect(sentence).toMatch(/^[A-Z].*\.$/u);
      expect(sentence).not.toMatch(/[{}]|undefined|NaN/u);
    }
  });

  it('says nothing on an urgency state page with no rows', () => {
    const category = categoryByNumber(1);
    expect(urgencyStateSummary('Tasmania', category, readCategory(category), [])).toEqual([]);
  });
});
