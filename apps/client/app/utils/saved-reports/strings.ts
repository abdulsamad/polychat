import { PYTHON_TEXT } from '@/utils/python/libraries';

/** The code without its comments, and with its strings emptied. */
export const getBareCode = (code: string) =>
  code.replace(PYTHON_TEXT, (text) => (text.startsWith('#') ? '' : '""'));

export const dropComments = (code: string) =>
  code.replace(PYTHON_TEXT, (text) => (text.startsWith('#') ? '' : text));

/** Calls whose text is only shown, or names what is written. */
const LABEL_CALLS =
  /(?:^|\.)(?:print|show_chart|title|suptitle|set_title|[xy]label|set_[xy]label|text|annotate|legend|to_csv|to_excel|to_json|to_parquet|savefig|write|ExcelWriter)$/;
const LABEL_NAMES = /(?:title|label|caption|heading|header|subtitle|message|text|note)s?$/i;

/** Its strings, and whether each is only a text to show, such as a chart's title. */
export const findStrings = (code: string) => {
  const found: { text: string; isLabel: boolean }[] = [];
  const open: { char: string; call: string; start: number }[] = [];
  let bare = '';
  let end = 0;
  const readOn = (part: string) => {
    for (const char of part) {
      if ('([{'.includes(char)) {
        const call = char === '(' ? (/[\w.]+$/.exec(bare.slice(-200).trimEnd())?.[0] ?? '') : '';
        open.push({ char, call, start: bare.length + 1 });
      } else if (')]}'.includes(char)) open.pop();
      else if (char === ',' && open.length) open.at(-1)!.start = bare.length + 1;
      bare += char;
    }
  };
  for (const { 0: whole, 1: triple, index } of code.matchAll(PYTHON_TEXT)) {
    readOn(code.slice(end, index));
    end = index + whole.length;
    if (whole.startsWith('#')) continue;
    const size = triple?.length ?? 1;
    const place = open.at(-1);
    const before = bare
      .slice(place?.start ?? bare.lastIndexOf('\n') + 1)
      .replace(/(?<!\w)[rbf]{1,2}$/i, '')
      .trim();
    const named = /^(\w+)\s*=(?!=)/.exec(before)?.[1];
    const isCompared = /(?:[=!<>]=|[<>]|\bin)$/.test(before);
    found.push({
      text: whole.slice(size, whole.length > size ? -size : undefined),
      isLabel:
        !isCompared &&
        (place
          ? place.char === '(' &&
            (LABEL_CALLS.test(place.call) || Boolean(named && LABEL_NAMES.test(named)))
          : !before || Boolean(named && LABEL_NAMES.test(named))),
    });
    bare += '""';
  }
  return found;
};

const LOOKS =
  /\.(?:shape|dtypes|columns|head|tail|info|describe|value_counts|isna|isnull|nunique|unique)\b/;
const CALCULATES =
  /\b(?:groupby|pivot\w*|merge|agg|sum|mean|median|sort_values|nlargest|nsmallest|show_chart|savefig|to_(?:csv|excel|json|parquet))\(/;

/** Whether a step opens a file and only prints what is in it, such as its first rows. */
export const isFirstLook = (code: string) => {
  const lines = getBareCode(code)
    .split('\n')
    .filter((line) => line.trim());
  const printed = lines.filter((line) => /\bprint\(/.test(line) && !/print\((?:"")?\)/.test(line));
  const shown = [...printed, ...lines.slice(-1).filter((line) => !/=|^\s|^import\b/.test(line))];
  return (
    lines.some((line) => /\bread_\w+\(|\bExcelFile\(/.test(line)) &&
    shown.length > 0 &&
    shown.every((line) => LOOKS.test(line)) &&
    !CALCULATES.test(lines.join('\n').replace(/\.is(?:na|null)\(\)\.sum\(/g, ''))
  );
};
