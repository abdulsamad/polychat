// Draws a chart from show_chart's data as a picture for a Word or PDF file. It runs in the sandbox
// after worker.js, as text, so it can't share the app's own chart code. It looks like that in the
// light theme, and covers only the kinds in PICTURE_KINDS (documents.py), which need little of it.

const PLOT_COLORS = ['#6353da', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17'];
const STRONG = 'hsl(219 38% 15%)';
const SOFT = 'hsl(220 15% 42%)';
const GRID = 'hsl(218 25% 86%)';
const FONT = 'ui-sans-serif, system-ui, sans-serif';
const TEXT_FONT = `13px ${FONT}`;
const TITLE_FONT = `600 17px ${FONT}`;
/** Sharp in print when 6 inches wide, where its text is about 8 points tall. */
const IMAGE_SCALE = 2.5;
const IMAGE_WIDTH = 720;
const IMAGE_EDGE = 12;
const TEXT_LINE = 17;
const PLOT_HEIGHT = 280;
/** Standing bars only lie down for their names while there are this few. */
const MAX_LYING_HEIGHT = 900;
/** 9 inches when 6 wide, as a page of Word has. More would also be too big for a phone's canvas. */
const MAX_HEIGHT = 1080;

const isNumber = (value) => typeof value === 'number';
/** Without what sums leave in the last digits, such as 0.30000000000000004. */
const clean = (value) => (Number.isInteger(value) ? value : Number(value.toPrecision(12)));
const sumUp = (values) => values.reduce((total, value) => total + (value ?? 0), 0);

/** Round numbers that cover the extent, about five of them. */
const getTicks = ([min, max], isWhole) => {
  if (!(max - min > Math.max(Math.abs(min), Math.abs(max), 1e-290) * 1e-12)) return [min];
  const power = 10 ** Math.floor(Math.log10(max - min));
  const steps = [0.1, 0.2, 0.25, 0.5, 1, 2, 2.5].map((digit) => digit * power);
  const step =
    steps.find((size) => (!isWhole || size % 1 === 0) && (max - min) / size <= 6) ?? power * 5;
  const first = Math.floor(min / step + 1e-9);
  const last = Math.ceil(max / step - 1e-9);
  return Array.from({ length: last - first + 1 }, (_, at) =>
    Number(((first + at) * step).toPrecision(15))
  );
};

/**
 * As few digits as still tell the numbers apart. A `label` is rounded, and shortened like a tick
 * when it is large: 12.5K. A `full` one is rounded less and never shortened.
 */
const createNumberFormat = (
  values,
  { style = 'tick', isMoney = false, canShorten = style !== 'full' } = {}
) => {
  const isLarge = canShorten && values.some((value) => Math.abs(value) >= 10_000);
  const hasCents = isMoney && !isLarge && !values.every(Number.isInteger);
  const isTick = style === 'tick';
  const count = new Set(values.map(clean)).size;
  const most = isLarge || style === 'full' ? 1 : 0;
  const create = (options, notation = isLarge ? 'compact' : 'standard') =>
    new Intl.NumberFormat(undefined, { notation, ...options });
  for (let more = 0; ; more += 1) {
    if (style === 'label' && isLarge && more === 2) {
      return createNumberFormat(values, { style, isMoney, canShorten: false });
    }
    const digits = { maximumSignificantDigits: more + (isTick ? 1 : 3) };
    const [exact, extreme] = [create(digits), create(digits, 'scientific')];
    const [cents, usual, large] = [
      [2, 2],
      [0, 2],
      [0, most],
    ].map(([least, usual]) =>
      create({ minimumFractionDigits: least, maximumFractionDigits: usual + more })
    );
    const write = (value) => {
      const size = Math.abs(value);
      if (size >= 1e15 || (size > 0 && size < 1e-6)) return extreme.format(value);
      if (isTick || (size < 1 && !(hasCents && size >= 0.01))) return exact.format(value);
      return (hasCents ? cents : size < 100 ? usual : large).format(clean(value));
    };
    const isTrue = isTick
      ? values.every((value) => Number(value.toPrecision(more + 1)) === value)
      : new Set(values.map(write)).size === count;
    if (isTrue || more === 14) return write;
  }
};

const spaceWords = (text) =>
  ` ${text.replace(/[^\p{L}\p{N}\p{S}%‰]+/gu, ' ').trim()} `.toLowerCase();

const createUnit = (unit = '') => {
  const [, money, scale = ''] =
    /^([A-Z]{0,3}\p{Sc})\s?([kKbB]|[mM]{1,2}|[mbt]n)?$/u.exec(unit) ?? [];
  const isShort = money !== undefined || /^[%‰°]/.test(unit);
  return {
    format: (values, style = 'tick') => {
      // So 99.999% never reads as all of it.
      const isAlmostAll = unit.startsWith('%') && values.some((value) => value > 99 && value < 100);
      const write = createNumberFormat(isAlmostAll ? [...values, 100] : values, {
        style,
        isMoney: money !== undefined && !scale,
        canShorten: !scale && style !== 'full',
      });
      if (money === undefined) return (value) => `${write(value)}${isShort ? unit : ''}`;
      return (value) => `${value < 0 ? '-' : ''}${money}${write(Math.abs(value))}${scale}`;
    },
    /** A longer unit doesn't fit beside each number. */
    title: (name = '') =>
      isShort || !unit || spaceWords(name).includes(spaceWords(unit))
        ? name
        : name
          ? `${name} (${unit})`
          : unit,
  };
};

const createDateFormat = (labels) => {
  // Not every such text is one: 4000-10 can be an account.
  const isDay = (label) =>
    typeof label === 'string' &&
    /^((19|20)\d\d-\d\d|\d{4}-\d\d-\d\d)$/.test(label) &&
    !Number.isNaN(Date.parse(label));
  // Such as 2009-10 and 2010-11, for years that run over two.
  const isYearPair = (label) => (Number(label.slice(0, 4)) + 1) % 100 === Number(label.slice(5));
  if (!labels.every(isDay) || labels.every(isYearPair)) return undefined;
  const isMonths =
    labels.every((label) => label.length === 7 || label.endsWith('-01')) &&
    new Set(labels).size === labels.length;
  const isOneYear = new Set(labels.map((label) => label.slice(0, 4))).size === 1;
  const format = new Intl.DateTimeFormat(undefined, {
    timeZone: 'UTC',
    month: 'short',
    ...(isMonths ? {} : { day: 'numeric' }),
    ...(isMonths || !isOneYear ? { year: 'numeric' } : {}),
  });
  return (label) => format.format(new Date(label));
};

const createPen = (canvas) => {
  const context = canvas.getContext('2d');
  const measure = (text, font = TEXT_FONT) => {
    context.font = font;
    return context.measureText(text).width;
  };
  /** Without its middle, since the end of a name often tells it from the next. */
  const cut = (text, room, font) => {
    const letters = Array.from(text);
    for (let kept = letters.length; kept > 1; kept -= 1) {
      const start = Math.ceil(kept / 2);
      const shown =
        kept === letters.length
          ? text
          : `${letters.slice(0, start).join('')}\u2026${letters.slice(letters.length - (kept - start)).join('')}`;
      if (measure(shown, font) <= room) return shown;
    }
    return letters[0] ?? '';
  };
  const wrap = (text, room, most = Infinity, font = TEXT_FONT) => {
    const lines = [];
    for (const word of text.split(/\s+/).filter(Boolean)) {
      const joined = `${lines.at(-1)} ${word}`;
      if (lines.length && (lines.length === most || measure(joined, font) <= room)) {
        lines[lines.length - 1] = joined;
      } else lines.push(word);
    }
    return lines.map((line) => cut(line, room, font));
  };
  const write = (text, x, y, { align = 'left', color = SOFT, font = TEXT_FONT, halo } = {}) => {
    context.font = font;
    context.textAlign = align;
    if (halo) {
      Object.assign(context, { strokeStyle: '#fff', lineWidth: 4, lineJoin: 'round' });
      context.strokeText(text, x, y);
    }
    context.fillStyle = color;
    context.fillText(text, x, y);
  };
  const line = (points, { color, width = 1, dash = [] }) => {
    Object.assign(context, { strokeStyle: color, lineWidth: width, lineJoin: 'round' });
    context.setLineDash(dash);
    context.beginPath();
    points.forEach(([x, y]) => context.lineTo(x, y));
    context.stroke();
    context.setLineDash([]);
  };
  const shape = (color, opacity, draw) => {
    context.globalAlpha = opacity;
    context.fillStyle = color;
    context.beginPath();
    draw(context);
    context.fill();
    context.globalAlpha = 1;
  };
  return { context, measure, cut, wrap, write, line, shape };
};

/** A plan has its height, legend and notes, and draws itself below the title. */
const planPie = ({ rows, unit }) => {
  const isOther = ([label]) => /^others?$/i.test(`${label}`.trim());
  const parts = rows
    .filter(([, value]) => value > 0)
    .sort((a, b) => isOther(a) - isOther(b) || b[1] - a[1]);
  const slices = parts.length > 6 ? parts.slice(0, 5) : parts;
  const rest = parts.slice(slices.length);
  if (rest.length) slices.push([`Other (${rest.length})`, sumUp(rest.map(([, value]) => value))]);
  const values = slices.map(([, value]) => value);
  const whole = sumUp(values);
  const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });
  /** A part never reads as nothing, or as all of it, unless it is. */
  const writeShare = (value) => {
    const share = value / whole;
    if (share < 0.001) return `<${percent.format(0.001)}`;
    return value < whole && share > 0.999 ? `>${percent.format(0.999)}` : percent.format(share);
  };
  // Percentages are shown as they are: their sum can be a little off 100.
  const isShares = /^(%|percent)/i.test(unit ?? '');
  const write = createUnit(isShares ? '%' : unit).format(values, 'full');
  return {
    height: 250,
    legend: slices.map(([label, value], at) => ({
      label: `${label || '(blank)'}: ${write(value)}${isShares ? '' : `, ${writeShare(value)}`}`,
      color: PLOT_COLORS[at],
    })),
    notes: [],
    draw: ({ shape, line }, top) => {
      const [x, y, radius] = [IMAGE_WIDTH / 2, top + 125, 112];
      let from = -Math.PI / 2;
      const edges = values.map((value, at) => {
        const to = from + (value / whole) * Math.PI * 2;
        shape(PLOT_COLORS[at], 1, (path) => {
          path.moveTo(x, y);
          path.arc(x, y, radius, from, to);
        });
        from = to;
        return [x + Math.cos(to) * radius, y + Math.sin(to) * radius];
      });
      if (edges.length < 2) return;
      for (const edge of edges) line([[x, y], edge], { color: '#fff', width: 2 });
    },
  };
};

