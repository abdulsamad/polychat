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

const LINKED_IDS = /url\(\s*["']?#([^"')]+)/gi;

const listParts = (part: SvgPart): SvgPart[] => [
  part,
  ...Array.from(part.children).flatMap(listParts),
];

/** CSS that loads or shows something from outside the drawing, or hides that it does. */
const OUTSIDE_CSS = /\\|@import|image-set\(|url\((?!\s*["']?#)/i;

/** Whether a diagram holds a picture. One can be an SVG that freezes whoever opens the file. */
export const holdsPictures = (root: SvgPart) =>
  listParts(root).some(
    ({ localName, textContent, attributes }) =>
      /^(?:img|image|feImage|picture|source|video|iframe|object|embed)$/i.test(localName) ||
      (/^style$/i.test(localName) && OUTSIDE_CSS.test(textContent ?? '')) ||
      Array.from(attributes).some(
        ({ name, value }) =>
          (name === 'style' && OUTSIDE_CSS.test(value)) || /url\((?!\s*["']?#)/i.test(value)
      )
  );

/**
 * Roughly the most parts a browser could draw for it. A first look, which misses some: what keeps
 * the file safe is that it gets a picture of the drawing. Parts that show each other many times over make a file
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
      if (/href$/i.test(name)) total += countTarget(/^\s*#(.+?)\s*$/.exec(value)?.[1]);
      else for (const [, id] of value.matchAll(LINKED_IDS)) linked += countTarget(id.trim());
    }
    if (linked) total += total * linked;
    counts.set(part, total);
    return total;
  };
  return count(root);
};
