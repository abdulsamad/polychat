import { useContext, useId, useMemo } from 'react';
import type { PythonChart } from 'utils';

import {
  createCellFormat,
  createChartFormat,
  createLabelFormat,
  isNumber,
  nameAxis,
} from '@/utils/python/chart-format';
import { fitNames } from '@/utils/python/chart-labels';
import { getHeatColor, getHeatScale, getNotes } from '@/utils/python/chart-marks';
import { fitText, getWidest, measureText, Name, Notes } from './PythonChartParts';
import {
  DrawsForFileContext,
  FileTips,
  stepThrough,
  TipCard,
  useDrawingProps,
  usePointing,
  type Mark,
} from './PythonChartPointer';

/** Of the chart's width, for the names of its rows. */
const MAX_NAMES_SHARE = 0.4;
const MAX_COLUMN_NAME = 120;
const MAX_CELL_WIDTH = 88;
const LINE = 16;
const SCALE_WIDTH = 160;

const PythonHeatmap = ({ chart, width }: { chart: PythonChart; width: number }) => {
  const { series, rows, title, unit } = chart;
  const gradientId = useId();
  const drawsForFile = useContext(DrawsForFileContext);
  const drawingProps = useDrawingProps(`${title || 'Chart'}, heatmap`);

  const scale = useMemo(() => getHeatScale({ series, rows }), [series, rows]);
  const units = createChartFormat(chart);
  const down = createLabelFormat(rows.map(([label]) => label));
  const across = createLabelFormat(series);

  const cellHeight = rows.length > 16 ? 22 : 30;
  const rowNames = rows.map(([label]) => down.short(label));
  const fittedRows = fitNames(
    rowNames,
    width * MAX_NAMES_SHARE - 8,
    measureText,
    cellHeight < 28 ? 1 : 2
  );
  const rowLabels = rowNames.map((name) => fittedRows.get(name) ?? [name]);
  const columnNames = series.map(across.short);
  const fittedColumns = fitNames(columnNames, MAX_COLUMN_NAME, measureText, 1);
  const columnLabels = columnNames.map((name) => fittedColumns.get(name)?.[0] ?? name);
  const columnTitle = nameAxis(chart, chart.xTitle);
  const rowTitle = nameAxis(chart, chart.yTitle || (chart.x === 'index' ? '' : chart.x));
  const labelWidth = Math.min(
    getWidest([...rowLabels.flat(), rowTitle]),
    width * MAX_NAMES_SHARE - 8
  );
  const left = labelWidth + 8;
  const widest = getWidest(columnLabels);
  const roughCell = Math.min(MAX_CELL_WIDTH, (width - left) / series.length);
  const isFlat = widest + 6 <= roughCell;
  /** Short names such as hours stay level with some left out; longer ones all show, turned. */
  const isThinned = !isFlat && widest <= 40 && series.length > 12;
  const angle = isFlat || isThinned ? 0 : roughCell >= 26 ? 45 : 90;
  const turn = (angle * Math.PI) / 180;
  const overhang =
    angle === 45 ? Math.max(0, measureText(columnLabels.at(-1) ?? '') * Math.cos(turn) - 8) : 0;
  const cell = Math.max(1, Math.min(MAX_CELL_WIDTH, (width - left - overhang) / series.length));
  const every = Math.ceil((isThinned ? widest + 8 : angle === 90 ? 14 : 0) / cell) || 1;
  const columnRoom = angle ? widest * Math.sin(turn) + 12 : LINE + 2;

  const top = (columnTitle ? LINE : 0) + Math.max(columnRoom, rowTitle ? LINE : 0);
  const bottom = top + rows.length * cellHeight;
  const plotWidth = cell * series.length;

  const values = useMemo(() => {
    const cells = rows.map(([, ...values]) => values);
    const format = createCellFormat(cells.flat().filter(isNumber), scale.isCorrelation, unit);
    const texts = cells.map((row) =>
      row.map((value) => (isNumber(value) ? (format?.(value) ?? '') : '-'))
    );
    return { texts, widest: format ? getWidest(texts.flat()) : Infinity };
  }, [rows, scale, unit]);
  const hasTexts = values.widest + 4 <= cell;

  const cells = useMemo(
    () =>
      rows.map(([, ...cells], row) =>
        cells.map((value, column) => {
          const color =
            typeof value === 'number' ? getHeatColor(scale.at(value)) : { fill: 'none', ink: '' };
          const x = left + column * cell;
          const y = top + row * cellHeight;
          return (
            <g key={`${row}-${column}`}>
              <rect
                x={x + 1}
                y={y + 1}
                width={Math.max(0.5, cell - 2)}
                height={cellHeight - 2}
                rx={2}
                style={{ fill: color.fill }}
                className={color.ink ? undefined : 'stroke-border'}
              />
              {hasTexts && (
                <text
                  x={x + cell / 2}
                  y={y + cellHeight / 2}
                  textAnchor="middle"
                  dominantBaseline="central"
                  className={color.ink ? undefined : 'fill-muted-foreground'}
                  style={color.ink ? { fill: color.ink } : undefined}>
                  {values.texts[row][column]}
                </text>
              )}
            </g>
          );
        })
      ),
    [rows, scale, left, top, cell, cellHeight, hasTexts, values]
  );

  const columns = series.length;
  const { ref, active, handlers } = usePointing({
    count: rows.length * columns,
    find: (x, y) => {
      const column = Math.floor((x - left) / cell);
      const row = Math.floor((y - top) / cellHeight);
      const isInside = column >= 0 && column < columns && row >= 0 && row < rows.length;
      return isInside ? row * columns + column : undefined;
    },
    step: (key, from) => {
      const at = Math.max(0, from);
      const [row, column] = [Math.floor(at / columns), at % columns];
      const isDown = key === 'ArrowUp' || key === 'ArrowDown';
      const next = isDown
        ? stepThrough(key, row, rows.length)
        : stepThrough(key, from < 0 ? -1 : column, columns);
      if (next === undefined) return undefined;
      return isDown ? next * columns + column : row * columns + next;
    },
  });
  const getMark = (at: number): Mark => {
    const [row, column] = [Math.floor(at / columns), at % columns];
    const value = rows[row][column + 1];
    return {
      title: `${down.full(rows[row][0])}, ${across.full(series[column])}`,
      entries: [{ label: 'Value', value: isNumber(value) ? units.value(value) : 'No value' }],
      about: {
        x: left + column * cell,
        y: top + row * cellHeight,
        width: cell,
        height: cellHeight,
      },
    };
  };
  const pointed = active === undefined ? undefined : getMark(active);
  const legendWidth = Math.min(SCALE_WIDTH, width - left);
  const ends = [scale.min, scale.max];
  const writeEnd =
    getWidest(ends.map(units.value)) <= legendWidth * 0.4 ? units.value : units.labels(ends);
  const middle = scale.isDiverging ? 0 : undefined;
  const isGapBeside = width - left - legendWidth > 90;
  const gap = isGapBeside
    ? { x: left + legendWidth + 16, y: bottom + 11 }
    : { x: left, y: bottom + 44 };
  const height = (scale.hasGaps ? gap.y + 13 : 0) > bottom + 44 ? gap.y + 18 : bottom + 44;

  return (
    <>
      <div ref={ref} className="relative w-full text-xs" {...handlers}>
        <svg
          width={width}
          height={height}
          {...drawingProps}
          className="block rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
          fontSize={12}>
          <g className="fill-muted-foreground">
            {columnTitle && (
              <text x={left} y={12}>
                {fitText(columnTitle, width - left)}
              </text>
            )}
            {rowTitle && (
              <text x={0} y={top - 6}>
                {fitText(rowTitle, labelWidth)}
              </text>
            )}
            {columnLabels.map((label, at) => {
              if (at % every) return null;
              const x = left + (at + 0.5) * cell;
              const y = top - 6;
              return angle ? (
                <text
                  key={at}
                  x={x}
                  y={y}
                  dominantBaseline="central"
                  transform={`rotate(-${angle} ${x} ${y})`}>
                  {label}
                </text>
              ) : (
                <text key={at} x={x} y={y} textAnchor="middle">
                  {label}
                </text>
              );
            })}
            {rowLabels.map((lines, at) => (
              <Name
                key={at}
                x={left - 8}
                y={top + (at + 0.5) * cellHeight}
                lines={lines}
                isBeside
              />
            ))}
          </g>
          {cells}
          {pointed && (
            <rect
              {...pointed.about}
              rx={3}
              fill="none"
              strokeWidth={2}
              className="stroke-foreground"
              data-pointer="true"
            />
          )}
          <defs>
            <linearGradient id={gradientId}>
              {Array.from({ length: 9 }, (_, at) => {
                const position = scale.isDiverging ? at / 4 - 1 : at / 8;
                return (
                  <stop
                    key={at}
                    offset={`${(at / 8) * 100}%`}
                    style={{ stopColor: getHeatColor(position).fill }}
                  />
                );
              })}
            </linearGradient>
          </defs>
          <g className="fill-muted-foreground">
            <rect
              x={left}
              y={bottom + 12}
              width={legendWidth}
              height={8}
              rx={2}
              fill={`url(#${gradientId})`}
            />
            <text x={left} y={bottom + 34}>
              {writeEnd(scale.min)}
            </text>
            {middle !== undefined && (
              <text x={left + legendWidth / 2} y={bottom + 34} textAnchor="middle">
                {writeEnd(middle)}
              </text>
            )}
            <text x={left + legendWidth} y={bottom + 34} textAnchor="end">
              {units.title(writeEnd(scale.max))}
            </text>
            {scale.hasGaps && (
              <>
                <rect
                  x={gap.x}
                  y={gap.y}
                  width={10}
                  height={10}
                  rx={2}
                  fill="none"
                  className="stroke-border"
                />
                <text x={gap.x + 15} y={gap.y + 9}>
                  No value
                </text>
              </>
            )}
          </g>
        </svg>
        {pointed && <TipCard {...pointed} bounds={{ x: 0, y: 0, width, height }} />}
        {drawsForFile && (
          <FileTips
            count={rows.length * columns}
            size={{ width, height }}
            shape="cell"
            getMark={getMark}
          />
        )}
      </div>
      <Notes
        notes={getNotes(chart, {
          hidesNames:
            every > 1 && !across.isDates && series.some((name) => Number.isNaN(Number(name))),
        })}
      />
    </>
  );
};

export default PythonHeatmap;