const planAxes = (chart, { measure, cut, wrap }) => {
  const { kind, title, x, series, rows, xTitle, yTitle, targets = [], band } = chart;
  const [isHistogram, isScatter] = [kind === 'histogram', kind === 'scatter'];
  const isShare = kind === 'stacked100';
  const isStacked = kind === 'stacked' || isShare;
  const isLine = kind === 'line' || kind === 'area';
  const isBars = !isHistogram && !isScatter && !isLine;
  const from = isHistogram ? 2 : 1;
  const numbers = rows.map((row) => {
    const values = row.slice(from, from + series.length);
    const total = sumUp(values);
    return isShare ? values.map((value) => value && (value / total) * 100) : values;
  });
  const bands = band ? rows.map((row) => row.slice(-2)) : [];

  // How far the axis of values goes. Bars and areas start from 0, or their size would mislead.
  const levels = isStacked
    ? numbers.flatMap((values) => [
        sumUp(values.filter((value) => value > 0)),
        sumUp(values.filter((value) => value < 0)),
      ])
    : [...numbers.flat(), ...bands.flat()].filter(isNumber);
  const reached = [...levels, ...(isHistogram ? [] : targets.map(({ value }) => value))];
  const [least, most] = [Math.min(...reached), Math.max(...reached)];
  const isFar =
    least * most > 0 &&
    most - least < Math.max(Math.abs(least), Math.abs(most)) * (isScatter ? 0.6 : 0.25) &&
    // One number repeated can differ in its last digits.
    most - least > Math.max(Math.abs(least), Math.abs(most)) * 1e-12;
  const extent =
    (kind === 'line' || isScatter) && isFar
      ? [least, most]
      : [Math.min(0, least), Math.max(0, most) || (least < 0 ? 0 : 1)];
  const ticks = isShare ? [0, 25, 50, 75, 100] : getTicks(extent, reached.every(Number.isInteger));
  const unit = createUnit(isShare ? '%' : isHistogram ? '' : chart.unit);
  const writeTick = unit.format(ticks);
  const tickTexts = ticks.map(writeTick);
  const sidewaysRoom = Math.max(...tickTexts.map((text) => measure(text))) + 10;

  // Where the rows are: a place of their own each, or along a scale of numbers or dates.
  const labels = rows.map(([label]) => label);
  const writeDate = createDateFormat(labels);
  const names = labels.map((label) => {
    if (writeDate) return writeDate(label);
    const name = `${isNumber(label) ? clean(label) : (label ?? '')}`.replace(
      /^(\d{4}-\d\d-\d\d)T/,
      '$1 '
    );
    return name.trim().replace(/\s+/g, ' ') || '(blank)';
  });
  const isNumberAcross =
    isScatter || (isLine && labels.every((label) => label === null || isNumber(label)));
  const times = writeDate && isLine ? labels.map((label) => Date.parse(label)) : undefined;
  const places = isNumberAcross
    ? labels
    : times?.every((time, at) => !at || time > times[at - 1])
      ? times
      : undefined;
  const known = places?.filter(isNumber) ?? [];
  const isOnScale = known.length > 0;
  const ends = [Math.min(...known), Math.max(...known)];
  const placeTicks = isNumberAcross && getTicks(ends, known.every(Number.isInteger));
  const [start, end] = isScatter ? [placeTicks[0], placeTicks.at(-1)] : ends;

  // Names that don't fit under standing bars go beside lying ones.
  const plainWidth = IMAGE_WIDTH - IMAGE_EDGE * 2 - sidewaysRoom - 16;
  const nameRoom = plainWidth / rows.length - 8;
  const fitsBelow = names.every((name) => wrap(name, nameRoom, 2).join(' ') === name);
  const lyingHeight =
    rows.length * (isStacked || series.length === 1 ? 28 : series.length * 12 + 14);
  const isLying =
    kind === 'barh' || (isBars && !writeDate && !fitsBelow && lyingHeight <= MAX_LYING_HEIGHT);
  const isInTwo = isBars && fitsBelow && !writeDate && !isLying;
  const hidesNames =
    isBars && !fitsBelow && !writeDate && !isLying && labels.some((label) => !isNumber(label));
  const besideNames = isLying ? names.map((name) => cut(name, IMAGE_WIDTH * 0.35)) : [];
  const left = isLying ? Math.max(...besideNames.map((name) => measure(name))) + 12 : sidewaysRoom;

  // The numbers on the bars, when there is one for each and few enough to read.
  const totals = numbers.map((values) => (values.includes(null) ? null : sumUp(values)));
  const hasTotals =
    isBars &&
    !isShare &&
    (series.length === 1 || (isStacked && levels.every((value) => value >= 0))) &&
    rows.length <= (isLying ? 25 : 12);
  const writeTotal = hasTotals && unit.format(totals.filter(isNumber), 'label');
  const totalTexts = totals.map((total) => (hasTotals && total !== null ? writeTotal(total) : ''));
  const widestTotal = Math.max(...totalTexts.map((text) => measure(text)));
  const showsTotals = hasTotals && (isLying || widestTotal + 4 <= plainWidth / rows.length);

  const nameAxis = (name = '') =>
    name.trim().toLowerCase() === title.trim().toLowerCase() ? '' : name;
  const measured = series.length === 1 && series[0] !== 'value' && !isShare ? series[0] : '';
  const valueTitle = unit.title(nameAxis(yTitle || measured));
  const binUnit = isHistogram ? createUnit(chart.unit) : undefined;
  const labelTitle = nameAxis(
    xTitle || (isHistogram || (isNumberAcross && x !== 'index') ? x : '')
  );
  const acrossTitle = isLying ? valueTitle : (binUnit?.title(labelTitle) ?? labelTitle);
  const aboveTitle = isLying ? labelTitle : valueTitle;

  const targetsAcross = isLying || isHistogram;
  const right = isLying && showsTotals ? widestTotal + 12 : 16;
  const plot = {
    x: IMAGE_EDGE + left,
    top:
      (aboveTitle ? 24 : 6) +
      (showsTotals && !isLying ? 14 : 0) +
      (targetsAcross ? targets.length * TEXT_LINE : 0),
    width: IMAGE_WIDTH - IMAGE_EDGE * 2 - left - right,
    height: isLying ? lyingHeight : PLOT_HEIGHT,
  };
  const nameLines = isInTwo ? names.map((name) => wrap(name, nameRoom, 2)) : [];
  const axisHeight = isInTwo && nameLines.some((lines) => lines.length > 1) ? 42 : 25;
  const isBeyond = ({ value }) => isHistogram && (value < rows[0][0] || value > rows.at(-1)[1]);
  const writeTarget = (isHistogram ? binUnit : unit).format(
    targets.map(({ value }) => value),
    'full'
  );
  const isAmount =
    !/^(°|[Dd]egrees?\b|[CF]$)/.test(chart.unit ?? '') &&
    !/\b(temp|temperatures?|ph)\b/i.test([yTitle, ...series].join(' ').replace(/_/g, ' '));

  return {
    height: plot.top + plot.height + axisHeight + (acrossTitle ? 20 : 0),
    legend:
      series.length > 1 || band
        ? [
            ...series.map((label, at) => ({ label, color: PLOT_COLORS[at], isLine })),
            ...(band
              ? [
                  {
                    label: `Range: ${band.low} to ${band.high}`,
                    color: PLOT_COLORS[band.of],
                    opacity: 0.3,
                  },
                ]
              : []),
          ]
        : [],
    notes: [
      ticks[0] > 0 && isAmount && `The scale starts at ${tickTexts[0]}, not ${writeTick(0)}.`,
      hidesNames && 'Not every name fits here.',
      isShare &&
        rows.some((row) => row.includes(null, 1)) &&
        'Bars with a missing value show shares of the rest.',
      ...targets
        .filter(isBeyond)
        .map((target) => `${target.label}: ${writeTarget(target.value)} is beyond this chart.`),
    ].filter(Boolean),
    draw: ({ context, write, line, shape }, offset) => {
      const top = offset + plot.top;
      const bottom = top + plot.height;
      const share = (value) => (value - ticks[0]) / (ticks.at(-1) - ticks[0] || 1);
      const toX = (value) => plot.x + plot.width * share(value);
      const toY = (value) => bottom - plot.height * share(value);
      const toPlace = isLying ? toX : toY;
      const step = (isLying ? plot.height : plot.width) / rows.length;
      const toScale = (place) =>
        plot.x + plot.width * (end > start ? (place - start) / (end - start) : 0.5);
      const getCenter = (row) => {
        if (isBars) return (isLying ? top : plot.x) + (row + 0.5) * step;
        if (isOnScale) return toScale(places[row] ?? NaN);
        return plot.x + plot.width * (rows.length > 1 ? row / (rows.length - 1) : 0.5);
      };
      const centers = rows.map((_, row) => getCenter(row));

      ticks.forEach((tick, at) => {
        const place = toPlace(tick);
        const isZero = tick === 0 && ticks[0] < 0;
        line(
          isLying
            ? [
                [place, top],
                [place, bottom],
              ]
            : [
                [plot.x, place],
                [plot.x + plot.width, place],
              ],
          { color: isZero ? SOFT : GRID }
        );
        if (isLying) write(tickTexts[at], place, bottom + 18, { align: 'center' });
        else write(tickTexts[at], plot.x - 8, place + 4, { align: 'right' });
      });
      if (aboveTitle) write(cut(aboveTitle, plot.width + left), IMAGE_EDGE, offset + 12);
      if (acrossTitle) {
        const y = bottom + axisHeight + 14;
        write(cut(acrossTitle, plot.width), plot.x + plot.width / 2, y, { align: 'center' });
      }

      /** Every so many of them, and none that would run into the last. */
      const writeAcross = (entries) => {
        const widest = Math.max(...entries.map(([text]) => measure(text)));
        const gap = plot.width / Math.max(1, entries.length - 1);
        const every = Math.ceil((widest + 10) / gap);
        let taken = -Infinity;
        for (const [text, center] of entries.filter((_, at) => at % every === 0)) {
          const half = measure(text) / 2;
          const at = Math.max(half + 2, Math.min(center, IMAGE_WIDTH - half - 2));
          if (at - half < taken + 10) continue;
          write(text, at, bottom + 18, { align: 'center' });
          taken = at + half;
        }
      };
      if (isLying) {
        besideNames.forEach((name, row) =>
          write(name, plot.x - 10, centers[row] + 4, { align: 'right' })
        );
      } else if (isInTwo) {
        nameLines.forEach((lines, row) =>
          lines.forEach((text, at) =>
            write(text, centers[row], bottom + 18 + at * 16, { align: 'center' })
          )
        );
      } else if (isHistogram) {
        const isWhole = rows.every(
          ([low, high]) => high - low === 1 && Number.isInteger(low + 0.5)
        );
        const edges = isWhole
          ? rows.map(([low]) => low + 0.5)
          : [rows[0][0], ...rows.map(([, high]) => high)];
        const writeEdge = binUnit.format(edges);
        writeAcross(
          edges.map((edge, at) => [writeEdge(edge), plot.x + (at + (isWhole ? 0.5 : 0)) * step])
        );
      } else if (placeTicks) {
        const shown = placeTicks.filter((tick) => tick >= start && tick <= end);
        // Often years, which take no comma.
        const isPlain = shown.every((tick) => Number.isInteger(tick) && Math.abs(tick) < 10_000);
        const writePlace = isPlain ? String : createNumberFormat(shown);
        writeAcross(shown.map((tick) => [writePlace(tick), toScale(tick)]));
      } else {
        writeAcross(names.map((name, row) => [name, centers[row]]));
      }

      const zero = Math.min(Math.max(0, ticks[0]), ticks.at(-1));
      const drawBar = (low, high, across, thickness, color, { radius = 3, opacity = 1 } = {}) => {
        const [a, b] = [toPlace(low), toPlace(high)].sort((one, other) => one - other);
        const [far, near] = high < low ? [0, radius] : [radius, 0];
        const corners = isLying ? [near, far, far, near] : [far, far, near, near];
        shape(color, opacity, (path) =>
          isLying
            ? path.roundRect(a, across, b - a, thickness, corners)
            : path.roundRect(across, a, thickness, b - a, corners)
        );
      };
      /** On its part of a bar, since a file has no tooltip, unless it doesn't fit or a target is there. */
      const writeShare = (value, end, center, thickness, at) => {
        const start = end + (isLying ? -1 : 1) * Math.abs(toPlace(value) - toPlace(0));
        const middle = (start + end) / 2;
        // Rounded, a part never looks like the whole.
        const text = `${Number((value < 100 ? Math.min(value, 99.9) : value).toFixed(1))}%`;
        const size = measure(text);
        const [length, room] = [Math.abs(end - start), isLying ? size + 8 : 20];
        const isCrossed = targets.some((target) => {
          const gap = middle - toPlace(target.value);
          return isLying ? Math.abs(gap) < size / 2 + 4 : gap > -24 && gap < 12;
        });
        if (isCrossed || length < room || (!isLying && size + 4 > thickness)) return;
        const [x, y] = isLying ? [middle, center] : [center, middle];
        write(text, x, y + 4, { align: 'center', color: at % 5 ? STRONG : '#fff' });
      };
      if (isHistogram) {
        numbers.forEach((counts, row) =>
          counts.forEach((count, at) =>
            drawBar(0, count, plot.x + row * step + 0.5, step - 1, PLOT_COLORS[at], {
              radius: 0,
              opacity: series.length > 1 ? 0.45 : 1,
            })
          )
        );
      } else if (isStacked) {
        const thickness = Math.min(52, step * 0.7);
        numbers.forEach((values, row) => {
          const reach = [0, 0];
          values.forEach((value, at) => {
            if (!value) return;
            const side = value > 0 ? 0 : 1;
            const across = centers[row] - thickness / 2;
            const next = reach[side] + value;
            drawBar(reach[side], next, across, thickness, PLOT_COLORS[at], { radius: 0 });
            if (reach[side]) {
              const place = toPlace(reach[side]);
              line(
                isLying
                  ? [
                      [place, across],
                      [place, across + thickness],
                    ]
                  : [
                      [across, place],
                      [across + thickness, place],
                    ],
                { color: '#fff', width: 1.5 }
              );
            }
            reach[side] = next;
            if (isShare) writeShare(value, toPlace(next), centers[row], thickness, at);
          });
        });
      } else if (isBars) {
        const thickness = Math.min(48, (step * 0.76) / series.length);
        numbers.forEach((values, row) =>
          values.forEach((value, at) => {
            if (value === null) return;
            const across = centers[row] + (at - series.length / 2) * thickness;
            const shown = Math.max(thickness - 1, thickness * 0.8);
            drawBar(zero, value, across, shown, PLOT_COLORS[at]);
          })
        );
      } else {
        if (band) {
          const points = bands.flatMap(([low, high], row) =>
            isNumber(low) && isNumber(high) ? [[centers[row], toY(low), toY(high)]] : []
          );
          shape(PLOT_COLORS[band.of], 0.2, (path) => {
            points.forEach(([at, , high]) => path.lineTo(at, high));
            points.toReversed().forEach(([at, low]) => path.lineTo(at, low));
          });
        }
        series.forEach((_, column) => {
          // A missing value leaves a gap.
          const runs = [[]];
          numbers.forEach((values, row) => {
            if (!isNumber(values[column]) || !Number.isFinite(centers[row])) runs.push([]);
            else runs.at(-1).push([centers[row], toY(values[column])]);
          });
          const color = PLOT_COLORS[column];
          for (const points of runs) {
            if (isLine && points.length > 1) {
              if (kind === 'area' && series.length <= 2) {
                shape(color, 0.15, (path) => {
                  points.forEach(([at, y]) => path.lineTo(at, y));
                  path.lineTo(points.at(-1)[0], toY(zero));
                  path.lineTo(points[0][0], toY(zero));
                });
              }
              line(points, { color, width: 2 });
            }
            if (isScatter || points.length === 1 || (kind === 'line' && rows.length <= 40)) {
              for (const [at, y] of points) {
                shape(color, isScatter ? 0.7 : 1, (path) =>
                  path.arc(at, y, isScatter ? 3.5 : 3, 0, Math.PI * 2)
                );
              }
            }
          }
        });
      }

      if (showsTotals) {
        totals.forEach((total, row) => {
          if (total === null) return;
          const place = toPlace(Math.max(total, zero));
          const options = { color: STRONG, halo: true };
          if (isLying) write(totalTexts[row], place + 6, centers[row] + 4, options);
          else write(totalTexts[row], centers[row], place - 6, { ...options, align: 'center' });
        });
      }

      const dashed = { color: STRONG, width: 1.5, dash: [6, 4] };
      targets.forEach((target, order) => {
        if (isBeyond(target)) return;
        const text = `${target.label}: ${writeTarget(target.value)}`;
        if (!targetsAcross) {
          const y = toY(target.value);
          line(
            [
              [plot.x, y],
              [plot.x + plot.width, y],
            ],
            dashed
          );
          const at = plot.x + plot.width;
          const isHigh = y - top < 18;
          write(text, at, y + (isHigh ? 16 : -6), { align: 'right', color: STRONG, halo: true });
          return;
        }
        const row = rows.findIndex(([, high]) => target.value <= high);
        const [low, high] = rows[Math.max(0, row)];
        const at = isHistogram
          ? plot.x + step * (row + (target.value - low) / (high - low))
          : toX(target.value);
        const y = top - 6 - order * TEXT_LINE;
        line(
          [
            [at, y - 10],
            [at, bottom],
          ],
          dashed
        );
        const isBefore = at + measure(text) + 8 > IMAGE_WIDTH;
        write(text, at + (isBefore ? -6 : 6), y, {
          align: isBefore ? 'right' : 'left',
          color: STRONG,
        });
      });
      context.globalAlpha = 1;
    },
  };
};

