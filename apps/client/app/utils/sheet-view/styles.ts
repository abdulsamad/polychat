/* How cells look. Everything here is checked, so nothing a file says reaches the page's CSS as it is. */
import { walkXml } from '../python/office-file';
import { getFormatCode, readFormat, type NumberFormat } from './number-format';

export interface CellLook {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  /** In pixels. */
  size: number;
  /** Colors are #rrggbb. */
  color?: string;
  fill?: string;
  align?: 'left' | 'center' | 'right';
  valign: 'top' | 'middle' | 'bottom';
  wrap?: boolean;
  indent: number;
  /** As CSS borders. */
  top?: string;
  right?: string;
  bottom?: string;
  left?: string;
}

const MAX_STYLES = 65_536;
export const PIXELS_PER_POINT = 4 / 3;
const DEFAULT_SIZE = 11 * PIXELS_PER_POINT;

const palette =
  '000000 ffffff ff0000 00ff00 0000ff ffff00 ff00ff 00ffff 800000 008000 000080 808000 800080 008080 c0c0c0 808080 9999ff 993366 ffffcc ccffff 660066 ff8080 0066cc ccccff 000080 ff00ff ffff00 00ffff 800080 800000 008080 0000ff 00ccff ccffff ccffcc ffff99 99ccff ff99cc cc99ff ffcc99 3366ff 33cccc 99cc00 ffcc00 ff9900 ff6600 666699 969696 003366 339966 003300 333300 993300 993366 333399 333333'.split(
    ' '
  );
/** Excel's own, for a file without a theme: light, dark, light, dark, then the accents. */
const defaultTheme =
  'ffffff 000000 e7e6e6 44546a 4472c4 ed7d31 a5a5a5 ffc000 5b9bd5 70ad47 0563c1 954f72'.split(' ');

const isHex = (text: string | undefined): text is string => /^[\da-f]{6}$/i.test(text ?? '');

const readTheme = (xml: string) => {
  const found: string[] = [];
  let isIn = false;
  walkXml(xml, {
    open: (tag, get) => {
      if (tag === 'clrScheme') isIn = true;
      else if (isIn && (tag === 'srgbClr' || tag === 'sysClr')) {
        const color = get(tag === 'srgbClr' ? 'val' : 'lastClr');
        found.push(isHex(color) ? color : '000000');
      }
    },
    close: (tag) => tag === 'clrScheme',
  });
  if (found.length < 12) return defaultTheme;
  // The file lists dark before light, and cells count them the other way round.
  const [dark1, light1, dark2, light2, ...accents] = found;
  return [light1, dark1, light2, dark2, ...accents];
};

