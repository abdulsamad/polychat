import type { PythonChart } from 'utils';

import { downloadBlob } from '@/utils';
import { csvCell } from '@/utils/csv';
import { getChartTable, nameWithUnit } from './chart-format';
import { cutText, wrapText } from './chart-labels';
import { getKeyLine, getLegend } from './chart-marks';

/** Loaded when someone saves a chart. */

const SVG = 'http://www.w3.org/2000/svg';
const PADDING = 16;
const TITLE_LINE = 20;
const LEGEND_LINE = 20;
const NOTE_LINE = 17;
const MIN_IMAGE_WIDTH = 1_200;
const MAX_IMAGE_SIDE = 8_192;
/** An image can't load the app's own font. */
const FONT = 'ui-sans-serif, system-ui, sans-serif';
const TITLE_FONT = `600 15px ${FONT}`;
const TEXT_FONT = `12px ${FONT}`;

/** What classes and theme tokens give the marks, which the saved copy has no stylesheet for. */
const STYLES = [
  'fill',
  'fill-opacity',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-dasharray',
  'stroke-linejoin',
  'opacity',
  'visibility',
  'font-size',
  'font-weight',
  'text-anchor',
  'dominant-baseline',
  'paint-order',
  'stop-color',
];

const copyDrawing = (svg: SVGSVGElement) => {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  const originals = [svg, ...svg.querySelectorAll('*')];
  const copies = [copy, ...copy.querySelectorAll('*')];
  originals.forEach((original, at) => {
    const element = copies[at] as SVGElement;
    const style = getComputedStyle(original);
    element.removeAttribute('class');
    element.setAttribute(
      'style',
      STYLES.map((name) => `${name}:${style.getPropertyValue(name)}`).join(';')
    );
  });
  // What shows only while someone points at the chart.
  originals.forEach((original, at) => {
    if (original.matches('[data-pointer]')) {
      copies[at].remove();
    }
  });
  return copy;
};

const createElement = (
  name: string,
  attributes: Record<string, string | number>,
  text?: string
) => {
  const element = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, `${value}`);
  if (text !== undefined) element.textContent = text;
  return element;
};

const createRuler = () => {
  const context = document.createElement('canvas').getContext('2d');
  return (text: string, font: string) => {
    if (!context) return text.length * 8;
    context.font = font;
    return context.measureText(text).width;
  };
};

/** The chart with its title, legend and notes, in the theme it is shown in. */
const composeImage = (chart: PythonChart, plot: HTMLElement) => {
  const drawing = plot.querySelector('svg');
  if (!drawing) throw new Error('There is no chart to save');
  const figure = plot.closest('figure') ?? plot;
  const { color, backgroundColor } = getComputedStyle(figure);
  const { width, height } = drawing.getBoundingClientRect();
  const measure = createRuler();
  const image = createElement('svg', { xmlns: SVG, 'font-family': FONT });
  let y = PADDING;

  for (const line of chart.title
    ? wrapText(chart.title, (text) => measure(text, TITLE_FONT) <= width)
    : []) {
    image.append(
      createElement(
        'text',
        { x: PADDING, y: y + 14, fill: color, 'font-size': 15, 'font-weight': 600 },
        line
      )
    );
    y += TITLE_LINE;
  }
  if (chart.title) y += 8;

  const copy = copyDrawing(drawing);
  copy.setAttribute('x', `${PADDING}`);
  copy.setAttribute('y', `${y}`);
  copy.setAttribute('width', `${width}`);
  copy.setAttribute('height', `${height}`);
  image.append(copy);
  y += height + 8;

  let x = PADDING;
  // A treemap that names its groups is shown without one.
  const legend = plot.querySelector('[data-chart-key]') ? getLegend(chart) : [];
  for (const { label, color: token, mark } of legend) {
    const text = cutText(label, (part) => measure(part, TEXT_FONT) <= width - 20);
    const entryWidth = measure(text, TEXT_FONT) + 34;
    if (x > PADDING && x + entryWidth - 16 > PADDING + width) {
      x = PADDING;
      y += LEGEND_LINE;
    }
    const fill = getComputedStyle(figure).getPropertyValue(token.slice(4, -1));
    const line = getKeyLine(mark);
    image.append(
      line
        ? createElement('line', {
            x1: x - 2 + line.from,
            x2: x + 14,
            y1: y + 9,
            y2: y + 9,
            stroke: fill,
            'stroke-width': line.width,
            'stroke-dasharray': line.dash,
            'stroke-linecap': line.cap,
          })
        : createElement('rect', {
            x,
            y: y + 4,
            width: 10,
            height: 10,
            rx: 2,
            fill,
            'fill-opacity': mark === 'range' ? 0.3 : mark === 'hollow' ? 0.18 : 1,
            stroke: mark === 'hollow' ? fill : 'none',
            'stroke-width': 1.5,
          }),
      createElement('text', { x: x + 18, y: y + 13, fill: color, 'font-size': 12 }, text)
    );
    x += entryWidth;
  }
  if (legend.length) y += LEGEND_LINE;

  // As shown under the chart: some depend on how it is drawn.
  const notes = plot.querySelectorAll<HTMLElement>('[data-chart-note]');
  for (const note of notes) {
    const lines = wrapText(note.textContent ?? '', (line) => measure(line, TEXT_FONT) <= width);
    for (const line of lines) {
      const fill = getComputedStyle(note).color;
      image.append(createElement('text', { x: PADDING, y: y + 13, fill, 'font-size': 12 }, line));
      y += NOTE_LINE;
    }
  }
  if (notes.length) y += 6;

  const size = { width: Math.ceil(width + PADDING * 2), height: Math.ceil(y + PADDING - 8) };
  image.setAttribute('width', `${size.width}`);
  image.setAttribute('height', `${size.height}`);
  return { ...size, backgroundColor, markup: new XMLSerializer().serializeToString(image) };
};

const getFileName = ({ title }: PythonChart, extension: string) => {
  const name = Array.from(title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-'))
    .slice(0, 60)
    .join('')
    .replace(/^-+|-+$/g, '');
  return `${name || 'chart'}.${extension}`;
};

export const createChartImage = async (chart: PythonChart, plot: HTMLElement) => {
  const { width, height, backgroundColor, markup } = composeImage(chart, plot);
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
  await image.decode();
  const scale = Math.min(
    Math.max(2, MIN_IMAGE_WIDTH / width),
    MAX_IMAGE_SIDE / Math.max(width, height)
  );
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas is not available');
  context.fillStyle = backgroundColor;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('The image could not be made'))),
      'image/png'
    )
  );
};

export const createChartCsv = (chart: PythonChart) => {
  const { rawHead, rows } = getChartTable(chart);
  const { kind, targets = [] } = chart;
  const unit = kind === 'stacked100' ? '%' : chart.unit;
  // A target has a column of its own, the same in every row.
  const table = [
    [...rawHead, ...targets.map(({ label }) => nameWithUnit(label, unit))],
    ...rows.map((row) => [...row, ...targets.map(({ value }) => value)]),
  ];
  // Excel reads a file as UTF-8 only when it starts with this mark.
  return `\ufeff${table.map((row) => row.map(csvCell).join(',')).join('\r\n')}`;
};

export const saveChartImage = async (chart: PythonChart, plot: HTMLElement) =>
  downloadBlob(await createChartImage(chart, plot), getFileName(chart, 'png'));

export const saveChartCsv = (chart: PythonChart) =>
  downloadBlob(
    new Blob([createChartCsv(chart)], { type: 'text/csv;charset=utf-8' }),
    getFileName(chart, 'csv')
  );
