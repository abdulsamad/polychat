import type { Box } from './chart-marks';

/**
 * Where each mark of a chart answers in an exported file, which has no script to find the nearest
 * one. Together these areas give the same answers as pointing at the chart in the app.
 */

export type HitShape = 'band' | 'line' | 'point' | 'shape' | 'cell';

export interface HitMark {
  about: Box;
  outline?: string;
  /** Drawn below the others. */
  isUnder?: boolean;
}

export interface Hit {
  /** Of the mark this belongs to. */
  at: number;
  path: string;
}

type Point = [x: number, y: number];

/** How far from a dot it still answers, which a finger needs. */
const DOT_REACH = 24;
/** How far a chart answers before its first bar or point. */
const BEFORE_FIRST = 8;
const CORNERS = 16;

const write = (value: number) => String(Math.round(value * 10) / 10);
const toBox = (left: number, top: number, right: number, bottom: number) =>
  `M${write(left)} ${write(top)}H${write(right)}V${write(bottom)}H${write(left)}Z`;

/** What is left of an area on one side of a line: where across * x + down * y is at most `most`. */
const cut = (area: Point[], across: number, down: number, most: number) =>
  area.flatMap((point, at): Point[] => {
    const next = area[(at + 1) % area.length];
    const [here, there] = [point, next].map(([x, y]) => across * x + down * y - most);
    const share = here / (here - there);
    return [
      ...(here <= 0 ? [point] : []),
      ...(here < 0 !== there < 0 && here !== there
        ? [
            [
              point[0] + (next[0] - point[0]) * share,
              point[1] + (next[1] - point[1]) * share,
            ] as Point,
          ]
        : []),
    ];
  });

/** Every dot gets the room around it that is nearer to it than to another, and itself whole. */
const getDotHits = (marks: HitMark[]): Hit[] => {
  const dots = marks.map(({ about, outline }, at) => ({
    at,
    x: about.x + about.width / 2,
    y: about.y + about.height / 2,
    // Only a dot whose size says something counts as more than a point.
    radius: outline ? about.width / 2 : 0,
  }));
  return dots
    .flatMap((dot) => {
      const reach = dot.radius + DOT_REACH;
      let area = Array.from({ length: CORNERS }, (_, corner): Point => {
        const angle = (corner / CORNERS) * Math.PI * 2;
        return [dot.x + Math.cos(angle) * reach, dot.y + Math.sin(angle) * reach];
      });
      for (const other of dots) {
        const [across, down] = [other.x - dot.x, other.y - dot.y];
        if (!across && !down) {
          // Of dots in one place the first answers, or the smallest, as in the app.
          if (other.radius < dot.radius || (other.radius === dot.radius && other.at < dot.at)) {
            return [];
          }
          continue;
        }
        const most =
          (other.x ** 2 -
            dot.x ** 2 +
            other.y ** 2 -
            dot.y ** 2 +
            dot.radius ** 2 -
            other.radius ** 2) /
          2;
        area = cut(area, across, down, most);
      }
      const { x, y, radius } = dot;
      const arc = `a${write(radius)} ${write(radius)} 0 1 1`;
      const itself =
        radius &&
        `M${write(x - radius)} ${write(y)}${arc} ${write(radius * 2)} 0${arc} ${write(-radius * 2)} 0Z`;
      const around =
        area.length > 2 ? `M${area.map((point) => point.map(write).join(' ')).join('L')}Z` : '';
      return [{ at: dot.at, path: around + (itself || ''), radius }];
    })
    .sort((a, b) => b.radius - a.radius)
    .map(({ at, path }) => ({ at, path }));
};

/** In the order they are laid over each other. */
export const getHits = (
  marks: HitMark[],
  size: { width: number; height: number },
  shape: HitShape,
  /** Whether bars stand, so each answers over the chart's whole height. */
  isStanding: boolean
): Hit[] => {
  if (shape === 'point') return getDotHits(marks);
  if (shape === 'shape') {
    return marks
      .map(({ outline = '', isUnder }, at) => ({ at, path: outline, isUnder }))
      .sort((a, b) => Number(b.isUnder ?? false) - Number(a.isUnder ?? false))
      .map(({ at, path }) => ({ at, path }));
  }
  if (shape === 'line') {
    const places = marks.map(({ about }, at) => ({ at, x: about.x })).sort((a, b) => a.x - b.x);
    return places.map(({ at, x }, order) => {
      const [before, after] = [places[order - 1], places[order + 1]];
      return {
        at,
        path: toBox(
          before ? (before.x + x) / 2 : x - BEFORE_FIRST,
          0,
          after ? (x + after.x) / 2 : size.width,
          size.height
        ),
      };
    });
  }
  return marks.map(({ about: { x, y, width, height } }, at) => {
    if (shape === 'cell') return { at, path: toBox(x, y, x + width, y + height) };
    if (!isStanding) return { at, path: toBox(0, y, size.width, y + height) };
    const from = at ? x : x - BEFORE_FIRST;
    const to = at < marks.length - 1 ? x + width : size.width;
    return { at, path: toBox(from, 0, to, size.height) };
  });
};
