/**
 * Mermaid for a hidden frame whose policy lets nothing load, since a diagram can name pictures on
 * other sites and an export draws it without a press. The frame runs this module by its own address,
 * so import nothing here that has an effect in the app.
 */
type Mermaid = (typeof import('mermaid'))['default'];

const READY = 'mermaid-ready';
const FAILED = 'mermaid-failed';
const FRAME_ATTRIBUTE = 'data-mermaid-frame';

const holder = window.frameElement;
if (holder?.hasAttribute(FRAME_ATTRIBUTE)) {
  void import('mermaid').then(
    (module) => holder.dispatchEvent(new CustomEvent<Mermaid>(READY, { detail: module.default })),
    () => holder.dispatchEvent(new Event(FAILED))
  );
}

/** Adds the frame, and resolves once Mermaid is ready in it. */
export const addMermaidFrame = (room: Element) => {
  const frame = document.createElement('iframe');
  frame.setAttribute(FRAME_ATTRIBUTE, '');
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
  frame.tabIndex = -1;
  frame.style.cssText = 'display:block;width:100%;height:800px;border:0';
  const policy = `default-src 'none'; script-src ${window.location.origin}; style-src 'unsafe-inline'`;
  frame.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="${policy}"><body><script type="module" src="${encodeURI(import.meta.url)}"></script>`;
  const ready = new Promise<Mermaid>((resolve, reject) => {
    frame.addEventListener(FAILED, () => reject(new Error('Mermaid did not load')), { once: true });
    frame.addEventListener(READY, (event) => resolve((event as CustomEvent<Mermaid>).detail), {
      once: true,
    });
  });
  room.append(frame);
  return { frame, ready };
};
