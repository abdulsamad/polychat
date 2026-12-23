import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  getNiceTickValues,
  Line,
  LineChart,
  Scatter,
  ScatterChart,
  XAxis,
  YAxis,
} from 'recharts';
import type { PythonChart as PythonChartData } from 'utils';

import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart';
import { createLabelFormat, formatTick, formatValue } from '@/utils/python/chart-format';

/** Dots mark each value while there is room for them; past this they merge into the line. */
const MAX_DOTS = 40;
/** Named bars lie down when their labels would not fit side by side. */
const MAX_LYING_BARS = 40;
const LABEL_CHARS_ACROSS = 34;
/** The most of a label an axis shows, below the chart and beside it. */
const MAX_LABEL = 16;
const MAX_SIDE_LABEL = 22;
/** Overlapping fills turn muddy, so past this an area chart shows its lines alone. */
const MAX_FILLED_AREAS = 2;

/** Bars and areas are read from zero. Lines and dots may start higher, or small changes go flat. */
const getValueTicks = (kind: PythonChartData['kind'], rows: PythonChartData['rows']) => {
  const values = rows.flatMap(([, ...rest]) => rest.filter((value) => typeof value === 'number'));
  const min = values.reduce((a, b) => Math.min(a, b), Infinity);
  const max = values.reduce((a, b) => Math.max(a, b), -Infinity);
  if (!values.length) return [0, 1];
  const isFarFromZero = min * max > 0 && max - min < Math.max(Math.abs(min), Math.abs(max)) / 4;
  return getNiceTickValues(
    (kind === 'line' || kind === 'scatter') && isFarFromZero && min !== max
      ? [min, max]
      : [Math.min(0, min), Math.max(0, max)],
    5
  );
};

let ruler: CanvasRenderingContext2D | null | undefined;
/** Room for axis labels. Recharts' own "auto" can miss its first measure and cut them off. */
const getAxisWidth = (labels: string[]) => {
  ruler ??= document.createElement('canvas').getContext('2d');
  if (ruler) ruler.font = `12px ${getComputedStyle(document.body).fontFamily}`;
  const widths = labels.map((label) => ruler?.measureText(label).width ?? label.length * 8);
  return Math.ceil(Math.max(...widths)) + 20;
};

/** A dot with room around it for a fingertip. */
const Point = ({ cx, cy, fill }: { cx?: number; cy?: number; fill?: string }) => (
  <g>
    <circle cx={cx} cy={cy} r={14} fill="transparent" />
    <circle cx={cx} cy={cy} r={4} fill={fill} />
  </g>
);

