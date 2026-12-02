/** What a code block can show besides its code: a running HTML page, an image or a diagram. */
export type PreviewKind = 'html' | 'svg' | 'mermaid';

const previewKinds: Record<string, PreviewKind> = {
  html: 'html',
  htm: 'html',
  svg: 'svg',
  mermaid: 'mermaid',
  mmd: 'mermaid',
};

export const getPreviewKind = (language: string): PreviewKind | undefined =>
  previewKinds[language.toLowerCase()];

/**
 * Whether a fenced code block's source ends with its closing fence, so a preview never runs code
 * that is still streaming in. Lines may carry blockquote or list prefixes.
 */
export const hasClosingFence = (source: string) => {
  const lines = source.split('\n').map((line) => line.replace(/^[\s>]*/, '').trimEnd());
  const opening = /^(`{3,}|~{3,})/.exec(lines[0] ?? '')?.[1];
  if (!opening || lines.length < 2) return false;

  const closing = lines[lines.length - 1];
  return (
    closing.length >= opening.length &&
    closing[0] === opening[0] &&
    closing === closing[0].repeat(closing.length)
  );
};

const publicCdns = 'https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com';

/**
 * The preview's own rules, on top of the iframe sandbox: no fetch, XHR, WebSocket or form posts,
 * no external images or frames, and scripts, styles and fonts only from well-known public CDNs.
 * Anything not listed falls back to `default-src 'none'`.
 */
export const htmlPreviewPolicy = [
  "default-src 'none'",
  `script-src 'unsafe-inline' 'unsafe-eval' ${publicCdns} https://cdn.tailwindcss.com`,
  `style-src 'unsafe-inline' ${publicCdns} https://fonts.googleapis.com`,
  `font-src data: ${publicCdns} https://fonts.gstatic.com`,
  'img-src data: blob:',
  'media-src data: blob:',
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join('; ');

export const previewHeightMessage = 'polychat:preview-height';

/** Reports the page's height to the app, so the frame grows with its content. */
const heightReporter = `<script>(() => {
  const report = () => parent.postMessage({ type: '${previewHeightMessage}', height: document.documentElement.scrollHeight }, '*');
  new ResizeObserver(report).observe(document.documentElement);
  addEventListener('load', report);
})();</script>`;

/**
 * The document an HTML block runs as. Everything ahead of the reply's code is parsed first, so the
 * policy is in force before any of its scripts run. The base keeps in-page links such as
 * `#section` inside the preview instead of resolving against the app's URL.
 */
export const buildHtmlPreviewDocument = (code: string) =>
  [
    '<!doctype html>',
    '<base href="about:srcdoc">',
    `<meta http-equiv="Content-Security-Policy" content="${htmlPreviewPolicy}">`,
    '<meta name="referrer" content="no-referrer">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    heightReporter,
    code,
  ].join('\n');

export const minPreviewHeight = 120;
export const maxPreviewHeight = 640;

/**
 * The height a preview reported, kept within bounds. The page's own code can send this message
 * too, so anything else, or a value that is not a finite number, is ignored.
 */
export const readPreviewHeight = (data: unknown) => {
  if (!data || typeof data !== 'object') return undefined;
  const { type, height } = data as { type?: unknown; height?: unknown };
  if (type !== previewHeightMessage || typeof height !== 'number' || !Number.isFinite(height)) {
    return undefined;
  }
  return Math.min(maxPreviewHeight, Math.max(minPreviewHeight, Math.ceil(height)));
};
