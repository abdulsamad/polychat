import type { PythonChart } from 'utils';

import { getChartName } from '@/utils/python/chart-format';
import { layOutParts, LINE } from '@/utils/python/chart-layout';
import { getLegend, getNotes } from '@/utils/python/chart-marks';
import { Legend, measureText, Notes } from './PythonChartParts';
import { Pointable } from './PythonChartPointer';

/** How far from a thin flow it still answers, which a finger needs. */
const REACH = 12;

let tester: CanvasRenderingContext2D | null | undefined;
const isIn = (outline: string, x: number, y: number, reach = 0) => {
  tester ??= document.createElement('canvas').getContext('2d');
  if (!tester) return false;
  const path = new Path2D(outline);
  tester.lineWidth = reach * 2;
  return reach ? tester.isPointInStroke(path, x, y) : tester.isPointInPath(path, x, y);
};

/** A treemap, a pie or a sankey: outlines with their words, as `layOutParts` places them. */
const PythonPartsChart = ({ chart, width }: { chart: PythonChart; width: number }) => {
  const { kind, title } = chart;
  const { height, shapes, captions, leaders, hidesText, hasGroupNames } = layOutParts(
    chart,
    width,
    measureText
  );
  const under = shapes.filter(({ isUnder }) => isUnder);
  const over = shapes.filter(({ isUnder }) => !isUnder);
  const find = (x: number, y: number) => {
    const shape =
      [...over, ...under].find(({ outline }) => isIn(outline, x, y)) ??
      [...over, ...under].find(({ outline }) => isIn(outline, x, y, REACH));
    return shape && shapes.indexOf(shape);
  };
  return (
    <>
      <Pointable
        count={shapes.length}
        size={{ width, height }}
        cursor="shape"
        isBeside={false}
        find={find}
        getMark={(at) => shapes[at]}>
        <svg
          width={width}
          height={height}
          role="application"
          tabIndex={0}
          aria-label={`${title || 'Chart'}, ${getChartName(chart).toLowerCase()}. Use the arrow keys to read its values.`}
          className="block rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
          fontSize={12}>
          {[...under, ...over].map(({ outline, fill, opacity, isThin }, at) => (
            <path
              key={at}
              d={outline}
              fill={fill}
              fillOpacity={opacity}
              className={kind === 'pie' && shapes.length > 1 && !isThin ? 'stroke-card' : undefined}
              strokeWidth={2}
              strokeLinejoin="round"
            />
          ))}
          {leaders && <path d={leaders} fill="none" className="stroke-muted-foreground" />}
          {captions.map(({ x, y, lines, anchor, ink, isStrong }, at) => (
            <text
              key={at}
              textAnchor={anchor}
              fontWeight={isStrong ? 600 : undefined}
              className={ink ? undefined : 'fill-foreground'}
              style={ink ? { fill: ink } : undefined}>
              {lines.map((line, row) => (
                <tspan key={row} x={x} y={y + row * LINE}>
                  {line}
                </tspan>
              ))}
            </text>
          ))}
        </svg>
      </Pointable>
      <Legend entries={hasGroupNames ? [] : getLegend(chart)} />
      <Notes notes={getNotes(chart, { hidesText })} />
    </>
  );
};

export default PythonPartsChart;