/** The plot of a chart Python made. Loaded on its own, since Recharts is large. */
const PythonChart = ({ kind, title, x, series, rows }: PythonChartData) => {
  // Series get keys of the app's own: their names come from the data and would end up in CSS.
  const keys = series.map((_, at) => `s${at}`);
  const config: ChartConfig = Object.fromEntries(
    series.map((name, at) => [keys[at], { label: name, color: `var(--plot-${at + 1})` }])
  );
  const labels = rows.map(([label]) => label);
  const labelFormat = createLabelFormat(labels);
  // Placed by their number, rows without one have no place; the table still lists them.
  const isScaleAcross =
    kind === 'scatter' ||
    (kind !== 'bar' &&
      labels.some((label) => label !== null) &&
      labels.every((label) => label === null || typeof label === 'number'));
  const drawn = isScaleAcross ? rows.filter(([label]) => label !== null) : rows;
  const data = drawn.map(([label, ...values]) => ({
    label: label ?? '',
    ...Object.fromEntries(values.map((value, at) => [keys[at], value])),
  }));
  // Dates and numbers read left to right, and an axis can skip some of them; names it can't.
  const liesDown =
    kind === 'bar' &&
    rows.length <= MAX_LYING_BARS &&
    !labelFormat.isDates &&
    labels.some((label) => typeof label === 'string') &&
    labels.reduce<number>((total, label) => total + Math.min(MAX_LABEL, `${label}`.length), 0) >
      LABEL_CHARS_ACROSS;
  const formatLabel = labelFormat.short(liesDown ? MAX_SIDE_LABEL : MAX_LABEL);

  const labelAxis = {
    dataKey: 'label',
    tickLine: false,
    axisLine: false,
    tickFormatter: formatLabel,
  };
  const ticks = getValueTicks(kind, drawn);
  const measure = kind === 'scatter' && series.length === 1 ? series[0] : undefined;
  const valueAxis = {
    ticks,
    domain: [ticks[0], ticks[ticks.length - 1]],
    interval: 0,
    type: 'number' as const,
    tickLine: false,
    axisLine: false,
    tickFormatter: formatTick,
  };
  const axes = liesDown ? (
    <>
      <CartesianGrid horizontal={false} />
      <XAxis {...valueAxis} />
      <YAxis
        {...labelAxis}
        type="category"
        width={getAxisWidth(labels.map(formatLabel))}
        interval={0}
      />
    </>
  ) : (
    <>
      <CartesianGrid vertical={false} />
      <XAxis
        {...labelAxis}
        type={isScaleAcross ? 'number' : 'category'}
        domain={isScaleAcross ? ['dataMin', 'dataMax'] : undefined}
        allowDecimals={!labels.every((label) => label === null || Number.isInteger(label))}
        name={x}
        tickMargin={8}
        minTickGap={16}
        // What two plain number axes measure can't be guessed from their ticks.
        height={kind === 'scatter' ? 48 : undefined}
        label={
          kind === 'scatter'
            ? { value: x, position: 'insideBottom', offset: 4, className: 'fill-muted-foreground' }
            : undefined
        }
      />
      <YAxis
        {...valueAxis}
        name={measure ?? 'value'}
        width={getAxisWidth(ticks.map(formatTick)) + (measure ? 20 : 0)}
        label={
          measure
            ? {
                value: measure,
                angle: -90,
                position: 'insideLeft',
                className: 'fill-muted-foreground',
                style: { textAnchor: 'middle' },
              }
            : undefined
        }
      />
    </>
  );
  const extras = (
    <>
      <ChartTooltip
        cursor={kind === 'scatter' ? false : undefined}
        // Points answer to a hovering mouse only, so without one they take a tap.
        trigger={
          kind === 'scatter' && window.matchMedia('(hover: none)').matches ? 'click' : 'hover'
        }
        content={
          <ChartTooltipContent
            hideLabel={kind === 'scatter'}
            labelFormatter={(_, payload) => labelFormat.full(payload[0]?.payload?.label)}
            formatValue={(value, { dataKey }) =>
              dataKey === 'label' ? labelFormat.full(value) : formatValue(value)
            }
          />
        }
      />
      {series.length > 1 && (
        <ChartLegend content={<ChartLegendContent className="flex-wrap gap-y-1" />} />
      )}
    </>
  );
  const shared = {
    'aria-label': `${title || 'Chart'}, ${kind} chart. Use the arrow keys to read its values.`,
    data,
    margin: { top: 8, right: 12, bottom: 0, left: 0 },
  };
  // Growing in would be decoration on data, and would run again whenever the chat is opened.
  const still = { isAnimationActive: false };
  const color = (key: string) => `var(--color-${key})`;

  return (
    <ChartContainer
      config={config}
      // A tap puts focus on the group of marks; the chart itself keeps its focus ring.
      className="aspect-auto w-full [&_g]:outline-none!"
      style={{
        height: liesDown ? Math.max(160, rows.length * (series.length * 14 + 12) + 56) : 256,
      }}>
      {kind === 'bar' ? (
        <BarChart {...shared} layout={liesDown ? 'vertical' : 'horizontal'} barGap={2}>
          {axes}
          {extras}
          {keys.map((key) => (
            <Bar
              key={key}
              dataKey={key}
              fill={color(key)}
              radius={liesDown ? [0, 4, 4, 0] : [4, 4, 0, 0]}
              maxBarSize={36}
              {...still}
            />
          ))}
        </BarChart>
      ) : kind === 'line' ? (
        <LineChart {...shared}>
          {axes}
          {extras}
          {keys.map((key) => (
            <Line
              key={key}
              dataKey={key}
              stroke={color(key)}
              strokeWidth={2}
              dot={rows.length <= MAX_DOTS && { r: 3, fill: color(key) }}
              {...still}
            />
          ))}
        </LineChart>
      ) : kind === 'area' ? (
        <AreaChart {...shared}>
          {axes}
          {extras}
          {keys.map((key) => (
            <Area
              key={key}
              dataKey={key}
              stroke={color(key)}
              strokeWidth={2}
              fill={color(key)}
              fillOpacity={series.length > MAX_FILLED_AREAS ? 0 : 0.15}
              {...still}
            />
          ))}
        </AreaChart>
      ) : (
        <ScatterChart {...shared}>
          {axes}
          {extras}
          {keys.map((key, at) => (
            <Scatter
              key={key}
              name={series[at]}
              dataKey={key}
              fill={color(key)}
              shape={<Point />}
              {...still}
            />
          ))}
        </ScatterChart>
      )}
    </ChartContainer>
  );
};

export default PythonChart;
