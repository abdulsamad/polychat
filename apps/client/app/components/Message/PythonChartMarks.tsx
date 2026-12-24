import type { PythonChart as PythonChartData } from 'utils';

import { getStepType } from '@/utils/python/chart-format';
import { getRunningTotals } from '@/utils/python/chart-parts';
import { doTouch, plotColor, stepColors, type Box } from '@/utils/python/chart-marks';
import { fitText, measureText } from './PythonChartParts';

/** The marks the chart library has no shape for. */

export const Point = ({ cx, cy, fill }: { cx?: number; cy?: number; fill?: string }) =>
  cx == null || cy == null ? null : <circle cx={cx} cy={cy} r={4} fill={fill} />;

/** One group's counts over another's: a tint with its top drawn, so all of them show. */
export const Step = ({ x = 0, y = 0, width = 0, height = 0, fill = '' }) =>
  height > 0 ? (
    <g>
      <rect x={x} y={y} width={width} height={height} fill={fill} fillOpacity={0.18} />
      <line x1={x} x2={x + width} y1={y} y2={y} stroke={fill} strokeWidth={2.5} />
    </g>
  ) : null;

/** A part of a stacked bar. A gap sets it off from the next, unless that would hide a small one. */
export const Part = ({
  isLying,
  text,
  avoid,
  ink,
  fill,
  ...bar
}: {
  isLying: boolean;
  text?: string;
  avoid: Box[];
  ink: string;
  fill?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}) => {
  const [width, height] = [Math.abs(bar.width ?? 0), Math.abs(bar.height ?? 0)];
  const x = Math.min(bar.x ?? 0, (bar.x ?? 0) + (bar.width ?? 0));
  const y = Math.min(bar.y ?? 0, (bar.y ?? 0) + (bar.height ?? 0));
  const [length, thickness] = isLying ? [width, height] : [height, width];
  const drawn = length >= 4 ? length - 1.5 : Math.max(1, length);
  const inset = (length - drawn) / 2;
  const [middleX, middleY] = [x + width / 2, y + height / 2];
  const size = text ? measureText(text) : 0;
  const box = { x: middleX - size / 2, y: middleY - 7, width: size, height: 13 };
  const isTextIn =
    (isLying ? size + 8 <= drawn && thickness >= 14 : size + 4 <= thickness && drawn >= 16) &&
    !avoid.some((other) => doTouch(box, other));
  return (
    <g>
      <rect
        {...(isLying
          ? { x: x + inset, y, width: drawn, height }
          : { x, y: y + inset, width, height: drawn })}
        fill={fill}
      />
      {text && isTextIn && (
        <text
          x={middleX}
          y={middleY}
          textAnchor="middle"
          dominantBaseline="central"
          style={{ fill: ink }}>
          {text}
        </text>
      )}
    </g>
  );
};

export const Boxes = ({
  rows,
  outliers = [],
  isLying,
  step,
  start,
  toPlace,
}: Pick<PythonChartData, 'rows' | 'outliers'> & {
  isLying: boolean;
  step: number;
  start: number;
  toPlace: (value: number) => number;
}) => {
  const half = Math.min(step * 0.6, 44) / 2;
  const line = (from: number, to: number, fromValue: number, toValue: number, width: number) => {
    const [a, b] = [toPlace(fromValue), toPlace(toValue)];
    const ends = isLying ? { x1: a, x2: b, y1: from, y2: to } : { x1: from, x2: to, y1: a, y2: b };
    return <line {...ends} strokeWidth={width} />;
  };
  return (
    <g stroke={plotColor(0)} aria-hidden="true">
      {rows.map(([, , , ...numbers], row) => {
        const [low, first, median, third, high] = numbers.map(Number);
        const middle = start + (row + 0.5) * step;
        const box = Math.abs(toPlace(third) - toPlace(first));
        const edge = Math.min(toPlace(third), toPlace(first));
        return (
          <g key={row}>
            {line(middle, middle, low, first, 1.5)}
            {line(middle, middle, third, high, 1.5)}
            {line(middle - half / 2, middle + half / 2, low, low, 1.5)}
            {line(middle - half / 2, middle + half / 2, high, high, 1.5)}
            <rect
              {...(isLying
                ? { x: edge, width: box, y: middle - half, height: half * 2 }
                : { y: edge, height: box, x: middle - half, width: half * 2 })}
              rx={3}
              fill={plotColor(0)}
              fillOpacity={0.22}
              strokeWidth={1.5}
            />
            {line(middle - half, middle + half, median, median, 3)}
          </g>
        );
      })}
      {outliers.map(([row, value], key) => {
        const middle = start + (row + 0.5) * step;
        return (
          <circle
            key={key}
            cx={isLying ? toPlace(value) : middle}
            cy={isLying ? middle : toPlace(value)}
            r={2.5}
            fill={plotColor(0)}
            fillOpacity={0.35}
            strokeOpacity={0.7}
          />
        );
      })}
    </g>
  );
};

