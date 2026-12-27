/** Diagrams and SVG code as images, for the live preview and for exported files. */

export interface SvgImage {
  /** Well-formed SVG markup. */
  markup: string;
  src: string;
  width?: number;
  height?: number;
}

const readLength = (value: string | null) => {
  const match = /^\s*(\d+(?:\.\d+)?)\s*(?:px)?\s*$/.exec(value ?? '');
  return match ? Number(match[1]) : undefined;
};

/**
 * Turns SVG markup into an image source. Shown as an image, an SVG never runs scripts or loads
 * anything. The HTML parser accepts the loose syntax models and Mermaid write (`<br>`, a missing
 * xmlns), and serializing gives the well-formed XML an image needs. DOMParser builds an inert
 * document, so nothing in it runs or loads while parsing either.
 */
export const toSvgImage = (markup: string): SvgImage => {
  const root = new DOMParser().parseFromString(markup, 'text/html').querySelector('svg');
  if (!root) throw new Error('No <svg> element found');

  const box = root.viewBox.baseVal;
  const attributeWidth = readLength(root.getAttribute('width'));
  const attributeHeight = readLength(root.getAttribute('height'));
  const hasSize = attributeWidth !== undefined && attributeHeight !== undefined;
  // No viewBox reads as zero; leave the size to the image then.
  const width = hasSize ? attributeWidth : box?.width || undefined;
  const height = hasSize ? attributeHeight : box?.height || undefined;
  const xml = new XMLSerializer().serializeToString(root);

  return {
    markup: xml,
    src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`,
    width: width ? Math.ceil(width) : undefined,
    height: height ? Math.ceil(height) : undefined,
  };
};

type MermaidModule = (typeof import('mermaid'))['default'];

let mermaidLoader: Promise<MermaidModule> | undefined;

/** Mermaid is large, so it loads the first time a diagram is shown. */
const loadMermaid = () =>
  (mermaidLoader ??= import('mermaid').then(
    (module) => module.default,
    (error: unknown) => {
      mermaidLoader = undefined;
      // Shown as it is. A tab from before a deploy asks for a file that is gone.
      throw new Error(
        "The part that draws diagrams couldn't be loaded. Check your connection, or reload the page.",
        { cause: error }
      );
    }
  ));

/**
 * Draws a diagram with Mermaid's strict security level, which escapes markup in labels and turns
 * off click handlers, then makes it an image.
 */
export const drawDiagram = async (
  mermaid: MermaidModule,
  code: string,
  theme: 'default' | 'dark',
  id: string,
  /** What the diagram's own settings can't change, beside what Mermaid protects. */
  protectedSettings?: string[]
) => {
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    suppressErrorRendering: true,
    theme,
    ...(protectedSettings && {
      secure: [...(mermaid.mermaidAPI.defaultConfig.secure ?? []), ...protectedSettings],
    }),
  });
  const { svg } = await mermaid.render(id, code);
  return toSvgImage(svg);
};

export const renderDiagram = async (code: string, theme: 'default' | 'dark', id: string) =>
  drawDiagram(await loadMermaid(), code, theme, id);

/** What the diagram says it shows, when its code has a title or description for screen readers. */
export const describeDiagram = (code: string) =>
  ['accTitle', 'accDescr']
    .map((name) => new RegExp(`^\\s*${name}\\s*:\\s*(.+)$`, 'm').exec(code)?.[1].trim())
    .filter(Boolean)
    .join('. ') || 'Diagram drawn from the Mermaid code';

/** Small icons show at least this big, so a 24px icon is not a speck. */
const minSvgDisplaySize = 96;

export const getSvgDisplaySize = ({ width, height }: Pick<SvgImage, 'width' | 'height'>) => {
  const scale = width && height ? Math.max(1, minSvgDisplaySize / Math.max(width, height)) : 1;
  return {
    width: width && Math.round(width * scale),
    height: height && Math.round(height * scale),
  };
};
