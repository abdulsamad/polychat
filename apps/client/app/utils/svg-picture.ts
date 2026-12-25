/**
 * Draws an SVG as a bitmap, for a file others open. Some small SVGs take a browser minutes to draw,
 * and no check of their code finds them all, so only what was drawn in time leaves the app. The
 * sandboxed frame has a process of its own in Chrome; other browsers share the page's, where such a
 * drawing can still hold the page up.
 */
const MAX_SIDE = 1_600;
const SHARP_SIDE = 1_200;
/** Lets a drawing that fades or draws itself in arrive. */
const ANIMATION_MS = 1_500;

const PICTURE = /^data:image\/(?:webp|png);base64,[A-Za-z0-9+/]+=*$/;

const FRAME = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:"><body style="margin:0"><script>
onmessage = ({ data: { src, width, height, wait }, ports: [port] }) => {
  const image = new Image();
  image.width = width;
  image.height = height;
  image.onerror = () => port.postMessage('');
  image.onload = () => setTimeout(() => {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      canvas.getContext('2d').drawImage(image, 0, 0, width, height);
      port.postMessage(canvas.toDataURL('image/webp', 0.92));
    } catch { port.postMessage(''); }
  }, wait);
  image.src = src;
  document.body.append(image);
};
</script>`;

export const drawSvgPicture = async (
  { src, width, height }: { src: string; width: number; height: number },
  { room, isAnimated, signal }: { room: Element; isAnimated: boolean; signal: AbortSignal }
) => {
  signal.throwIfAborted();
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.tabIndex = -1;
  frame.style.cssText = 'display:block;width:100%;height:800px;border:0';
  frame.srcdoc = FRAME;
  const { port1, port2 } = new MessageChannel();
  const longest = Math.max(width, height);
  const scale = Math.min(MAX_SIDE / longest, Math.max(2, SHARP_SIDE / longest));
  const toPixels = (length: number) => Math.max(1, Math.round(length * scale));
  try {
    const picture = await new Promise<unknown>((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      port1.onmessage = ({ data }) => resolve(data);
      frame.onload = () =>
        frame.contentWindow?.postMessage(
          {
            src,
            width: toPixels(width),
            height: toPixels(height),
            wait: isAnimated ? ANIMATION_MS : 0,
          },
          '*',
          [port2]
        );
      room.append(frame);
    });
    if (typeof picture !== 'string' || !PICTURE.test(picture)) {
      throw new Error('The browser could not draw it');
    }
    return picture;
  } finally {
    frame.remove();
    port1.close();
  }
};