/** Lighter or darker, by lightness alone. */
export const tintColor = (hex: string, tint: number) => {
  if (!tint) return hex;
  const [red, green, blue] = [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
  const high = Math.max(red, green, blue);
  const low = Math.min(red, green, blue);
  const light = (high + low) / 2;
  const next = tint < 0 ? light * (1 + tint) : light * (1 - tint) + tint;
  const range = high - low;
  const saturation = range ? range / (1 - Math.abs(2 * light - 1)) : 0;
  const nextRange = saturation * (1 - Math.abs(2 * next - 1));
  return [red, green, blue]
    .map((part) => {
      const place = range ? (part - low) / range : 0;
      const value = range ? next - nextRange / 2 + place * nextRange : next;
      return Math.round(Math.min(1, Math.max(0, value)) * 255)
        .toString(16)
        .padStart(2, '0');
    })
    .join('');
};

type Get = (name: string) => string | undefined;
type RawColor = { rgb?: string; theme?: number; indexed?: number; tint: number };

const readColor = (get: Get): RawColor => {
  const number = (name: string) => {
    const text = get(name);
    return text === undefined ? undefined : Number(text);
  };
  const tint = Number(get('tint') ?? 0);
  return {
    rgb: get('rgb')?.slice(-6),
    theme: number('theme'),
    indexed: number('indexed'),
    tint: tint >= -1 && tint <= 1 ? tint : 0,
  };
};

const lines: Record<string, string> = {
  thin: '1px solid',
  hair: '1px dotted',
  dotted: '1px dotted',
  dashed: '1px dashed',
  dashDot: '1px dashed',
  dashDotDot: '1px dashed',
  slantDashDot: '2px dashed',
  medium: '2px solid',
  mediumDashed: '2px dashed',
  mediumDashDot: '2px dashed',
  mediumDashDotDot: '2px dashed',
  thick: '3px solid',
  double: '3px double',
};
const sides = ['top', 'right', 'bottom', 'left'] as const;
type Side = (typeof sides)[number];
const isSide = (tag: string): tag is Side => (sides as readonly string[]).includes(tag);

interface Font {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  size?: number;
  color?: RawColor;
}
type Fill = { pattern: string; front?: RawColor; back?: RawColor };
type Border = Partial<Record<Side, { line: string; color?: RawColor }>>;

export interface SheetStyle {
  look: CellLook;
  format: NumberFormat;
}

const isOn = (get: Get) => !/^(?:0|false|none)$/.test(get('val') ?? '1');

/** The styles that cells name by number. */
export const readSheetStyles = (xml: string, themeXml: string): SheetStyle[] => {
  const fonts: Font[] = [];
  const fills: Fill[] = [];
  const borders: Border[] = [];
  const codes = new Map<number, string>();
  const ownPalette: string[] = [];
  const cells: { format: number; font: number; fill: number; border: number; look: CellLook }[] =
    [];
  let section = '';
  let side: Side | undefined;
  const open = (tag: string, get: Get) => {
    if (/^(?:numFmts|fonts|fills|borders|cellStyleXfs|cellXfs|dxfs|indexedColors)$/.test(tag)) {
      section = tag;
      return;
    }
    if (section === 'numFmts' && tag === 'numFmt')
      codes.set(Number(get('numFmtId')), get('formatCode') ?? '');
    else if (section === 'fonts') {
      const font = fonts[fonts.length - 1];
      if (tag === 'font') fonts.push({});
      else if (!font) return;
      else if (tag === 'b') font.bold = isOn(get);
      else if (tag === 'i') font.italic = isOn(get);
      else if (tag === 'u') font.underline = isOn(get);
      else if (tag === 'strike') font.strike = isOn(get);
      else if (tag === 'sz') font.size = Number(get('val'));
      else if (tag === 'color') font.color = readColor(get);
    } else if (section === 'fills') {
      const fill = fills[fills.length - 1];
      if (tag === 'fill') fills.push({ pattern: 'none' });
      else if (!fill) return;
      else if (tag === 'patternFill') fill.pattern = get('patternType') ?? 'none';
      // Drawn as its first color, or white text on it would be white on white.
      else if (tag === 'gradientFill') fill.pattern = 'solid';
      else if (tag === 'color') fill.front ??= readColor(get);
      else if (tag === 'fgColor') fill.front = readColor(get);
      else if (tag === 'bgColor') fill.back = readColor(get);
    } else if (section === 'borders') {
      const border = borders[borders.length - 1];
      if (tag === 'border') borders.push({});
      else if (!border) return;
      else if (isSide(tag)) {
        side = tag;
        const line = lines[get('style') ?? ''];
        if (line) border[tag] = { line };
      } else if (tag === 'color' && side && border[side]) border[side]!.color = readColor(get);
      else if (tag === 'diagonal') side = undefined;
    } else if (section === 'indexedColors' && tag === 'rgbColor') {
      const color = get('rgb')?.slice(-6);
      ownPalette.push(isHex(color) ? color : '000000');
    } else if (section === 'cellXfs' && tag === 'xf' && cells.length < MAX_STYLES) {
      cells.push({
        format: Number(get('numFmtId') ?? 0),
        font: Number(get('fontId') ?? 0),
        fill: Number(get('fillId') ?? 0),
        border: Number(get('borderId') ?? 0),
        look: { size: DEFAULT_SIZE, valign: 'bottom', indent: 0 },
      });
    } else if (section === 'cellXfs' && tag === 'alignment' && cells.length) {
      const { look } = cells[cells.length - 1];
      const across = get('horizontal') ?? '';
      if (across === 'left' || across === 'right' || across === 'center') look.align = across;
      else if (across === 'centerContinuous') look.align = 'center';
      else if (across === 'justify' || across === 'fill') look.align = 'left';
      const down = get('vertical') ?? '';
      if (down === 'top') look.valign = 'top';
      else if (/^(?:center|justify|distributed)$/.test(down)) look.valign = 'middle';
      if (/^(?:1|true)$/.test(get('wrapText') ?? '')) look.wrap = true;
      const indent = Number(get('indent') ?? 0);
      look.indent = indent > 0 && indent <= 250 ? indent : 0;
    }
  };
  walkXml(xml, { open });

  const theme = readTheme(themeXml);
  const toColor = (raw: RawColor | undefined) => {
    if (!raw) return undefined;
    const { rgb, theme: place, indexed, tint } = raw;
    const base = isHex(rgb)
      ? rgb
      : place !== undefined
        ? theme[place]
        : indexed !== undefined
          ? (ownPalette[indexed] ?? palette[indexed < 8 ? indexed : indexed - 8])
          : undefined;
    return base && `#${tintColor(base.toLowerCase(), tint)}`;
  };
  const formats = new Map<number, NumberFormat>();
  const toFormat = (id: number) => {
    let format = formats.get(id);
    if (!format) formats.set(id, (format = readFormat(getFormatCode(id, codes))));
    return format;
  };
  const styles = cells.map(({ format, font: fontAt, fill: fillAt, border: borderAt, look }) => {
    const { size, color, ...marks } = fonts[fontAt] ?? {};
    const fill = fills[fillAt];
    const border = borders[borderAt] ?? {};
    Object.assign(look, marks);
    if (size && size >= 1 && size <= 409) look.size = size * PIXELS_PER_POINT;
    look.color = toColor(color);
    // Hatching is drawn as the color under it.
    if (fill && fill.pattern !== 'none')
      look.fill = toColor(fill.pattern === 'solid' ? fill.front : fill.back);
    for (const at of sides) {
      const line = border[at];
      if (line) look[at] = `${line.line} ${toColor(line.color) ?? '#000000'}`;
    }
    return { look, format: toFormat(format) };
  });
  return styles.length
    ? styles
    : [
        {
          look: { size: DEFAULT_SIZE, valign: 'bottom', indent: 0 },
          format: readFormat('General'),
        },
      ];
};
