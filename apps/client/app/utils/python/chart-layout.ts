import type { PythonChart } from 'utils';

import {
  areShares,
  createChartFormat,
  createLabelFormat,
  createNameFormats,
  formatShare,
  sum,
} from './chart-format';
import { canWrap, cutEnd, cutText, fitNames } from './chart-labels';
import { doTouch, getGroupColor, plotColor, plotInk, type Box } from './chart-marks';
import {
  cleanSum,
  getFlowDepths,
  getFlowNodes,
  getSlices,
  getTileGroups,
  isLess,
} from './chart-parts';

/*
 * Where the parts of a whole go: a treemap's tiles, a pie's slices and a sankey's flows. Each is an
 * outline with its words, drawn by PythonPartsChart.
 */

export interface Shape {
  outline: string;
  fill: string;
  opacity?: number;
  /** Drawn first, under the others. */
  isUnder?: boolean;
  /** Too thin for a gap beside it. */
  isThin?: boolean;
  about: Box;
  title: string;
  entries: { label: string; value: string }[];
}

export interface Caption {
  x: number;
  /** The baseline of the first line. */
  y: number;
  lines: string[];
  anchor?: 'start' | 'middle' | 'end';
  /** For text on a shape. Text beside one is in the page's color. */
  ink?: string;
  isStrong?: boolean;
}

export interface PartsLayout {
  height: number;
  shapes: Shape[];
  captions: Caption[];
  /** Thin lines from a slice to its name. */
  leaders?: string;
  /** Whether a name was cut, or a name or number left out. */
  hidesText: boolean;
  /** Whether a treemap names its groups by itself, without a key. */
  hasGroupNames?: boolean;
}

type Measure = (text: string) => number;

export const LINE = 14;

const outlineBox = ({ x, y, width, height }: Box) => `M${x} ${y}h${width}v${height}h${-width}Z`;
const inset = ({ x, y, width, height }: Box, by: number, top = by): Box => ({
  x: x + by,
  y: y + top,
  width: Math.max(1, width - by * 2),
  height: Math.max(1, height - by - top),
});

/** One far smaller than the rest could round to 0, which has no shape. */
const SMALLEST = 1e-9;

/** Boxes whose areas follow the numbers, sorted from the largest, each as near a square as it can. */
export const squarify = (numbers: number[], room: Box): Box[] => {
  const whole = sum(numbers);
  const values = numbers.map((value) => Math.max(value / whole, SMALLEST));
  const boxes: Box[] = [];
  let left = { ...room };
  for (let start = 0; start < values.length;) {
    const rest = sum(values.slice(start));
    const isWide = left.width >= left.height;
    const [side, length] = isWide ? [left.height, left.width] : [left.width, left.height];
    const fill = (end: number) => {
      const total = sum(values.slice(start, end));
      const depth = (total / rest) * length;
      const thinnest = (values[end - 1] / total) * side;
      const widest = (values[start] / total) * side;
      return { total, depth, worst: Math.max(widest / depth, depth / thinnest) };
    };
    let end = start + 1;
    while (end < values.length && fill(end + 1).worst <= fill(end).worst) end += 1;
    const { total, depth } = fill(end);
    let along = isWide ? left.y : left.x;
    for (const value of values.slice(start, end)) {
      const size = (value / total) * side;
      boxes.push(
        isWide
          ? { x: left.x, y: along, width: depth, height: size }
          : { x: along, y: left.y, width: size, height: depth }
      );
      along += size;
    }
    left = isWide
      ? { ...left, x: left.x + depth, width: left.width - depth }
      : { ...left, y: left.y + depth, height: left.height - depth };
    start = end;
  }
  return boxes;
};

/** Things one after another without overlap, each as near as it can be to where it belongs. */
export const spread = (items: { want: number; size: number }[], gap: number) => {
  const runs: { from: number; count: number; wants: number; size: number }[] = [];
  const topOf = (run: (typeof runs)[number]) => run.wants / run.count;
  items.forEach(({ want, size }, from) => {
    runs.push({ from, count: 1, wants: want, size: size + gap });
    // Those that would touch move together, each as far from its place as the others.
    for (let last = runs.length - 1; last > 0; last -= 1) {
      const [before, after] = [runs[last - 1], runs[last]];
      if (topOf(before) + before.size <= topOf(after)) break;
      runs.splice(last - 1, 2, {
        from: before.from,
        count: before.count + after.count,
        wants: before.wants + after.wants - before.size * after.count,
        size: before.size + after.size,
      });
    }
  });
  return runs.flatMap((run) => {
    let top = topOf(run);
    return items.slice(run.from, run.from + run.count).map(({ size }) => {
      const own = top;
      top += size + gap;
      return own;
    });
  });
};

