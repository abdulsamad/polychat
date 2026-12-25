import { walkXml } from './office-file';

/*
 * What a Word file says apart from its text: which styles are headings, and the numbers Word works
 * out for headings, clauses and lists. Without those nobody could ask about "clause 4.2".
 */

/** Word prefixes its attributes, but not every program that writes these files does. */
export const prefixed = (name: string) => `(?:[\\w.-]+:)?${name}`;
const VAL = prefixed('val');

interface Level {
  start: number;
  format: string;
  text: string;
  /** Shows every number as a digit: Article IV, then 4.1. */
  isLegal: boolean;
  isNeverRestarted: boolean;
  style?: string;
}

interface List {
  levels: Map<number, Level>;
  /** The list style it takes its levels from, or gives them to. */
  usesStyle?: string;
  givesStyle?: string;
}

interface ListUse {
  list: string;
  levels: Map<number, Level>;
  starts: Map<number, number>;
}

const MAX_LABEL_CHARS = 100;
const MAX_LEVEL = 8;

const toRoman = (value: number) => {
  let left = value;
  let text = '';
  for (const [size, letters] of [
    [1000, 'm'],
    [900, 'cm'],
    [500, 'd'],
    [400, 'cd'],
    [100, 'c'],
    [90, 'xc'],
    [50, 'l'],
    [40, 'xl'],
    [10, 'x'],
    [9, 'ix'],
    [5, 'v'],
    [4, 'iv'],
    [1, 'i'],
  ] as const) {
    for (; left >= size; left -= size) text += letters;
  }
  return text;
};

/** a to z, then aa to zz. */
const toLetters = (value: number) =>
  String.fromCharCode(97 + ((value - 1) % 26)).repeat(Math.ceil(value / 26));

export const formatCount = (value: number, format: string) => {
  if (value > 0 && value < 4000) {
    if (/roman/i.test(format)) {
      return format === 'upperRoman' ? toRoman(value).toUpperCase() : toRoman(value);
    }
    if (/letter/i.test(format) && value <= 260) {
      return format === 'upperLetter' ? toLetters(value).toUpperCase() : toLetters(value);
    }
  }
  return format === 'decimalZero' ? String(value).padStart(2, '0') : String(value);
};

const readLists = (xml: string) => {
  const lists = new Map<string, List>();
  const uses = new Map<string, ListUse>();
  let list: List | undefined;
  let use: ListUse | undefined;
  let level: Level | undefined;
  let overridden = 0;
  walkXml(xml, {
    open: (tag, get) => {
      const val = () => get(VAL) ?? '';
      const target = use ?? list;
      if (tag === 'abstractNum') {
        list = { levels: new Map() };
        lists.set(get(prefixed('abstractNumId')) ?? '', list);
      } else if (tag === 'num') {
        use = { list: '', levels: new Map(), starts: new Map() };
        uses.set(get(prefixed('numId')) ?? '', use);
      } else if (tag === 'abstractNumId' && use) use.list = val();
      else if (tag === 'numStyleLink' && list) list.usesStyle = val();
      else if (tag === 'styleLink' && list) list.givesStyle = val();
      else if (tag === 'lvlOverride') overridden = Number(get(prefixed('ilvl')));
      else if (tag === 'startOverride' && use) use.starts.set(overridden, Number(val()) || 0);
      else if (tag === 'lvl' && target) {
        level = {
          start: 1,
          format: 'decimal',
          text: '',
          isLegal: false,
          isNeverRestarted: false,
        };
        const at = Number(get(prefixed('ilvl')));
        if (at >= 0 && at <= MAX_LEVEL) target.levels.set(at, level);
      } else if (!level) return;
      else if (tag === 'start') level.start = Number(val()) || 0;
      else if (tag === 'numFmt') level.format = val();
      else if (tag === 'lvlText') level.text = val().slice(0, MAX_LABEL_CHARS);
      else if (tag === 'isLgl') level.isLegal = !/^(?:0|false)$/.test(val());
      else if (tag === 'lvlRestart') level.isNeverRestarted = val() === '0';
      else if (tag === 'pStyle') level.style = val();
    },
    close: (tag) => {
      if (tag === 'lvl') level = undefined;
      else if (tag === 'abstractNum') list = undefined;
      else if (tag === 'num') use = undefined;
    },
  });
  const byStyle = new Map(
    [...lists.values()].flatMap((list) => (list.givesStyle ? [[list.givesStyle, list]] : []))
  );
  for (const [id, { usesStyle, levels }] of lists) {
    const source = usesStyle && !levels.size ? byStyle.get(usesStyle) : undefined;
    if (source) lists.set(id, source);
  }
  return { lists, uses };
};

