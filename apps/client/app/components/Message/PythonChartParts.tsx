import type { ReactNode } from 'react';
import { DefaultZIndexes, ZIndexLayer } from 'recharts';

import { cn } from '@/utils';
import { cutText } from '@/utils/python/chart-labels';
import { getKeyLine, type Box, type LegendEntry } from '@/utils/python/chart-marks';

/** What the charts Python makes share. Their text is part of the drawing, so an image has it too. */

let ruler: CanvasRenderingContext2D | null | undefined;
export const measureText = (text: string) => {
  ruler ??= document.createElement('canvas').getContext('2d');
  if (ruler) ruler.font = `12px ${getComputedStyle(document.body).fontFamily}`;
  return ruler?.measureText(text).width ?? text.length * 8;
};
export const getWidest = (labels: string[]) =>
  Math.ceil(labels.reduce((widest, label) => Math.max(widest, measureText(label)), 0));

export const fitText = (text: string, width: number) =>
  cutText(text, (part) => measureText(part) <= width);

/** The card's color around text that crosses marks, so it stays readable. */
export const halo = {
  stroke: 'hsl(var(--card))',
  strokeWidth: 4,
  strokeLinejoin: 'round',
  paintOrder: 'stroke',
} as const;

/** Over the bars and lines, which the chart library draws on layers of their own. */
export const OnTop = ({ children }: { children: ReactNode }) => (
  <ZIndexLayer zIndex={DefaultZIndexes.label}>{children}</ZIndexLayer>
);

export const TITLE_ROOM = 18;
export const TARGET_ROOM = 15;
export const NAME_LINE = 14;

/** A name in the lines it was fitted to, under its mark or beside it. */
export const Name = ({
  x = 0,
  y = 0,
  lines,
  isBeside,
}: {
  x?: number;
  y?: number;
  lines: string[];
  isBeside: boolean;
}) => (
  <text textAnchor={isBeside ? 'end' : 'middle'} className="fill-muted-foreground">
    {lines.map((line, at) => (
      <tspan
        key={at}
        x={x}
        y={y + (isBeside ? at - (lines.length - 1) / 2 + 0.3 : at + 0.8) * NAME_LINE}>
        {line}
      </tspan>
    ))}
  </text>
);

/** The title of the axis on the left goes above it, where it can be read without turning. */
export const AxisTitles = ({
  left,
  right,
  bottom,
  plot,
  width,
  height,
}: {
  left?: string;
  /** Of a second scale. It goes under the left one when there is no room beside it. */
  right?: { text: string; isBelow: boolean };
  bottom?: string;
  plot: Box;
  width: number;
  height: number;
}) => (
  <g className="fill-muted-foreground" aria-hidden="true">
    {left && (
      <text x={0} y={12}>
        {fitText(left, width)}
      </text>
    )}
    {right && (
      <text x={width} y={right.isBelow ? 12 + TITLE_ROOM : 12} textAnchor="end">
        {fitText(right.text, width)}
      </text>
    )}
    {bottom && (
      <text x={plot.x + plot.width / 2} y={height - 4} textAnchor="middle">
        {fitText(bottom, plot.width)}
      </text>
    )}
  </g>
);

export interface TargetLine {
  /** Where the line is, across or down. */
  at: number;
  text: string;
  label: Box;
}

export const TargetLines = ({
  lines,
  isAcross,
  plot,
}: {
  lines: TargetLine[];
  /** Whether the values run from left to right. */
  isAcross: boolean;
  plot: Box;
}) => (
  <g aria-hidden="true">
    {lines.map(({ at, label }, key) => (
      <line
        key={key}
        {...(isAcross
          ? { x1: at, x2: at, y1: label.y + 1, y2: plot.y + plot.height }
          : { x1: plot.x, x2: plot.x + plot.width, y1: at, y2: at })}
        className="stroke-foreground"
        strokeWidth={1.5}
        strokeDasharray="6 4"
      />
    ))}
    {lines.map(({ text, label }, key) => (
      <text key={key} x={label.x} y={label.y + 11} className="fill-foreground" {...halo}>
        {text}
      </text>
    ))}
  </g>
);

export const Legend = ({ entries }: { entries: LegendEntry[] }) =>
  entries.length > 0 && (
    <ul
      data-chart-key=""
      className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-foreground/85">
      {entries.map(({ label, color, mark }, at) => {
        const line = getKeyLine(mark);
        return (
          <li key={at} className="flex min-w-0 items-center gap-1.5 [overflow-wrap:anywhere]">
            <svg
              aria-hidden="true"
              width={16}
              height={10}
              className={cn('shrink-0', mark === 'hollow' && 'overflow-visible')}>
              {line ? (
                <line
                  x1={line.from}
                  x2={16}
                  y1={5}
                  y2={5}
                  stroke={color}
                  strokeWidth={line.width}
                  strokeDasharray={line.dash}
                  strokeLinecap={line.cap}
                />
              ) : (
                <rect
                  x={3}
                  width={10}
                  height={10}
                  rx={2}
                  fill={color}
                  fillOpacity={mark === 'range' ? 0.3 : mark === 'hollow' ? 0.18 : 1}
                  stroke={mark === 'hollow' ? color : undefined}
                  strokeWidth={1.5}
                />
              )}
            </svg>
            {label}
          </li>
        );
      })}
    </ul>
  );

/** An image of the chart takes these along by their attribute. */
export const Notes = ({ notes }: { notes: string[] }) =>
  notes.map((note) => (
    <p key={note} data-chart-note="" className="text-xs text-muted-foreground">
      {note}
    </p>
  ));