/** Written without spaces between words, so a name may break anywhere. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;

const areWords = (words: string[]) =>
  words.every((word) => /^[\p{L}\p{M}]+$/u.test(word) && !UNSPACED.test(word));

/** A word is cut at its end. Longer names mostly differ there, so they lose their middle. */
const cutName = (name: string, fits: (text: string) => boolean) =>
  (areWords([name]) ? cutEnd : cutText)(name, fits);

/** A name in up to `most` lines. A word too long for one is cut, not broken over two. */
const writeName = (name: string, space: number, measure: Measure, most: 1 | 2) => {
  const fits = (text: string) => measure(text) <= space;
  const words = name.split(/\s+/);
  if (words.length <= most && areWords(words) && !words.every(fits)) {
    return words.map((word) => cutEnd(word, fits));
  }
  const isTooLong = name
    .split(/[\s/_-]+/)
    .some((word) => !UNSPACED.test(word) && measure(word) > space);
  return fitNames([name], space, measure, isTooLong ? 1 : most).get(name) ?? [];
};

const HEADER = 18;
const GROUP_GAP = 3;
const MIN_NAMED_TILE = 30;
/** With less room, what is left of a cut name says too little. */
const MIN_CUT_NAME = 44;
/** Of bold text beside the same in the weight it is measured in. */
const BOLD = 1.08;

const layOutTiles = (chart: PythonChart, width: number, measure: Measure): PartsLayout => {
  const { rows, series, text } = chart;
  const isGrouped = text !== undefined;
  const { labels, texts } = createNameFormats(chart);
  const units = createChartFormat(chart);
  const groups = getTileGroups(rows, isGrouped);
  const whole = sum(groups.map(({ total }) => total));
  const writeShare = (value: number) => (areShares(chart) ? '' : formatShare(value, whole));
  const height = Math.round(Math.max(260, Math.min(380, width * 0.55)));
  const room = { x: 0, y: 0, width, height };

  // One that had no room for its header once stays without, or its size would never settle.
  const headers = groups.map(() => isGrouped);
  const getInner = (box: Box, hasHeader: boolean) =>
    isGrouped ? inset(box, GROUP_GAP / 2, hasHeader ? HEADER : GROUP_GAP / 2) : box;
  const areaOf = (box: Box) => box.width * box.height;
  // Names take room from their groups, so those get as much more, or equal tiles would differ.
  const goals = groups.map(({ total }) => Math.max(total / whole, SMALLEST));
  let weights = goals;
  let best = { error: Infinity, boxes: [] as Box[], headers };
  for (let round = 0; round < 24; round += 1) {
    const order = weights.map((_, at) => at).sort((a, b) => weights[b] - weights[a]);
    const placed = squarify(
      order.map((at) => weights[at]),
      room
    );
    const boxes = groups.map((_, at) => placed[order.indexOf(at)]);
    boxes.forEach(({ width, height }, at) => (headers[at] &&= width >= 44 && height >= HEADER * 2));
    const inner = boxes.map((box, at) => areaOf(getInner(box, headers[at])));
    const scale = sum(inner);
    const errors = goals.map((goal, at) => inner[at] / scale / goal);
    const error = Math.max(...errors) / Math.min(...errors);
    if (error < best.error) best = { error, boxes, headers: [...headers] };
    if (!isGrouped || error < 1.01) break;
    const wanted = goals.map((goal, at) => goal * scale + areaOf(boxes[at]) - inner[at]);
    // Later rounds go halfway, since a full step can swap two layouts for good.
    weights = round < 4 ? wanted : wanted.map((want, at) => (want + weights[at]) / 2);
  }

  let hidesText = false;
  let hasGroupNames = isGrouped;
  const captions: Caption[] = [];
  const shapes = groups.flatMap((group, at) => {
    const color = getGroupColor(at, groups.length);
    const box = best.boxes[at];
    const groupName = texts.full(group.name);
    const groupTotal = units.value(cleanSum(group.total));
    const fits = (part: string) => measure(part) * BOLD <= box.width - 4;
    if (best.headers[at]) {
      const both = `${groupName} ${groupTotal}`;
      const line = fits(both) ? both : cutName(groupName, fits);
      captions.push({ x: box.x + GROUP_GAP / 2, y: box.y + 13, lines: [line], isStrong: true });
      hidesText ||= line !== both;
      hasGroupNames &&= line.startsWith(groupName);
    } else if (isGrouped) [hidesText, hasGroupNames] = [true, false];
    const tiles = squarify(
      group.rows.map((row) => Number(rows[row][1])),
      getInner(box, best.headers[at])
    );
    return group.rows.map((row, order): Shape => {
      const tile = inset(
        tiles[order],
        Math.min(0.75, tiles[order].width / 4, tiles[order].height / 4)
      );
      const [name, value] = [labels.full(rows[row][0]), units.value(rows[row][1])];
      const most = Math.floor((tile.height - 5) / LINE);
      const space = tile.width - 8;
      const isWhole = canWrap([name], (part) => measure(part) <= space, Math.min(2, most));
      const canName = isWhole || space >= MIN_CUT_NAME;
      if (tile.width >= MIN_NAMED_TILE && most > 0 && canName) {
        const lines = writeName(name, space, measure, most > 1 ? 2 : 1);
        const hasValue = lines.length < most && measure(value) <= space;
        hidesText ||= !isWhole || !hasValue;
        if (hasValue) lines.push(value);
        captions.push({ x: tile.x + 4, y: tile.y + LINE, lines, ink: plotInk(color) });
      } else hidesText = true;
      const share = writeShare(Number(rows[row][1]));
      const groupShare = writeShare(group.total);
      return {
        outline: outlineBox(tile),
        fill: plotColor(color),
        about: tile,
        title: name,
        entries: [
          ...(isGrouped ? [{ label: text, value: texts.full(group.name) }] : []),
          { label: series[0], value },
          ...(share ? [{ label: 'Share', value: share }] : []),
          ...(isGrouped && group.rows.length > 1
            ? [
                {
                  label: `All of ${groupName}`,
                  value: groupShare ? `${groupTotal} (${groupShare})` : groupTotal,
                },
              ]
            : []),
        ],
      };
    });
  });
  return { height, shapes, captions, hidesText, hasGroupNames };
};