export interface ParagraphStyle {
  /** 1 to 9. */
  heading?: number;
  list?: string;
  level?: number;
}

const readStyles = (xml: string) => {
  const styles = new Map<string, ParagraphStyle & { basedOn?: string }>();
  let style: (ParagraphStyle & { basedOn?: string }) | undefined;
  walkXml(xml, {
    open: (tag, get) => {
      const val = () => get(VAL) ?? '';
      if (tag === 'style') {
        style = {};
        styles.set(get(prefixed('styleId')) ?? '', style);
      } else if (!style) return;
      // Built-in names are in English whatever language Word is in.
      else if (tag === 'name') {
        const heading = /^(?:heading (\d)|title)$/i.exec(val());
        if (heading) style.heading = Number(heading[1] ?? 1);
      } else if (tag === 'basedOn') style.basedOn = val();
      else if (tag === 'outlineLvl') style.heading ??= toHeading(val());
      else if (tag === 'numId') style.list = val();
      else if (tag === 'ilvl') style.level = Number(val());
    },
    close: (tag) => {
      if (tag === 'style') style = undefined;
    },
  });
  return styles;
};

/** Level 9 is Word's for body text. */
export const toHeading = (outlineLevel: string) =>
  /^[0-8]$/.test(outlineLevel) ? Number(outlineLevel) + 1 : undefined;

export const createNumbering = (stylesXml = '', numberingXml = '') => {
  const styles = readStyles(stylesXml);
  const { lists, uses } = readLists(numberingXml);
  const counts = new Map<List, number[]>();
  const started = new Set<ListUse>();

  const getStyle = (id: string): ParagraphStyle => {
    const found: ParagraphStyle = {};
    let next = styles.get(id);
    // A crafted file can have styles based on each other.
    for (let depth = 0; next && depth < 20; depth += 1) {
      found.heading ??= next.heading;
      found.list ??= next.list;
      found.level ??= next.level;
      next = next.basedOn === undefined ? undefined : styles.get(next.basedOn);
    }
    return found;
  };

  /** Counts one paragraph of a list and gives what Word shows before it: "4.2", "(a)" or "-". */
  const count = (listId: string, givenLevel: number | undefined, styleId?: string) => {
    const use = uses.get(listId);
    const list = use && lists.get(use.list);
    if (!use || !list) return undefined;
    const getLevel = (at: number) => use.levels.get(at) ?? list.levels.get(at);
    const at =
      givenLevel ??
      [...list.levels].find(([, { style }]) => style !== undefined && style === styleId)?.[0] ??
      0;
    const level = getLevel(at);
    if (!level) return undefined;
    if (level.format === 'bullet') return { label: '-', level: at };

    const reached = counts.get(list) ?? [];
    counts.set(list, reached);
    if (!started.has(use)) {
      started.add(use);
      for (const [place, start] of use.starts) reached[place] = start - 1;
    }
    reached[at] = (reached[at] ?? level.start - 1) + 1;
    for (let below = at + 1; below <= MAX_LEVEL; below += 1) {
      if (!getLevel(below)?.isNeverRestarted) delete reached[below];
    }
    const label = level.text.replace(/%([1-9])/g, (_, digit) => {
      const place = Number(digit) - 1;
      const { start = 1, format = 'decimal' } = getLevel(place) ?? {};
      if (format === 'none') return '';
      return formatCount(reached[place] ?? start, level.isLegal ? 'decimal' : format);
    });
    return { label, level: at };
  };

  return { getStyle, count };
};

export type Numbering = ReturnType<typeof createNumbering>;
