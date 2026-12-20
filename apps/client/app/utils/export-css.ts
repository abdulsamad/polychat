/**
 * The app's own CSS, cut down to what an exported page uses, so a saved chat looks as it does in
 * PolyChat without carrying the whole stylesheet. Light and dark follow the reader's system
 * setting: the app switches theme with a `.dark` class, which a file without script cannot set,
 * so its dark rules move under `prefers-color-scheme`. Fonts, animations and imports are left out.
 *
 * Works on CSSOM rules duck-typed, so it runs on `document.styleSheets` and on plain objects in
 * tests. Run `utils/export-css.test.ts` after changing it (see its header).
 */

export interface CssRuleLike {
  cssText: string;
  /** Style rules only. */
  selectorText?: string;
  /** Grouping rules (`@media`, `@supports`, `@layer`, `@container`) and keyframes. */
  cssRules?: ArrayLike<CssRuleLike>;
}

const DARK_ANCESTOR = ':is(.dark *)';
/** Screen only: printers drop backgrounds, so paper always gets the light theme's dark text. */
export const DARK_MEDIA = '@media screen and (prefers-color-scheme: dark)';

/** A selector's class names, unescaped (`.sm\:px-4` is `sm:px-4`). */
export const selectorClasses = (selector: string) =>
  Array.from(selector.matchAll(/\.((?:\\[0-9a-fA-F]{1,6}\s?|\\[^0-9a-fA-F]|[\w-])+)/g), (match) =>
    match[1].replace(/\\([0-9a-fA-F]{1,6})\s?|\\(.)/g, (_, hex: string, char: string) =>
      hex ? String.fromCodePoint(parseInt(hex, 16)) : char
    )
  );

/** Splits a selector list at its top-level commas, leaving those inside `:is()` and the like. */
const splitSelectorList = (selector: string) => {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < selector.length; index += 1) {
    const char = selector[index];
    if (char === '\\') index += 1;
    else if (char === '(' || char === '[') depth += 1;
    else if (char === ')' || char === ']') depth -= 1;
    else if (char === ',' && depth === 0) {
      parts.push(selector.slice(start, index).trim());
      start = index + 1;
    }
  }
  parts.push(selector.slice(start).trim());
  return parts.filter(Boolean);
};

/** Pseudo-classes and pseudo-elements, with their arguments, which a page can't be queried by. */
const PSEUDO = /::?[\w-]+(?:\((?:[^()]|\([^()]*\))*\))?/g;

/**
 * Whether a selector without classes is for this page: preflight's element rules are, a toast
 * library's `[data-sonner-toaster]` is not. With its pseudos removed it must match an element;
 * one that is all pseudos (`::backdrop`) or that the browser can't parse is kept.
 */
const matchesPage = (selector: string, matches?: (selector: string) => boolean) => {
  if (!matches) return true;
  const queryable = selector.replace(PSEUDO, '').trim();
  if (!queryable || /[>+~]$/.test(queryable)) return true;
  try {
    return matches(queryable);
  } catch {
    return true;
  }
};

/** What pruning needs to know about the page. */
export interface PagePresence {
  classes: Set<string>;
  /** Whether a selector matches an element of the page. Without it, class-less rules stay. */
  matches?: (selector: string) => boolean;
}

const pruneStyleRule = ({ cssText, selectorText = '' }: CssRuleLike, page: PagePresence) => {
  const block = cssText.slice(cssText.indexOf('{'));
  // The dark theme's tokens become the page's own when the reader's system is dark.
  if (selectorText.trim() === '.dark') return `${DARK_MEDIA}{:root${block}}`;

  const kept = splitSelectorList(selectorText).flatMap((selector) => {
    const isDark = selector.includes(DARK_ANCESTOR);
    const plain = selector.split(DARK_ANCESTOR).join('');
    const classes = selectorClasses(plain);
    const isUsed = classes.length
      ? classes.every((name) => page.classes.has(name))
      : matchesPage(plain, page.matches);
    return isUsed ? [{ plain, isDark }] : [];
  });
  if (!kept.length) return '';

  // Nested rules (unflattened CSS) carry their dark variant inside the block.
  const body = block.replace(/&:is\(\.dark \*\)\s*\{/g, `${DARK_MEDIA}{`);
  const light = kept.filter(({ isDark }) => !isDark).map(({ plain }) => plain);
  const dark = kept.filter(({ isDark }) => isDark).map(({ plain }) => plain);
  return (
    (light.length ? `${light.join(',')}${body}` : '') +
    (dark.length ? `${DARK_MEDIA}{${dark.join(',')}${body}}` : '')
  );
};

/** The rules, kept or dropped, as CSS text. */
export const pruneCss = (rules: Iterable<CssRuleLike>, page: PagePresence): string => {
  let css = '';
  for (const rule of rules) {
    if (rule.selectorText !== undefined) {
      css += pruneStyleRule(rule, page);
    } else if (rule.cssRules) {
      // Keyframes hold no style rules, so they empty out and are dropped here too.
      const inner = pruneCss(Array.from(rule.cssRules), page);
      if (inner) css += `${rule.cssText.slice(0, rule.cssText.indexOf('{')).trim()}{${inner}}`;
    } else if (/^@(?:property|layer)\b/.test(rule.cssText)) {
      // Registered custom properties and the layer order; fonts and imports point at app files.
      css += rule.cssText;
    }
  }
  return css;
};

/** The page's stylesheets as rules; one another site serves cannot be read and is skipped. */
export const documentCssRules = (sheets: Iterable<CSSStyleSheet>) =>
  Array.from(sheets).flatMap((sheet) => {
    try {
      return Array.from(sheet.cssRules) as CssRuleLike[];
    } catch {
      return [];
    }
  });

/** react-syntax-highlighter's shape: selectors to React style objects. */
type PrismTheme = Record<string, object>;

const kebab = (property: string) =>
  property
    .replace(/^(Moz|Webkit|O|ms)(?=[A-Z])/, (prefix) => `-${prefix.toLowerCase()}`)
    .replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

const declarations = (style: object) =>
  Object.entries(style as Record<string, string | number>)
    .map(([property, value]) => `${kebab(property)}:${value}`)
    .join(';');

/**
 * A Prism theme (react-syntax-highlighter's, as the chat uses) as CSS for token classes in a
 * scope. Only the token colors: the code block's own frame comes from the app's classes.
 */
export const prismThemeCss = (theme: PrismTheme, scope: string) =>
  Object.entries(theme)
    .flatMap(([key, style]) => {
      const selector = /^[a-z][\w-]*(?:\s*>\s*\.token[\w.-]*)*$/.test(key)
        ? `.token.${key}`
        : key.startsWith('.language-')
          ? key
          : undefined;
      if (!selector) return [];
      return [`${scope} ${selector}{${declarations(style)}}`];
    })
    .join('');

/** The color code text takes before any token colors it. */
export const prismBaseCss = (theme: PrismTheme, scope: string) => {
  const color = (theme['code[class*="language-"]'] as { color?: string } | undefined)?.color;
  return color ? `${scope} code{color:${color}}` : '';
};
