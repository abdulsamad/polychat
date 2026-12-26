/* How a stored value reads, in the words that pandas uses for it. */
export type Unit = 's' | 'ms' | 'us' | 'ns';

const perSecond: Record<Unit, bigint> = { s: 1n, ms: 1_000n, us: 1_000_000n, ns: 1_000_000_000n };

export const divide = (value: bigint, by: bigint) => {
  const whole = value / by;
  return value % by < 0n ? whole - 1n : whole;
};

const zoneClocks = new Map<string, ((ms: number) => number) | undefined>();

/** How far a zone's clock is from UTC at a time, in minutes. Undefined if it isn't known here. */
const getZoneClock = (zone: string) => {
  const fixed = /^([+-])(\d{2}):?(\d{2})$/.exec(zone);
  if (fixed) {
    const minutes = Number(fixed[2]) * 60 + Number(fixed[3]);
    return () => (fixed[1] === '-' ? -minutes : minutes);
  }
  if (/^(?:UTC|GMT|Z|Etc\/UTC)$/i.test(zone)) return () => 0;
  if (zoneClocks.has(zone)) return zoneClocks.get(zone);
  let clock: ((ms: number) => number) | undefined;
  try {
    const format = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    // Asking is slow, and clocks change only on a quarter of an hour.
    const known = new Map<number, number>();
    clock = (ms) => {
      const quarter = Math.floor(ms / 900_000);
      let offset = known.get(quarter);
      if (offset === undefined) {
        const start = quarter * 900_000;
        const parts = Object.fromEntries(
          format.formatToParts(start).map(({ type, value }) => [type, Number(value)])
        );
        const { year, month, day, hour, minute, second } = parts;
        offset = (Date.UTC(year, month - 1, day, hour, minute, second) - start) / 60_000;
        known.set(quarter, offset);
      }
      return offset;
    };
  } catch {
    // Not a zone this browser has.
  }
  zoneClocks.set(zone, clock);
  return clock;
};

const pad = (value: number | bigint, length = 2) => String(value).padStart(length, '0');

/** As Python does: no part of a second, six digits, or nine. */
const writeFraction = (part: bigint, unit: Unit) => {
  if (!part) return '';
  const nanos = part * (1_000_000_000n / perSecond[unit]);
  return `.${nanos % 1_000n ? pad(nanos, 9) : pad(nanos / 1_000n, 6)}`;
};

export const formatDay = (days: number) => {
  const date = new Date(days * 86_400_000);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString().slice(0, -14);
};

/** `zone` is only for times that say when something was everywhere, not what a clock showed. */
export const formatTime = (value: bigint, unit: Unit, zone?: string) => {
  const seconds = divide(value, perSecond[unit]);
  const at = Number(seconds) * 1_000;
  const offset = (zone && getZoneClock(zone)?.(at)) || 0;
  const date = new Date(at + offset * 60_000);
  if (Number.isNaN(date.getTime())) return undefined;
  const [day, clock] = date.toISOString().slice(0, -5).split('T');
  const minutes = Math.abs(offset);
  const shift = `${offset < 0 ? '-' : '+'}${pad(Math.trunc(minutes / 60))}:${pad(Math.trunc(minutes % 60))}`;
  return {
    day,
    clock: `${clock}${writeFraction(value - seconds * perSecond[unit], unit)}`,
    shift: zone === undefined ? '' : shift,
  };
};

export const formatClock = (value: bigint, unit: Unit) => {
  const seconds = Number(divide(value, perSecond[unit]));
  const part = writeFraction(value - BigInt(seconds) * perSecond[unit], unit);
  return `${pad(Math.trunc(seconds / 3600))}:${pad(Math.trunc(seconds / 60) % 60)}:${pad(seconds % 60)}${part}`;
};

export const formatDuration = (value: bigint, unit: Unit) => {
  const days = divide(value, perSecond[unit] * 86_400n);
  return `${days} days ${formatClock(value - days * perSecond[unit] * 86_400n, unit)}`;
};

const readWhole = (value: unknown) => {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') return BigInt(value);
  const bytes = value as Uint8Array;
  let whole = 0n;
  for (const byte of bytes) whole = (whole << 8n) | BigInt(byte);
  return bytes.length ? BigInt.asIntN(bytes.length * 8, whole) : 0n;
};

export const formatDecimal = (value: unknown, scale: number) => {
  const whole = readWhole(value);
  if (!scale) return String(whole);
  const digits = String(whole < 0n ? -whole : whole).padStart(scale + 1, '0');
  return `${whole < 0n ? '-' : ''}${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
};

/** 0.1 as a 4-byte number is 0.10000000149011612. This gives back the 0.1 that pandas shows. */
export const shortenFloat = (value: number) => {
  for (let digits = 6; digits < 9; digits += 1) {
    const short = Number(value.toPrecision(digits));
    if (Math.fround(short) === value) return short;
  }
  return value;
};

export const readHalf = (bytes: Uint8Array) => {
  const bits = (bytes[1] << 8) | bytes[0];
  const sign = bits >> 15 ? -1 : 1;
  const power = (bits >> 10) & 31;
  const part = bits & 1023;
  if (power === 31) return part ? NaN : sign * Infinity;
  return sign * (power ? 2 ** (power - 15) * (1 + part / 1024) : 2 ** -14 * (part / 1024));
};

export const formatUuid = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0'))
    .join('')
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');

/** Short plain text as Python writes it, or only how much there is. */
export const formatBytes = (bytes: Uint8Array) =>
  bytes.length <= 40 && bytes.every((byte) => byte > 31 && byte < 127 && byte !== 39 && byte !== 92)
    ? `b'${String.fromCharCode(...bytes)}'`
    : `[${bytes.length.toLocaleString('en')} bytes]`;
