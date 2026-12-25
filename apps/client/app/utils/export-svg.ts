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
/** What a style sheet may point to: these hold no drawing of their own to repeat. */
const PLAIN_TARGETS = /^(?:linearGradient|radialGradient|filter)$/i;

const listParts = (part: SvgPart): SvgPart[] => [
  part,
  ...Array.from(part.children).flatMap(listParts),
];

/** Whether it can repeat parts in a way `countDrawnParts` doesn't see. */
export const hasUncountedParts = (root: SvgPart) => {
  const parts = listParts(root);
  const isPlain = (id: string) =>
    parts.every((part) => part.id !== id || PLAIN_TARGETS.test(part.localName));
  return parts.some((part) => {
    if (/^style$/i.test(part.localName)) {
      const css = part.textContent ?? '';
      // Escapes can spell "url", and a custom property can carry one elsewhere.
      if (/\\|@import|--[\w-]+\s*:[^;}]*url/i.test(css)) return true;
      const links = css.match(/url\(/gi) ?? [];
      const ids = Array.from(css.matchAll(LINKED_IDS), ([, id]) => id.trim());
      return ids.length !== links.length || !ids.every(isPlain);
    }
    return Array.from(part.attributes).some(
      ({ name, value }) =>
        (/url|style/i.test(value + name) && /\\|--[\w-]+\s*:[^;]*url/i.test(value)) ||
        // A drawing inside the drawing.
        /data:image\/svg/i.test(value.replace(/\s/g, '')) ||
        (name === 'attributeName' && /href/i.test(value))
    );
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
    // One that shows itself is drawn without that.
    counts.set(part, 0);
    const countTarget = (id?: string) => {
      const target = id && parts.get(id);
      return target ? count(target) : 0;
    };
    let total = 1 + (hasMarkers ? countPoints(part) : 0);
    let linked = 0;
    for (const child of part.children) total += count(child);
    for (const { name, value } of part.attributes) {
      if (/href$/i.test(name)) total += countTarget(/^\s*#(.+?)\s*$/.exec(value)?.[1]);
      else for (const [, id] of value.matchAll(LINKED_IDS)) linked += countTarget(id);
    }
    total += total * linked;
    counts.set(part, total);
    return total;
  };
  return count(root);
};
