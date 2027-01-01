// Sentences that state a page's own figures in words, each computed from the dist.
import {
  getHealthServiceTemplate,
  getHospitalTemplate,
  getStateTemplate,
  getUrgencyTemplate,
} from './content';
import { longWaitDays, readSurgery } from './dist';
import type { HealthService, Surgery, SurgeryRow } from './dist';
import {
  formatCount,
  formatDate,
  formatFigure,
  formatMeasure,
  formatPeriod,
  formatPeriodStartingIn,
  formatSurgeries,
} from './format';
import type { Figure, Role, TrendPoint } from './format';
import type { HospitalData, Tile } from './hospital-page';
import { fill } from './slots';
import type { HeadlineTile } from './state-page';
import { isCurrent, listable } from './surgery-page';
import type { Category } from './urgency-page';

export interface Item {
  name: string;
  value: number;
}

type RangeText = ReturnType<typeof getHospitalTemplate>['summary']['wait'];

const published = (name: string, figure: Figure | undefined): Item[] =>
  figure?.state === 'published' ? [{ name, value: figure.value }] : [];

// The lowest and highest figure, naming one holder or counting a tie.
export function rangeSentences(
  items: readonly Item[],
  format: (value: number) => string,
  text: RangeText,
): string[] {
  const sorted = [...items].sort(
    (a, b) => a.value - b.value || a.name.localeCompare(b.name, 'en-AU'),
  );
  const low = sorted[0];
  const high = sorted.at(-1);
  if (low === undefined || high === undefined) {
    return [];
  }
  if (sorted.length === 1) {
    return [fill(text.only, { figure: format(low.value), name: low.name })];
  }
  // Two figures that print alike are a tie to the reader.
  if (format(low.value) === format(high.value)) {
    return [fill(text.same, { figure: format(low.value) })];
  }
  const end = (item: Item, one: string, many: string): string => {
    const figure = format(item.value);
    const count = sorted.filter((other) => format(other.value) === figure).length;
    return count === 1
      ? fill(one, { figure, name: item.name })
      : fill(many, { figure, count: formatCount(count) });
  };
  return [end(low, text.low_one, text.low_many), end(high, text.high_one, text.high_many)];
}

const days = (value: number): string => formatMeasure('median_wait', value);
const share = (value: number): string => formatMeasure('on_time', value);

type DetailText = ReturnType<typeof getHospitalTemplate>['summary']['detail'];

// One surgery of a table, with its median wait the year before where the dist holds one.
interface Detail {
  name: string;
  median: Figure | undefined;
  volume: Figure | undefined;
  long: Figure | undefined;
  before: number | null;
}

function detailSentences(
  period: string,
  kinds: string,
  rows: readonly Detail[],
  text: DetailText,
): string[] {
  const limit = longWaitDays();
  const year = Number(period.slice(0, 4));
  const paragraphs: string[] = [];
  const volumes = rows.flatMap((row) => published(row.name, row.volume));
  if (volumes.length > 0) {
    const total = volumes.reduce((sum, item) => sum + item.value, 0);
    paragraphs.push(fill(text.treated, { period, kinds, count: formatSurgeries(total) }));
  }
  const long = rows.flatMap((row) => published(row.name, row.long));
  const waiting = long.filter((item) => item.value > 0).sort((a, b) => b.value - a.value);
  const [worst] = waiting;
  if (worst !== undefined) {
    paragraphs.push(
      fill(text.long_some, { period, kinds, days: limit, count: formatCount(waiting.length) }),
      fill(text.long_high, {
        figure: formatMeasure('long_wait', worst.value),
        name: worst.name,
      }),
    );
  } else if (long.length > 0) {
    paragraphs.push(fill(text.long_none, { period, kinds, days: limit }));
  }
  const moved = rows
    .flatMap((row) =>
      row.median?.state === 'published' && row.before !== null
        ? [{ name: row.name, value: row.median.value - row.before }]
        : [],
    )
    .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name, 'en-AU'));
  const gaps = moved.map((item) => item.value);
  if (gaps.length > 0) {
    paragraphs.push(
      fill(text.change, {
        previous: formatPeriodStartingIn(year - 1),
        kinds,
        longer: formatCount(gaps.filter((gap) => gap > 0).length),
        shorter: formatCount(gaps.filter((gap) => gap < 0).length),
        equal: formatCount(gaps.filter((gap) => gap === 0).length),
      }),
    );
  }
  const [rise] = moved;
  if (rise !== undefined && rise.value > 0) {
    paragraphs.push(fill(text.rise, { figure: days(rise.value), name: rise.name }));
  }
  const fall = moved.at(-1);
  if (fall !== undefined && fall.value < 0) {
    paragraphs.push(fill(text.fall, { figure: days(-fall.value), name: fall.name }));
  }
  return paragraphs;
}

