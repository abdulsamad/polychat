import { countOf } from '@/utils/data-check/describe';
import type { DateSpan } from './fixed';

export { countOf };

export interface Difference {
  /** `stop`: the report can't run on this. `warn`: it can, and may be wrong. */
  level: 'stop' | 'warn' | 'note';
  title: string;
  detail?: string;
  /** The lines beside the first file it is about: a column, or "file:table:column" by place. */
  about?: string[];
  /** Only likely, from what is in a cell. Python says for sure once it has run. */
  isGuess?: boolean;
}

const create =
  (level: Difference['level']) =>
  (title: string, detail?: string, about?: string[]): Difference => ({
    level,
    title,
    ...(detail && { detail }),
    ...(about && { about }),
  });
export const stop = create('stop');
export const warn = create('warn');
export const note = create('note');

const levels = ['stop', 'warn', 'note'];
export const sortDifferences = <T extends Difference>(differences: readonly T[]) =>
  [...differences].sort((a, b) => levels.indexOf(a.level) - levels.indexOf(b.level));

export const list = new Intl.ListFormat('en', { type: 'conjunction' });
export const MAX_NAMED = 5;
export const listNames = (names: readonly string[]) =>
  list.format([
    ...names.slice(0, MAX_NAMED).map((name) => `"${name}"`),
    ...(names.length > MAX_NAMED ? [`${names.length - MAX_NAMED} more`] : []),
  ]);
export const listSteps = (places: readonly number[]) =>
  `${places.length === 1 ? 'step' : 'steps'} ${list.format(places.map((at) => String(at + 1)))}`;

const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });
export const formatDay = (time: number) => day.format(time);
export const formatSpan = ({ from, to }: DateSpan) =>
  from === to ? formatDay(from) : `${formatDay(from)} to ${formatDay(to)}`;

/** Two decimals at most, and more only for what they would round to nothing. */
export const formatNumber = (value: number, isExact = Math.abs(value) < 1000) =>
  value.toLocaleString(undefined, {
    maximumFractionDigits: isExact ? 2 : 0,
    ...(value && Math.abs(value) < 0.1 && { maximumSignificantDigits: 2 }),
  });

/** The same for two headings that differ in letter case, spaces or signs only. */
export const foldName = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** From 0 to 1, by the pairs of letters two names share. */
export const getLikeness = (a: string, b: string) => {
  const [one, other] = [foldName(a), foldName(b)];
  if (!one || !other) return 0;
  if (one === other) return 1;
  const pairs = (text: string) =>
    Array.from({ length: text.length - 1 }, (_, at) => text.slice(at, at + 2));
  const left = pairs(other);
  const total = one.length + other.length - 2;
  const shared = pairs(one).filter((pair) => {
    const at = left.indexOf(pair);
    if (at >= 0) left.splice(at, 1);
    return at >= 0;
  }).length;
  const isPart =
    Math.min(one.length, other.length) >= 3 && (one.includes(other) || other.includes(one));
  return Math.max(isPart ? 0.7 : 0, total ? (2 * shared) / total : 0);
};