/** A waterfall's bars, each from where the last one ended, with a thin line between them. */
export const Steps = ({
  chart,
  isLying,
  step,
  start,
  toPlace,
}: {
  chart: PythonChartData;
  isLying: boolean;
  step: number;
  start: number;
  toPlace: (value: number) => number;
}) => {
  const soFar = getRunningTotals(chart.rows, chart.totals);
  const thick = Math.min(step * 0.72, 40);
  return (
    <g aria-hidden="true">
      {soFar.map((value, row) => {
        const type = getStepType(chart, row);
        const from = toPlace(type === 'total' ? 0 : (soFar[row - 1] ?? 0));
        const to = toPlace(value);
        const side = start + (row + 0.5) * step - thick / 2;
        const isHollow = type === 'fall';
        // Half its outline would stand outside the bar.
        const edge = isHollow ? 0.75 : 0;
        const place = Math.min(from, to) + edge;
        const length = Math.max(1.5, Math.abs(to - from) - edge * 2);
        const next = side + thick;
        const until = next + step - thick;
        return (
          <g key={row}>
            <rect
              {...(isLying
                ? { x: place, y: side + edge, width: length, height: thick - edge * 2 }
                : { x: side + edge, y: place, width: thick - edge * 2, height: length })}
              rx={Math.min(3, length / 2)}
              fill={stepColors[type]}
              fillOpacity={isHollow ? 0.18 : 1}
              stroke={isHollow ? stepColors[type] : 'none'}
              strokeWidth={1.5}
            />
            {row < soFar.length - 1 && (
              <line
                {...(isLying
                  ? { x1: to, x2: to, y1: next, y2: until }
                  : { x1: next, x2: until, y1: to, y2: to })}
                className="stroke-muted-foreground"
              />
            )}
          </g>
        );
      })}
    </g>
  );
};

/** The largest first, so a small one is never behind it. */
export const SizedDots = ({
  dots,
}: {
  dots: { x: number; y: number; radius: number; column: number; isEmpty: boolean }[];
}) => (
  <g aria-hidden="true">
    {[...dots]
      .sort((a, b) => b.radius - a.radius)
      .map(({ x, y, radius, column, isEmpty }, at) => (
        <circle
          key={at}
          cx={x}
          cy={y}
          r={radius}
          fill={plotColor(column)}
          fillOpacity={isEmpty ? 0 : 0.45}
          stroke={plotColor(column)}
          strokeWidth={1.25}
        />
      ))}
  </g>
);

/** What the size of a dot stands for, with an example of a large and a small one. */
export const SizeKey = ({
  title,
  examples,
  y,
  width,
}: {
  title: string;
  examples: { text: string; radius: number }[];
  /** The middle of it. */
  y: number;
  width: number;
}) => {
  const getSize = ({ text, radius }: (typeof examples)[number]) =>
    radius * 2 + 6 + measureText(text) + 14;
  const getRoom = (own: typeof examples) => own.reduce((total, one) => total + getSize(one), 0);
  const isTight = measureText(title) + getRoom(examples) + 8 > width;
  const shown = isTight ? examples.slice(-1) : examples;
  const room = getRoom(shown);
  const name = fitText(title, width - room - 8);
  let x = Math.max(0, (width - room - measureText(name) - 10) / 2);
  const start = x;
  x += measureText(name) + 10;
  return (
    <g className="fill-muted-foreground" dominantBaseline="central" aria-hidden="true">
      <text x={start} y={y}>
        {name}
      </text>
      {shown.map((example, at) => {
        const { text, radius } = example;
        const left = x;
        x += getSize(example);
        return (
          <g key={at}>
            <circle
              cx={left + radius}
              cy={y}
              r={radius}
              fill="none"
              className="stroke-muted-foreground"
            />
            <text x={left + radius * 2 + 6} y={y}>
              {text}
            </text>
          </g>
        );
      })}
    </g>
  );
};