const MAX_LISTED = 6;
const LEADER = 14;
const MIN_PIE = 42;
const MAX_PIE = 104;

const layOutSlices = (chart: PythonChart, width: number, measure: Measure): PartsLayout => {
  const { rows, series } = chart;
  const { labels } = createNameFormats(chart);
  const units = createChartFormat(chart);
  const slices = getSlices(rows);
  const whole = sum(slices.map(({ value }) => value));
  const names = slices.map(({ rows: own, isJoined }) =>
    isJoined ? `Other (${own.length})` : labels.full(rows[own[0]][0])
  );
  const isShares = areShares(chart);
  const writeShare = (value: number) =>
    isShares ? units.value(cleanSum(value)) : formatShare(value, whole);
  // As large as it can be with its names whole beside it, in two lines each.
  let radius = Math.max(MIN_PIE, Math.min(MAX_PIE, width / 2 - 60));
  const getSide = () => width / 2 - radius - LEADER - 4;
  const texts = [...names, ...slices.map(({ value }) => writeShare(value))];
  const areWhole = () => canWrap(texts, (part) => measure(part) <= getSide(), 2);
  while (radius > MIN_PIE && !areWhole()) radius -= 1;
  const side = getSide();

  let turned = 0;
  const parts = slices.map(({ value }, at) => {
    const start = turned;
    turned += value / whole;
    const middle = slices.length === 1 ? Math.PI / 2 : (start + turned) * Math.PI;
    const lines = [...writeName(names[at], side, measure, 2), writeShare(value)];
    return { from: start * 2 * Math.PI, to: turned * 2 * Math.PI, middle, lines };
  });
  const isRight = (part: (typeof parts)[number]) => Math.sin(part.middle) >= 0;
  const sides = [parts.filter(isRight), parts.filter((part) => !isRight(part)).reverse()];
  const tops = sides.map((own) =>
    spread(
      own.map(({ middle, lines }) => ({
        want: -Math.cos(middle) * (radius + 8) - (lines.length * LINE) / 2,
        size: lines.length * LINE,
      })),
      6
    )
  );
  const bottoms = sides.flatMap((own, sideAt) =>
    own.map(({ lines }, order) => tops[sideAt][order] + lines.length * LINE)
  );
  // Names pushed past the pie get their room, or their lines would run across it.
  const [centerX, centerY] = [width / 2, Math.max(radius + 10, 4 - Math.min(...tops.flat()))];
  const height = centerY + Math.max(radius + 10, ...bottoms) + 4;
  const at = (angle: number, away: number) => ({
    x: centerX + Math.sin(angle) * away,
    y: centerY - Math.cos(angle) * away,
  });
  const write = ({ x, y }: { x: number; y: number }) => `${x} ${y}`;

  const captions: Caption[] = [];
  const leaders: string[] = [];
  sides.forEach((own, sideAt) => {
    const sign = sideAt ? -1 : 1;
    own.forEach(({ middle, lines }, order) => {
      const top = centerY + tops[sideAt][order];
      const y = top + (lines.length * LINE) / 2;
      const x = centerX + sign * (radius + LEADER);
      leaders.push(`M${write(at(middle, radius + 2))}L${write(at(middle, radius + 8))}L${x} ${y}`);
      captions.push({
        x: x + sign * 4,
        y: top + 11,
        lines,
        anchor: sideAt ? 'end' : 'start',
      });
    });
  });

  const shapes = parts.map(({ from, to, middle }, order): Shape => {
    const { rows: own, value, isJoined } = slices[order];
    const round = `A${radius} ${radius} 0 0 1`;
    const about = at(middle, radius * 0.6);
    const listed = own.slice(0, own.length > MAX_LISTED ? MAX_LISTED - 1 : MAX_LISTED);
    return {
      // In two arcs, since one that ends about where it starts is not drawn at all.
      outline: `M${centerX} ${centerY}L${write(at(from, radius))}${round} ${write(at((from + to) / 2, radius))}${round} ${write(at(to, radius))}Z`,
      fill: plotColor(order),
      isThin: (to - from) * radius < 5,
      about: { x: about.x - 6, y: about.y - 6, width: 12, height: 12 },
      title: names[order],
      entries: [
        { label: series[0], value: units.value(cleanSum(value)) },
        ...(isShares ? [] : [{ label: 'Share', value: writeShare(value) }]),
        ...(isJoined
          ? listed.map((row) => ({
              label: labels.full(rows[row][0]),
              value: units.value(rows[row][1]),
            }))
          : []),
        ...(isJoined && own.length > listed.length
          ? [{ label: `and ${own.length - listed.length} more`, value: '' }]
          : []),
      ],
    };
  });
  return { height, shapes, captions, leaders: leaders.join(''), hidesText: !areWhole() };
};