const valueIn = (
  series: { points: readonly TrendPoint[] } | undefined,
  year: number,
): number | null => series?.points.find((point) => point[0] === year)?.[1] ?? null;

interface Words {
  number: number;
  short: string;
  within: string;
}

// One paragraph for each urgency category the hospital reports.
export function hospitalUrgencySummary(
  data: HospitalData,
  tiles: readonly Tile[],
  categories: readonly Category[],
): string[] {
  const t = getHospitalTemplate().summary;
  const order = Object.keys(getHospitalTemplate().urgency);
  return order.flatMap((slug, i) => {
    const words: Words | undefined = categories[i];
    const median = tiles.find((tile) => tile.key === `median_wait-${slug}`);
    if (words === undefined || median === undefined) {
      return [];
    }
    const { number, within } = words;
    const period = formatPeriod(median.figure.period);
    const sentences = [
      fill(t.median, {
        number: String(number),
        period,
        release: formatDate(median.figure.release),
        figure: formatFigure('median_wait', median.figure),
      }),
    ];
    const series = data.trend.series.find(
      (s) => s.kind === 'urgency' && s.slug === slug && s.role === 'median_wait',
    );
    const year = Number(period.slice(0, 4));
    const before = series?.points.find((point) => point[0] === year - 1);
    if (before !== undefined && before[1] !== null) {
      sentences.push(
        fill(t.previous, {
          period: formatPeriodStartingIn(year - 1),
          number: String(number),
          figure: days(before[1]),
        }),
      );
    }
    const onTime = tiles.find((tile) => tile.key === `on_time-${slug}`);
    const treated =
      onTime === undefined
        ? []
        : [
            fill(t.on_time, {
              period: formatPeriod(onTime.figure.period),
              number: String(number),
              within,
              figure: formatFigure('on_time', onTime.figure),
            }),
          ];
    return [...sentences, ...treated];
  });
}

export function hospitalSurgerySummary(
  data: HospitalData,
  kind: 'procedure' | 'specialty',
): string[] {
  const t = getHospitalTemplate().summary;
  const rows = data.hospital.surgeries.filter((s) => s.kind === kind);
  const current = rows.filter((s) => !s.stale);
  const paragraphs: string[] = [];
  const first = current[0]?.measures.median_wait?.figure;
  if (first !== undefined) {
    const period = formatPeriod(first.period);
    const year = Number(period.slice(0, 4));
    const items = current.flatMap((s) => published(s.name, s.measures.median_wait?.figure));
    paragraphs.push(
      fill(kind === 'procedure' ? t.procedures : t.specialties, {
        period,
        release: formatDate(first.release),
        total: formatCount(current.length),
        published: formatCount(items.length),
      }),
      ...rangeSentences(items, days, t.wait),
      ...detailSentences(
        period,
        t.kinds[kind],
        current.map((s) => ({
          name: s.name,
          median: s.measures.median_wait?.figure,
          volume: s.measures.volume?.figure,
          long: s.measures.long_wait?.figure,
          before: valueIn(
            data.trend.series.find(
              (x) => x.kind === kind && x.slug === s.slug && x.role === 'median_wait',
            ),
            year - 1,
          ),
        })),
        t.detail,
      ),
    );
  }
  const earlier = rows.length - current.length;
  if (earlier > 0) {
    paragraphs.push(fill(t.earlier, { kinds: t.kinds[kind], count: formatCount(earlier) }));
  }
  return paragraphs;
}

export function stateTileSummary(state: string, tiles: readonly HeadlineTile[]): string[] {
  const t = getStateTemplate().summary;
  return tiles.map((tile) =>
    fill(t.tile, {
      period: formatPeriod(tile.state.period),
      release: formatDate(tile.state.release),
      surgery: tile.surgery,
      state,
      state_figure: formatFigure('median_wait', tile.state),
      national_figure: formatFigure('median_wait', tile.national),
    }),
  );
}

// One paragraph for each urgency category, over the open hospitals with a current figure.
export function stateHospitalSummary(
  code: string,
  state: string,
  surgeries: readonly { category: Category; surgery: Surgery }[],
): string[] {
  const t = getStateTemplate().summary;
  return surgeries.flatMap(({ category, surgery }) => {
    const items = listable(surgery)
      .filter((row) => row.state === code && isCurrent(row, surgery))
      .flatMap((row) => published(row.name, row.measures.median_wait?.figure));
    return [
      fill(t.hospitals, {
        period: formatPeriod(surgery.period),
        release: formatDate(surgery.release),
        state,
        number: String(category.number),
        short: category.short,
        count: formatCount(items.length),
      }),
      ...rangeSentences(items, days, t.hospital_wait),
    ];
  });
}