const placeLegend = (entries, { measure, cut }) => {
  const lines = [];
  for (const entry of entries) {
    const label = cut(entry.label, IMAGE_WIDTH - IMAGE_EDGE * 2 - 24);
    const width = measure(label) + 22;
    const last = lines.at(-1);
    if (last && last.width + 18 + width <= IMAGE_WIDTH - IMAGE_EDGE * 2) {
      last.entries.push({ ...entry, label, width });
      last.width += 18 + width;
    } else lines.push({ width, entries: [{ ...entry, label, width }] });
  }
  return lines;
};

/** The picture's pixels, from left to right and top to bottom. Nothing when it is too tall. */
const drawChart = (json) => {
  const chart = JSON.parse(json);
  const canvas = new OffscreenCanvas(1, 1);
  const pen = createPen(canvas);
  const room = IMAGE_WIDTH - IMAGE_EDGE * 2;
  const plan = (chart.kind === 'pie' ? planPie : planAxes)(chart, pen);
  const titles = pen.wrap(chart.title, room, Infinity, TITLE_FONT);
  const legend = placeLegend(plan.legend, pen);
  const notes = plan.notes.flatMap((note) => pen.wrap(note, room));
  const top = titles.length * 23 + (titles.length ? 20 : IMAGE_EDGE);
  const height =
    top +
    plan.height +
    (legend.length ? 12 + legend.length * 22 : 0) +
    (notes.length ? 6 + notes.length * TEXT_LINE : 0) +
    IMAGE_EDGE;
  if (height > MAX_HEIGHT) return undefined;

  canvas.width = Math.round(IMAGE_WIDTH * IMAGE_SCALE);
  canvas.height = Math.round(height * IMAGE_SCALE);
  const { context, write, line, shape } = pen;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.scale(IMAGE_SCALE, IMAGE_SCALE);
  titles.forEach((text, at) =>
    write(text, IMAGE_EDGE, 26 + at * 23, { color: STRONG, font: TITLE_FONT })
  );
  plan.draw(pen, top);
  let y = top + plan.height + 12;
  for (const { width, entries } of legend) {
    let x = (IMAGE_WIDTH - width) / 2;
    for (const { label, color, isLine, opacity = 1, width: size } of entries) {
      if (isLine) {
        line(
          [
            [x, y + 8],
            [x + 15, y + 8],
          ],
          { color, width: 2.5 }
        );
      } else shape(color, opacity, (path) => path.roundRect(x + 3, y + 2, 11, 11, 2));
      write(label, x + 22, y + 12, { color: STRONG });
      x += size + 18;
    }
    y += 22;
  }
  notes.forEach((note, at) => write(note, IMAGE_EDGE, y + 14 + at * TEXT_LINE));
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  return { width: canvas.width, height: canvas.height, data };
};
