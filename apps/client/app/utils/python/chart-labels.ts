/*
 * Fits names into the room they have, by their measured width.
 */

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const splitCharacters = (text: string) => Array.from(segmenter.segment(text), (at) => at.segment);

type Fits = (text: string) => boolean;

/** The most characters that fit once written, at least `least`. */
const takeFitting = (least: number, most: number, write: (count: number) => string, fits: Fits) => {
  while (least < most) {
    const middle = Math.ceil((least + most) / 2);
    if (fits(write(middle))) least = middle;
    else most = middle - 1;
  }
  return least;
};

/** Leaves out the middle, since names that are alike mostly differ at their end. */
export const cutText = (text: string, fits: Fits) => {
  if (fits(text)) return text;
  const characters = splitCharacters(text);
  const write = (count: number) => {
    const end = Math.floor(count / 2);
    const start = characters.slice(0, count - end).join('');
    return `${start.trimEnd()}...${characters
      .slice(characters.length - end)
      .join('')
      .trimStart()}`;
  };
  return write(takeFitting(2, characters.length, write, fits));
};

/** For words, which are read from their start. */
export const cutEnd = (text: string, fits: Fits) => {
  if (fits(text)) return text;
  const characters = splitCharacters(text);
  const write = (count: number) => `${characters.slice(0, count).join('')}...`;
  return write(takeFitting(1, characters.length, write, fits));
};

export const wrapText = (text: string, fits: Fits) => {
  const lines: string[] = [];
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const line = lines.length ? `${lines.at(-1)} ${word}` : word;
    if (lines.length && fits(line)) lines[lines.length - 1] = line;
    else {
      // A name joined by slashes or dashes breaks after one of them.
      let rest = '';
      for (const part of fits(word) ? [word] : (word.match(/[^/_-]*[/_-]+|[^/_-]+$/g) ?? [])) {
        if (rest && !fits(`${rest}${part}`)) {
          lines.push(rest);
          rest = '';
        }
        rest += part;
        // A word wider than its room, or a language without spaces.
        while (!fits(rest)) {
          const characters = splitCharacters(rest);
          if (characters.length < 2) break;
          const write = (count: number) => characters.slice(0, count).join('');
          const end = takeFitting(1, characters.length - 1, write, fits);
          lines.push(write(end));
          rest = characters.slice(end).join('');
        }
      }
      lines.push(rest);
    }
  }
  return lines;
};

/** Whether names fit whole, broken only between words. */
export const canWrap = (names: string[], fits: Fits, most: number) =>
  names.every((name) => name.split(/\s+/).every(fits) && wrapText(name, fits).length <= most);

/** Each name in one line or two. */
export const fitNames = (
  names: string[],
  width: number,
  measure: (text: string) => number,
  most: 1 | 2
) => {
  const fits = (text: string) => measure(text) <= width;
  const fit = (name: string) => {
    if (most === 1) return [cutText(name, fits)];
    const lines = wrapText(name, fits);
    if (lines.length <= most && lines.every(fits)) return lines;
    const rest = name.trim().replace(/\s+/g, ' ').slice(lines[0].length);
    return [lines[0], cutText(rest.trim(), fits)];
  };
  return new Map([...new Set(names)].map((name) => [name, fit(name)]));
};

const timeWord = (() => {
  const months = [undefined, 'en'].flatMap((locale) =>
    (['long', 'short'] as const).flatMap((month) => {
      const { format } = new Intl.DateTimeFormat(locale, { month, timeZone: 'UTC' });
      return Array.from({ length: 12 }, (_, at) => format(Date.UTC(2024, at)).toLowerCase());
    })
  );
  const words = new Set([...months, 'sept', 'week', 'wk', 'month', 'quarter', 'year', 'fy']);
  return (word: string) =>
    words.has(word) || /^(q[1-4]|[1-4]q|h[12]|w\d{1,2}|fy\d{2,4}|(19|20)\d\d)$/.test(word);
})();

/** Names such as "Q1 2024" or "Week 12", which people expect to run from left to right. */
export const areTimeNames = (names: string[]) =>
  names.every((name) => {
    const words = name
      .toLowerCase()
      .split(/[\s,./'-]+/)
      .filter(Boolean);
    return words.some(timeWord) && words.every((word) => timeWord(word) || /^\d{1,2}$/.test(word));
  });
