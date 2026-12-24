import type { PythonChart } from 'utils';

/*
 * What a chart's rows come to: sums, groups and steps. The schema that checks rows from outside
 * uses it too, so nothing here may depend on them being right.
 */

type Rows = PythonChart['rows'];

const toNumber = (value: unknown) => (typeof value === 'number' ? value : 0);

/** Without what sums leave in the last digits, such as 0.30000000000000004. */
export const cleanSum = (value: number, largest = value) => {
  const digits = 14 - Math.floor(Math.log10(Math.abs(largest)));
  return digits < 0 || digits > 100 ? value : Number(value.toFixed(digits));
};

/** What a waterfall's rows come to, each with those before it. */
export const getRunningTotals = (rows: Rows, totals: readonly number[] = []) => {
  let soFar = 0;
  let largest = 0;
  return rows.map(([, own], at) => {
    const value = toNumber(own);
    largest = Math.max(largest, Math.abs(soFar), Math.abs(value));
    soFar = totals.includes(at) ? value : cleanSum(soFar + value, largest);
    return soFar;
  });
};

/**
 * How many steps from the left each of a sankey's names stands: one after the last that flows into
 * it. Nothing when the flows go round in a loop.
 */
export const getFlowDepths = (rows: Rows) => {
  const names = [...new Set(rows.flatMap(([from, , to]) => [`${from}`, `${to}`]))];
  const depths = new Map(names.map((name) => [name, 0]));
  for (let round = 0; round <= names.length; round += 1) {
    let hasMoved = false;
    for (const [from, , to] of rows) {
      const depth = depths.get(`${from}`)! + 1;
      if (depth <= depths.get(`${to}`)!) continue;
      depths.set(`${to}`, depth);
      hasMoved = true;
    }
    if (!hasMoved) return depths;
  }
  return undefined;
};

/** Without what sums leave in the last digits. */
export const isLess = (a: number, b: number) => b - a > Math.abs(b) * 1e-9;

/** What comes into each of a sankey's names and goes out of it. */
export const getFlowNodes = (rows: Rows) => {
  const nodes = new Map<string, { into: number; out: number }>();
  const find = (name: string) => {
    const node = nodes.get(name) ?? { into: 0, out: 0 };
    nodes.set(name, node);
    return node;
  };
  for (const [from, value, to] of rows) {
    if (!toNumber(value)) continue;
    find(`${from}`).out += toNumber(value);
    find(`${to}`).into += toNumber(value);
  }
  return nodes;
};

/** A treemap's groups, the largest first, with the places of their rows in the same order. */
export const getTileGroups = (rows: Rows, hasGroups: boolean) => {
  const groups = new Map<string, { name: string; total: number; rows: number[] }>();
  rows.forEach(([, value, text], at) => {
    if (!toNumber(value)) return;
    const name = hasGroups ? `${text}` : '';
    const group = groups.get(name) ?? { name, total: 0, rows: [] };
    group.total += toNumber(value);
    group.rows.push(at);
    groups.set(name, group);
  });
  for (const group of groups.values()) {
    group.rows.sort((a, b) => toNumber(rows[b][1]) - toNumber(rows[a][1]));
  }
  return [...groups.values()].sort((a, b) => b.total - a.total);
};

/** A pie takes this many slices, and the smallest of the rest are one called Other. */
export const MAX_SLICES = 6;
const isOther = (label: unknown) => /^others?$/i.test(`${label}`.trim());

export const getSlices = (rows: Rows) => {
  const value = (at: number) => toNumber(rows[at][1]);
  const drawn = rows
    .map((_, at) => at)
    .filter((at) => value(at) > 0)
    .sort(
      (a, b) => Number(isOther(rows[a][0])) - Number(isOther(rows[b][0])) || value(b) - value(a)
    );
  const room = drawn.length > MAX_SLICES ? MAX_SLICES - 1 : MAX_SLICES;
  const isJoined = (at: number, place: number) => place >= room || isOther(rows[at][0]);
  const joined = drawn.filter(isJoined);
  // One alone keeps its name.
  if (joined.length < 2)
    return drawn.map((at) => ({ rows: [at], value: value(at), isJoined: false }));
  return [
    ...drawn
      .filter((at) => !joined.includes(at))
      .map((at) => ({ rows: [at], value: value(at), isJoined: false })),
    { rows: joined, value: joined.reduce((total, at) => total + value(at), 0), isJoined: true },
  ];
};