interface StateRow {
  slug: string;
  name: string;
  period: string;
  release: string;
  measures: Partial<Record<Role, Figure>>;
  national: Partial<Record<Role, Figure>> | null;
}

export function stateSurgerySummary(
  state: string,
  code: string,
  kind: 'procedure' | 'specialty',
  surgeries: readonly StateRow[],
): string[] {
  const t = getStateTemplate().summary;
  const newest = surgeries
    .map((s) => s.period)
    .sort()
    .at(-1);
  if (newest === undefined) {
    return [];
  }
  const current = surgeries.filter((s) => s.period === newest);
  const items = current.flatMap((s) => published(s.name, s.measures.median_wait));
  const gaps = current.flatMap((s) => {
    const own = s.measures.median_wait;
    const national = s.national?.median_wait;
    return own?.state === 'published' && national?.state === 'published'
      ? [own.value - national.value]
      : [];
  });
  const against =
    gaps.length === 0
      ? []
      : [
          fill(t.against_national, {
            state,
            kinds: t.kinds[kind],
            longer: formatCount(gaps.filter((gap) => gap > 0).length),
            shorter: formatCount(gaps.filter((gap) => gap < 0).length),
            equal: formatCount(gaps.filter((gap) => gap === 0).length),
          }),
        ];
  return [
    fill(kind === 'procedure' ? t.procedures : t.specialties, {
      period: formatPeriod(newest),
      release: formatDate(current[0]?.release ?? ''),
      state,
      count: formatCount(items.length),
    }),
    ...rangeSentences(items, days, t.wait),
    ...against,
    ...detailSentences(
      formatPeriod(newest),
      t.kinds[kind],
      current.map((s) => ({
        name: s.name,
        median: s.measures.median_wait,
        volume: s.measures.volume,
        long: s.measures.long_wait,
        before: valueIn(
          readSurgery(kind, s.slug).benchmarks.trends.find(
            (x) => x.scope === code && x.role === 'median_wait',
          ),
          Number(newest.slice(0, 4)) - 1,
        ),
      })),
      t.detail,
    ),
  ];
}

export function urgencyStateSummary(
  state: string,
  category: Category,
  surgery: Surgery,
  rows: readonly SurgeryRow[],
): string[] {
  if (rows.length === 0) {
    return [];
  }
  const t = getUrgencyTemplate().summary;
  const period = formatPeriod(surgery.period);
  const current = rows.filter((row) => isCurrent(row, surgery));
  const figures = (role: Role): Item[] =>
    current.flatMap((row) => published(row.name, row.measures[role]?.figure));
  const shares = figures('on_time');
  const volumes = figures('volume');
  const treated = volumes.reduce((sum, item) => sum + item.value, 0);
  return [
    fill(t.published, {
      period,
      release: formatDate(surgery.release),
      state,
      number: String(category.number),
      within: category.within,
      count: formatCount(shares.length),
    }),
    ...rangeSentences(shares, share, t.share),
    ...rangeSentences(figures('median_wait'), days, t.wait),
    ...(volumes.length > 0 ? [fill(t.volume, { period, count: formatSurgeries(treated) })] : []),
    fill(t.withheld, { period, count: formatCount(rows.length - shares.length) }),
  ];
}

export function healthServiceSummary(service: HealthService): string[] {
  const t = getHealthServiceTemplate().summary;
  const latest = service.hospitals
    .flatMap(({ urgent_on_time: u }) =>
      u.period === null || u.release === null ? [] : [{ period: u.period, release: u.release }],
    )
    .sort((a, b) => a.period.localeCompare(b.period))
    .at(-1);
  if (latest === undefined) {
    return [];
  }
  const newest = latest.period;
  const period = formatPeriod(newest);
  const items = service.hospitals.flatMap((member) => {
    const urgent = member.urgent_on_time;
    return urgent.status !== 'stale' && urgent.period === newest
      ? published(member.name, urgent.figure ?? undefined)
      : [];
  });
  const types = service.hospitals
    .map((member) => ({ name: member.name, value: member.surgeries.procedures.count }))
    .filter((item) => item.value > 0)
    .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name, 'en-AU'));
  const [most] = types;
  return [
    fill(t.published, {
      period,
      release: formatDate(latest.release),
      count: formatCount(items.length),
    }),
    ...rangeSentences(items, share, t.share),
    fill(t.withheld, { period, count: formatCount(service.hospitals.length - items.length) }),
    fill(t.reported, { period, count: formatCount(types.length) }),
    ...(most === undefined
      ? []
      : [fill(t.most_types, { figure: formatCount(most.value), name: most.name })]),
  ];
}
