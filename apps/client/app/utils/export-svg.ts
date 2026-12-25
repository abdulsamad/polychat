/** Makes drawings lighter for an exported file. Run `utils/export-svg.test.ts` after changing it. */

/**
 * Cuts numbers after two decimals: Mermaid and the charts write up to 15. Only digits are taken
 * away, so a path's joined numbers and flags ("a1 1 0 01.5.5") stay what they were.
 */
export const cutDecimals = (text: string) => text.replace(/(\.\d\d)\d+(?![\de])/gi, '$1');

const geometry = [
  ...['d', 'points', 'x', 'y', 'x1', 'x2', 'y1', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'dx', 'dy'],
  ...['width', 'height'],
];

export const shortenNumbers = (drawing: Element) => {
  for (const name of geometry) {
    for (const element of drawing.querySelectorAll(`[${name}]`)) {
      element.setAttribute(name, cutDecimals(element.getAttribute(name)!));
    }
  }
};

/** An SVG as an image address, escaping only what an address and an attribute need. */
export const toCompactSvgUrl = (markup: string) =>
  `data:image/svg+xml;charset=utf-8,${markup.replace(/[%#"&<>\n\r\t]/g, encodeURIComponent)}`;

interface SvgPart {
  id: string;
  localName: string;
  textContent: string | null;
  children: Iterable<SvgPart>;
  attributes: Iterable<{ name: string; value: string }>;
}

/**
 * The only ways to write a link to a part that are followed. Browsers accept many more, with escapes,
 * encoding and spaces, so a drawing that uses any other stays code instead of being counted wrong.
 */
const CSS_LINK = /url\((["']?)#([^\s"'()%\\#]+)\1\)/gi;
const PART_ADDRESS = /^#([^\s"'()%\\#]+)$/;
/** These show no part of the drawing. */
const OTHER_ADDRESS = /^(?:https?:\/\/|mailto:|data:image\/(?:png|jpeg|gif|webp)[;,])/i;

const isAddress = (name: string) => /href$/i.test(name);

const findCssLinks = (css: string) => Array.from(css.matchAll(CSS_LINK), ([, , id]) => id);

/** Whether text that may be CSS links to parts in a way `findCssLinks` could miss. */
const hidesCssLinks = (css: string) =>
  (css.includes('\\') && css.includes('(')) ||
  (/url\(/i.test(css) &&
    // A custom property can carry a link to somewhere else.
    (css.includes('--') || css.match(/url\(/gi)!.length !== findCssLinks(css).length));

/** What a style sheet may point to: these hold no drawing of their own to repeat. */
const PLAIN_TARGETS = /^(?:linearGradient|radialGradient|filter)$/i;

const listParts = (part: SvgPart): SvgPart[] => [
  part,
  ...Array.from(part.children).flatMap(listParts),
];

/** Whether it can repeat parts in a way `countDrawnParts` doesn't see. */
export const hasUncountedParts = (root: SvgPart) => {
  const parts = listParts(root);
  const ids = new Set(parts.map(({ id }) => id));
  const isUnknown = (id: string) => !ids.has(id);
  const isPlain = (id: string) =>
    parts.every((part) => part.id !== id || PLAIN_TARGETS.test(part.localName));
  return parts.some((part) => {
    if (/^style$/i.test(part.localName)) {
      const css = part.textContent ?? '';
      const linked = findCssLinks(css);
      return hidesCssLinks(css) || linked.some(isUnknown) || !linked.every(isPlain);
    }
    return Array.from(part.attributes).some(({ name, value }) => {
      if (isAddress(name)) {
        const id = PART_ADDRESS.exec(value)?.[1];
        return id ? isUnknown(id) : !OTHER_ADDRESS.test(value);
      }
      return (
        hidesCssLinks(value) ||
        findCssLinks(value).some(isUnknown) ||
        (name === 'attributeName' && /href/i.test(value))
      );
    });
  });
};

/**
 * The most parts a browser could draw for it. Parts that show each other many times over make a file
 * of one kilobyte come to billions, which freezes the tab. A fill, mask or marker counts once for
 * each part under it, as those can inherit it.
 */
export const countDrawnParts = (root: SvgPart) => {
  const all = listParts(root);
  const parts = new Map<string, SvgPart>();
  for (const part of all) if (part.id && !parts.has(part.id)) parts.set(part.id, part);
  // A marker is drawn at each point of a line.
  const hasMarkers = all.some(({ localName }) => /^marker$/i.test(localName));
  const countPoints = (part: SvgPart) =>
    Array.from(part.attributes).reduce(
      (total, { name, value }) =>
        /^(?:d|points)$/.test(name) ? total + (value.match(/[\d.]+/g)?.length ?? 0) : total,
      0
    );

  const counts = new Map<SvgPart, number>();
  const count = (part: SvgPart): number => {
    const known = counts.get(part);
    if (known !== undefined) return known;
    // One that shows itself can't be counted: what it comes to depends on where it is met first.
    counts.set(part, Infinity);
    const countTarget = (id?: string) => {
      const target = id && parts.get(id);
      return target ? count(target) : 0;
    };
    let total = 1 + (hasMarkers ? countPoints(part) : 0);
    let linked = 0;
    for (const child of part.children) total += count(child);
    for (const { name, value } of part.attributes) {
      if (isAddress(name)) total += countTarget(PART_ADDRESS.exec(value)?.[1]);
      else for (const id of findCssLinks(value)) linked += countTarget(id);
    }
    if (linked) total += total * linked;
    counts.set(part, total);
    return total;
  };
  return count(root);
};
