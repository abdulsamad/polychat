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
 * no frames, and scripts, styles and fonts only from well-known public CDNs. Anything not listed
 * falls back to `default-src 'none'`.
 *
 * Images from other sites load only once the person allows them for that preview: an image URL is
 * a request to whatever server the page names, so a model tricked by something it read could carry
 * chat text out in one, and every image host sees the viewer's IP address.
 */
export const getHtmlPreviewPolicy = ({ remoteImages = false } = {}) =>
  [
    "default-src 'none'",
    `script-src 'unsafe-inline' 'unsafe-eval' ${publicCdns} https://cdn.tailwindcss.com`,
    `style-src 'unsafe-inline' ${publicCdns} https://fonts.googleapis.com`,
    `font-src data: ${publicCdns} https://fonts.gstatic.com`,
    remoteImages ? 'img-src data: blob: https:' : 'img-src data: blob:',
    'media-src data: blob:',
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join('; ');

export const previewHeightMessage = 'polychat:preview-height';
export const previewBlockedMessage = 'polychat:preview-blocked';

/** What a page can try that the preview blocks, and how the app says it. */
const blockedActions = {
  network: 'load data from a server',
  form: 'send a form',
  storage: 'use browser storage',
  dialog: 'open a browser dialog',
  print: 'print',
  download: 'download a file',
  tab: 'open a new tab',
  files: 'load files from a site that is not allowed',
  separate: 'load separate files of its own',
} as const;

/** Images are apart from the others, since the person can allow them. */
export type PreviewBlock = keyof typeof blockedActions | 'images';

/**
 * Reports the page's height to the app, so the frame grows with its content, and what the page
 * tried that the preview blocks. The policy's own events miss a lot: a relative address is already
 * invalid here, and the sandbox drops dialogs and new tabs without an event, so those attempts are
 * noted as they are made, and then fail as before. A block can happen before the app is listening,
 * so all are repeated with every report, including the one when the page finishes loading.
 */
const previewReporter = `<script>(() => {
  // Kept now, as the page's own code may use these names for something else.
  const app = parent;
  const { URL, Element } = window;
  const blocked = new Set();
  const report = () => {
    app.postMessage({ type: '${previewHeightMessage}', height: document.documentElement.scrollHeight }, '*');
    if (blocked.size) app.postMessage({ type: '${previewBlockedMessage}', blocks: [...blocked] }, '*');
  };
  const note = (block) => {
    if (blocked.has(block)) return;
    blocked.add(block);
    report();
  };
  new ResizeObserver(report).observe(document.documentElement);
  addEventListener('load', report);

  document.addEventListener('securitypolicyviolation', ({ effectiveDirective, blockedURI }) => {
    if (effectiveDirective === 'form-action') note('form');
    else if (effectiveDirective === 'connect-src') note('network');
    else if (effectiveDirective === 'img-src' && blockedURI.startsWith('https:')) note('images');
    else if (/^(script|style|font|img|media|frame)-src/.test(effectiveDirective) && /^https?:/.test(blockedURI)) note('files');
  });

  const noteCalls = (owner, name, block) => {
    const original = owner[name];
    owner[name] = function (...args) {
      note(block);
      return original.apply(this, args);
    };
  };
  noteCalls(window, 'fetch', 'network');
  noteCalls(XMLHttpRequest.prototype, 'open', 'network');
  noteCalls(IDBFactory.prototype, 'open', 'storage');
  noteCalls(window, 'open', 'tab');
  noteCalls(window, 'print', 'print');
  for (const name of ['alert', 'confirm', 'prompt']) noteCalls(window, name, 'dialog');

  const noteUses = (owner, name) => {
    const property = Object.getOwnPropertyDescriptor(owner, name);
    if (!property?.get || !property.configurable) return;
    Object.defineProperty(owner, name, {
      ...property,
      get() {
        note('storage');
        return property.get.call(this);
      },
      set: property.set && function (value) {
        note('storage');
        property.set.call(this, value);
      },
    });
  };
  noteUses(window, 'localStorage');
  noteUses(window, 'sessionStorage');
  noteUses(Document.prototype, 'cookie');

  // An address in the page's own folder is invalid here, so it fails without an event.
  addEventListener('load', () => {
    for (const element of document.querySelectorAll('script[src], img[src], link[rel~="stylesheet" i][href]')) {
      const address = element.getAttribute('src') ?? element.getAttribute('href');
      if (address && !URL.canParse(address, document.baseURI)) note('separate');
    }
  });

  const getLinkBlock = (link) => {
    if (!link?.hasAttribute('href')) return;
    if (link.hasAttribute('download')) return 'download';
    const target = link.getAttribute('target') ?? document.querySelector('base[target]')?.getAttribute('target');
    const staysHere = !target || target.toLowerCase() === '_self' ||
      [...document.querySelectorAll('iframe')].some(({ name }) => name === target);
    return staysHere ? undefined : 'tab';
  };
  // A link that is not in the page, as scripts make for a download, sends its click nowhere else.
  const click = HTMLElement.prototype.click;
  HTMLElement.prototype.click = function () {
    const block = !this.isConnected && this.localName === 'a' && getLinkBlock(this);
    if (block) note(block);
    return click.call(this);
  };

  // Only once the page's own handlers have run is it known whether they took over.
  const noteUnhandled = (type, getBlock) =>
    addEventListener(type, (event) => {
      const block = getBlock(event);
      if (block) setTimeout(() => event.defaultPrevented || note(block));
    }, true);
  // A submit event that the page made itself never sends the form.
  noteUnhandled('submit', ({ isTrusted, target, submitter }) =>
    isTrusted && (submitter?.getAttribute('formmethod') ?? target.getAttribute('method'))?.toLowerCase() !== 'dialog' && 'form');
  noteUnhandled('click', ({ target }) =>
    target instanceof Element && getLinkBlock(target.closest('a[href]')));
})();</script>`;

/**
 * The document an HTML block runs as. Everything ahead of the reply's code is parsed first, so the
 * policy is in force before any of its scripts run. The base keeps in-page links such as
 * `#section` inside the preview instead of resolving against the app's URL.
 */
export const buildHtmlPreviewDocument = (code: string, { remoteImages = false } = {}) =>
  [
    '<!doctype html>',
    '<base href="about:srcdoc">',
    `<meta http-equiv="Content-Security-Policy" content="${getHtmlPreviewPolicy({ remoteImages })}">`,
    '<meta name="referrer" content="no-referrer">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    previewReporter,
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

/** What the preview said it blocked. The page can send this too, so only known names count. */
export const readPreviewBlocks = (data: unknown): PreviewBlock[] => {
  if (!data || typeof data !== 'object') return [];
  const { type, blocks } = data as { type?: unknown; blocks?: unknown };
  if (type !== previewBlockedMessage || !Array.isArray(blocks)) return [];
  return (['images', ...Object.keys(blockedActions)] as PreviewBlock[]).filter((block) =>
    blocks.includes(block)
  );
};

/** Tells the person why parts of the page may not work, or nothing when only images are blocked. */
export const describePreviewBlocks = (blocks: readonly PreviewBlock[]) => {
  const actions = blocks.flatMap((block) => (block === 'images' ? [] : [blockedActions[block]]));
  if (!actions.length) return undefined;
  const list = new Intl.ListFormat('en-US').format(actions);
  return `This page tried to ${list}. Previews block that.`;
};
