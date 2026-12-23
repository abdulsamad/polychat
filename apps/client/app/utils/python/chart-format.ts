/*
 * How a chart's numbers and labels read, the same in its axes, its tooltip and its table.
 */

const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
const precise = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 6 });
const plain = new Intl.NumberFormat(undefined, { maximumFractionDigits: 6 });

/** A value to read: small ones keep their digits instead of becoming 0. */
export const formatValue = (value: unknown) =>
  typeof value !== 'number'
    ? `${value ?? '-'}`
    : (Math.abs(value) < 1 ? precise : plain).format(value);

export const formatTick = (value: number) =>
  Math.abs(value) >= 10_000 ? compact.format(value) : precise.format(value);

const isoDate = /^(\d{4}-\d\d-\d\d)(?:T(\d\d:\d\d)(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)?)?$/;

/** Written as the data has it, so no time zone moves it. */
const dateFormat = (options: Intl.DateTimeFormatOptions) => {
  const format = new Intl.DateTimeFormat(undefined, { ...options, timeZone: 'UTC' });
  return (day: string) => format.format(new Date(`${day}T00:00:00Z`));
};

const uniqueCount = (values: string[]) => new Set(values).size;

/** Cuts long names at the end, or in the middle when that would make two of them the same. */
const shortenAll = (names: string[], max: number) => {
  const cutEnd = (name: string) => (name.length > max ? `${name.slice(0, max - 3)}...` : name);
  const cutMiddle = (name: string) => {
    if (name.length <= max) return name;
    const tail = Math.ceil((max - 3) / 2);
    return `${name.slice(0, max - 3 - tail)}...${name.slice(-tail)}`;
  };
  const distinct = [...new Set(names)];
  const cut = uniqueCount(distinct.map(cutEnd)) === distinct.length ? cutEnd : cutMiddle;
  return new Map(distinct.map((name) => [name, cut(name)]));
};

/** Reads a chart's labels together, since what one needs to show depends on the rest. */
export const createLabelFormat = (labels: readonly unknown[]) => {
  const present = labels.filter((label) => label !== null && label !== undefined);
  const dates = present.map((label) => (typeof label === 'string' ? isoDate.exec(label) : null));
  const isDates =
    dates.length > 0 && dates.every((match) => match && !Number.isNaN(Date.parse(match[1])));

  if (isDates) {
    const days = dates.map((match) => match![1]);
    const hasTimes = dates.some((match) => match![2]);
    const isOneDay = hasTimes && uniqueCount(days) === 1;
    const isOneYear = uniqueCount(days.map((day) => day.slice(0, 4))) === 1;
    const full = dateFormat({ day: 'numeric', month: 'short', year: 'numeric' });
    const short = isOneYear ? dateFormat({ day: 'numeric', month: 'short' }) : full;
    const write = (label: unknown, format: (day: string) => string, onlyTime = false) => {
      const match = isoDate.exec(`${label ?? ''}`);
      if (!match) return '';
      const time = hasTimes ? (match[2] ?? '00:00') : '';
      return onlyTime ? time : [format(match[1]), time].filter(Boolean).join(', ');
    };
    return {
      isDates,
      full: (label: unknown) => write(label, full),
      short: (_max: number) => (label: unknown) => write(label, short, isOneDay),
    };
  }

  // A plain number here is often a year, so it is not grouped as an amount would be.
  const full = (label: unknown) =>
    typeof label === 'number' && Math.abs(label) >= 1e6 ? compact.format(label) : `${label ?? ''}`;
  return {
    isDates,
    full,
    short: (max: number) => {
      const cut = shortenAll(present.map(full), max);
      // An axis also asks for numbers between the data's own.
      return (label: unknown) => cut.get(full(label)) ?? full(label);
    },
  };
};
