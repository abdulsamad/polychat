import { getDateSpan } from './compare';
import { findFixedDates, type DateSpan } from './fixed';
import type { FileFacts } from './tables';
import type { ExpectedFile, ExpectedTable } from './schema';
import { foldName, formatSpan, getLikeness, note, warn, type Difference } from './words';

/*
 * Which chosen file takes the place of which first one. Files with the same columns, such as this
 * month and the last, can only be told apart by their dates.
 */

export interface Chosen {
  name: string;
  facts: Pick<FileFacts, 'type' | 'tables' | 'hash'>;
}

const getNames = (tables: readonly ExpectedTable[]) =>
  new Set(tables.flatMap(({ columns }) => columns.map(({ name }) => foldName(name))));

const compareNames = (a: ReadonlySet<string>, b: ReadonlySet<string>) => {
  const all = new Set([...a, ...b]).size;
  return all ? [...a].filter((name) => b.has(name)).length / all : 0;
};

/** The dates a file covers, or the ones in its name if it has none. */
const findSpan = (name: string, tables: readonly ExpectedTable[]): DateSpan | undefined => {
  const inside = getDateSpan(tables);
  if (inside) return inside;
  const [date] = findFixedDates(JSON.stringify(name.replace(/\.\w+$/, '').replace(/_/g, ' ')));
  return date?.period;
};
const isLater = (a: DateSpan, b: DateSpan) => a.to - b.to || a.from - b.from;

const WEEK = 7 * 86_400_000;
/** Two exports of one month rarely start and end on the same day. */
const isSamePeriod = (a: DateSpan, b: DateSpan) => {
  const near = Math.min(WEEK - 1, Math.min(a.to - a.from, b.to - b.from) / 4);
  return Math.abs(a.from - b.from) <= near && Math.abs(a.to - b.to) <= near;
};

/** The first files with the same columns, in groups of two or more, the newest first in each. */
const groupAlike = (expected: readonly ExpectedFile[]) => {
  const left = new Set(expected.keys());
  const groups: { at: number; span?: DateSpan }[][] = [];
  for (const at of expected.keys()) {
    if (!left.has(at)) continue;
    const names = getNames(expected[at].tables);
    const alike = [...left].filter(
      (other) =>
        expected[other].type === expected[at].type &&
        names.size > 0 &&
        compareNames(names, getNames(expected[other].tables)) > 0.8
    );
    alike.forEach((other) => left.delete(other));
    if (alike.length > 1)
      groups.push(
        alike.map((other) => ({
          at: other,
          span: findSpan(expected[other].name, expected[other].tables),
        }))
      );
  }
  return groups.flatMap((group) => {
    if (!group.every(({ span }) => span)) return [];
    group.sort((a, b) => isLater(b.span!, a.span!) || a.at - b.at);
    const isInOrder = group.slice(1).every(({ span }, at) => !isSamePeriod(span!, group[at].span!));
    return isInOrder ? [group] : [];
  });
};

/** For each first file, which of the chosen ones goes in its place. */
export const matchFiles = (
  expected: readonly ExpectedFile[],
  chosen: readonly Chosen[]
): (number | undefined)[] => {
  const scores = expected
    .flatMap((file, at) =>
      chosen.map(({ name, facts }, place) => ({
        at,
        place,
        score:
          (facts.type === file.type ? 10 : 0) +
          5 * compareNames(getNames(file.tables), getNames(facts.tables)) +
          getLikeness(file.name.replace(/\.\w+$/, ''), name.replace(/\.\w+$/, '')),
      }))
    )
    .sort((a, b) => b.score - a.score || a.at - b.at || a.place - b.place);
  const matched: (number | undefined)[] = expected.map(() => undefined);
  const taken = new Set<number>();
  for (const { at, place } of scores) {
    if (matched[at] !== undefined || taken.has(place)) continue;
    matched[at] = place;
    taken.add(place);
  }
  for (const group of groupAlike(expected)) {
    const files = group.flatMap(({ at }) => (matched[at] === undefined ? [] : [matched[at]]));
    const spans = new Map(
      files.map((place) => [place, findSpan(chosen[place].name, chosen[place].facts.tables)])
    );
    if (![...spans.values()].every(Boolean)) continue;
    files.sort((a, b) => isLater(spans.get(b)!, spans.get(a)!));
    group.forEach(({ at }, place) => {
      matched[at] = files[place];
    });
  }
  return matched;
};

/** What to call each place when names don't tell them apart. */
export const nameRoles = (expected: readonly ExpectedFile[]): (string | undefined)[] => {
  const roles: (string | undefined)[] = expected.map(() => undefined);
  for (const group of groupAlike(expected))
    group.forEach(({ at }, place) => {
      const isLast = place === group.length - 1;
      roles[at] =
        place && !isLast ? `Newest file but ${place}` : isLast ? 'Oldest file' : 'Newest file';
    });
  return roles;
};

/** What only shows once every place has its file. */
export const compareSet = (
  expected: readonly ExpectedFile[],
  chosen: readonly Chosen[],
  changesEachTime = false
): Difference[] => {
  if (chosen.every(({ facts: { hash } }, at) => hash && hash === expected[at].hash))
    return [
      note(
        expected.length === 1
          ? 'This is the file the report was made with'
          : 'These are the files the report was made with',
        changesEachTime
          ? 'The results still change with every run.'
          : 'You will get the same results as before.'
      ),
    ];
  const twins = chosen.flatMap(({ name, facts: { hash } }, at) => {
    const twin = chosen.findIndex((other) => hash && other.facts.hash === hash);
    if (twin < 0 || twin === at || expected[at].hash === expected[twin].hash) return [];
    return [
      warn(
        `${name} is in two places`,
        'The report compares two different files, so choose another for one of them.'
      ),
    ];
  });
  const swapped = groupAlike(expected).flatMap((group) =>
    group.slice(1).flatMap(({ at }, place) => {
      const files = [chosen[group[place].at], chosen[at]];
      const [newer, older] = files.map(({ name, facts }) => findSpan(name, facts.tables));
      if (!newer || !older || isLater(newer, older) >= 0) return [];
      return [
        warn(
          'These two files look swapped',
          `${files[0].name} covers ${formatSpan(newer)}, and ${files[1].name} covers ${formatSpan(older)}. The newer one goes first here, so change both.`
        ),
      ];
    })
  );
  return [...twins, ...swapped];
};