const NODE = 10;
const FLOW_HEIGHT = 170;
const MAX_FLOWS_HEIGHT = 800;

/** A bar of a sankey, or a flow's place in a column it only passes. */
interface FlowNode {
  name: string;
  depth: number;
  value: number;
  isPassed: boolean;
  top: number;
  order: number;
}

const layOutFlows = (chart: PythonChart, width: number, measure: Measure): PartsLayout => {
  const { rows, series } = chart;
  const units = createChartFormat(chart);
  const drawn = rows.filter(([, value]) => value);
  const depths = getFlowDepths(drawn) ?? new Map<string, number>();
  const readName = createLabelFormat([...depths.keys()]).full;
  const steps = Math.max(...depths.values()) + 1;
  const sums = getFlowNodes(drawn);
  const bars = new Map(
    [...depths].map(([name, depth]): [string, FlowNode] => {
      const { into, out } = sums.get(name)!;
      const value = Math.max(into, out);
      return [name, { name, depth, value, isPassed: false, top: 0, order: 0 }];
    })
  );
  // A flow that skips a step gets a place there, or it would run through the bars.
  const flows = drawn.map(([from, amount, to]) => {
    const [source, end, value] = [bars.get(`${from}`)!, bars.get(`${to}`)!, Number(amount)];
    const passed = Array.from({ length: end.depth - source.depth - 1 }, (_, at): FlowNode => {
      const depth = source.depth + at + 1;
      return { name: '', depth, value, isPassed: true, top: 0, order: 0 };
    });
    return { source, end, value, path: [source, ...passed, end] };
  });
  const links = flows.flatMap((flow) =>
    flow.path.slice(1).map((to, at) => ({ flow, from: flow.path[at], to, start: 0, end: 0 }))
  );
  const nodes = [...bars.values(), ...flows.flatMap(({ path }) => path.slice(1, -1))];

  // The last names stand beside no flows, so they take only the room they need.
  const lastTexts = nodes
    .filter(({ depth }) => depth === steps - 1)
    .flatMap(({ name, value }) => [readName(name), units.value(value)]);
  const mostLast = Math.max(width / steps, width * 0.28);
  const lastWidth = Math.min(mostLast, Math.max(...lastTexts.map(measure)) + 8);
  const stepWidth = (width - lastWidth) / (steps - 1);
  const getSpace = ({ depth }: FlowNode) => (depth < steps - 1 ? stepWidth : mostLast) - 6;
  const columns = Array.from({ length: steps }, (_, depth) =>
    nodes.filter((node) => node.depth === depth)
  );
  const place = (column: FlowNode[]) =>
    column.forEach((node, at) => (node.order = at / column.length));
  columns.forEach(place);
  // Each name goes near those it trades with, so fewer flows cross.
  const average = (node: FlowNode, side: 'from' | 'to') => {
    const other = side === 'from' ? 'to' : 'from';
    const own = links.filter((link) => link[other] === node);
    const weight = sum(own.map(({ flow }) => flow.value));
    return weight
      ? sum(own.map((link) => link[side].order * (link.flow.value / weight)))
      : node.order;
  };
  for (let round = 0; round < 6; round += 1) {
    const side = round % 2 ? 'to' : 'from';
    for (const column of round % 2 ? [...columns].reverse() : columns) {
      const wants = new Map(column.map((node) => [node, average(node, side)]));
      column.sort((a, b) => wants.get(a)! - wants.get(b)! || b.value - a.value);
      place(column);
    }
  }

  const scale =
    FLOW_HEIGHT / Math.max(...columns.map((column) => sum(column.map((node) => node.value))));
  const heightOf = ({ value }: FlowNode) => Math.max(1.5, value * scale);
  const write = (isShort: boolean) =>
    new Map(
      nodes.map((node) => {
        if (node.isPassed) return [node, []];
        const space = getSpace(node);
        const amount = units.value(node.value);
        const lines = writeName(readName(node.name), space, measure, isShort ? 1 : 2);
        return [node, isShort || measure(amount) > space ? lines : [...lines, amount]];
      })
    );
  const gap = 8;
  let words = write(false);
  const roomAbove = (node: FlowNode) => (node.isPassed ? 0 : words.get(node)!.length * LINE + 4);
  const sizeOf = (node: FlowNode) => roomAbove(node) + heightOf(node);
  const measureHeight = () =>
    Math.max(...columns.map((column) => sum(column.map((node) => sizeOf(node) + gap))));
  if (measureHeight() > MAX_FLOWS_HEIGHT) words = write(true);
  let height = measureHeight();

  columns.forEach((column, depth) => {
    const sizes = column.map(sizeOf);
    let next = (height - sum(sizes) - gap * (column.length - 1)) / 2;
    const items = column.map((node, at) => {
      const own = links.filter(({ to }) => to === node);
      const weight = sum(own.map(({ flow }) => flow.value));
      const middle = sum(
        own.map(({ from, flow }) => (from.top + heightOf(from) / 2) * (flow.value / weight))
      );
      const centered = next;
      next += sizes[at] + gap;
      return {
        want: depth ? middle - heightOf(node) / 2 - roomAbove(node) : centered,
        size: sizes[at],
      };
    });
    const tops = spread(items, gap);
    column.forEach((node, at) => (node.top = tops[at] + roomAbove(node)));
  });
  const above = Math.min(...nodes.map((node) => node.top - roomAbove(node)));
  for (const node of nodes) node.top -= above;
  height = Math.ceil(Math.max(...nodes.map((node) => node.top + heightOf(node)))) + 4;

  for (const node of nodes) {
    let [out, into] = [node.top, node.top];
    const leaving = links.filter(({ from }) => from === node);
    for (const link of leaving.sort((a, b) => a.to.top - b.to.top)) {
      link.start = out;
      out += link.flow.value * scale;
    }
    const coming = links.filter(({ to }) => to === node);
    for (const link of coming.sort((a, b) => a.from.top - b.from.top)) {
      link.end = into;
      into += link.flow.value * scale;
    }
  }

  const drawFlow = (flow: (typeof flows)[number]): Shape => {
    const { source, end, value } = flow;
    const thick = Math.max(1, value * scale);
    const curves = links
      .filter((link) => link.flow === flow)
      .map(({ from, to, start, end }) => ({
        x1: from.depth * stepWidth + NODE,
        x2: to.depth * stepWidth,
        y1: start,
        y2: end,
      }));
    const there = curves.map(({ x1, x2, y1, y2 }) => {
      const middle = (x1 + x2) / 2;
      return `L${x1} ${y1}C${middle} ${y1} ${middle} ${y2} ${x2} ${y2}`;
    });
    const back = [...curves].reverse().map(({ x1, x2, y1, y2 }) => {
      const middle = (x1 + x2) / 2;
      return `L${x2} ${y2 + thick}C${middle} ${y2 + thick} ${middle} ${y1 + thick} ${x1} ${y1 + thick}`;
    });
    const { x1, x2, y1, y2 } = curves[Math.floor(curves.length / 2)];
    return {
      outline: `M${there.join('').slice(1)}${back.join('')}Z`,
      fill: plotColor(0),
      opacity: 0.3,
      isUnder: true,
      about: { x: (x1 + x2) / 2 - 4, y: (y1 + y2) / 2, width: 8, height: thick },
      title: `${readName(source.name)} to ${readName(end.name)}`,
      entries: [
        { label: series[0], value: units.value(value) },
        ...(isLess(value, source.value)
          ? [
              {
                label: `Share of ${readName(source.name)}`,
                value: formatShare(value, source.value),
              },
            ]
          : []),
      ],
    };
  };
  const drawBar = (node: FlowNode): Shape => {
    const { into, out } = sums.get(node.name)!;
    const box = { x: node.depth * stepWidth, y: node.top, width: NODE, height: heightOf(node) };
    const isUneven = into > 0 && out > 0 && (isLess(into, out) || isLess(out, into));
    return {
      outline: outlineBox(box),
      fill: plotColor(0),
      about: box,
      title: readName(node.name),
      entries: !isUneven
        ? [{ label: series[0], value: units.value(node.value) }]
        : [
            { label: 'Comes in', value: units.value(into) },
            { label: 'Goes out', value: units.value(out) },
            {
              label: into > out ? 'Ends here' : 'Starts here',
              value: units.value(cleanSum(Math.abs(into - out), Math.max(into, out))),
            },
          ],
    };
  };
  const ordered = columns.flat().filter(({ isPassed }) => !isPassed);
  const getPlace = (node: FlowNode, lines = words.get(node)!): Box => ({
    x: node.depth * stepWidth,
    y: node.top - roomAbove(node),
    width: Math.max(...lines.map(measure)),
    height: sizeOf(node),
  });
  // A cut name may run on over the flows where no other name stands.
  let hidesText = false;
  for (const node of ordered) {
    const lines = words.get(node)!;
    const amount = lines.at(-1) === units.value(node.value) ? lines.slice(-1) : [];
    const most = lines.length - amount.length;
    const isCut = (own: string[]) => own.slice(0, most).some((line) => line.includes('...'));
    const longer = [
      ...writeName(readName(node.name), stepWidth * 2 - 12, measure, most > 1 ? 2 : 1),
      ...amount,
    ];
    const longerPlace = getPlace(node, longer);
    const isClear =
      longerPlace.x + longerPlace.width <= width &&
      ordered.every((other) => other === node || !doTouch(longerPlace, getPlace(other)));
    if (isCut(lines) && isClear) words.set(node, longer);
    hidesText ||= isCut(words.get(node)!) || !amount.length;
  }
  return {
    height,
    shapes: ordered.flatMap((node) => [
      drawBar(node),
      ...links
        .filter(({ from }) => from === node)
        .sort((a, b) => a.start - b.start)
        .map(({ flow }) => drawFlow(flow)),
    ]),
    captions: ordered.map((node) => ({
      x: node.depth * stepWidth,
      y: node.top - roomAbove(node) + 11,
      lines: words.get(node)!,
    })),
    hidesText,
  };
};

export const layOutParts = (chart: PythonChart, width: number, measure: Measure) =>
  (chart.kind === 'treemap' ? layOutTiles : chart.kind === 'pie' ? layOutSlices : layOutFlows)(
    chart,
    width,
    measure
  );
