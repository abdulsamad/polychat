/**
 * The bytes of a base64 data URL. With `maxBytes`, at least that many of its first ones, or all of a
 * shorter file.
 */
export const decodeDataUrl = (dataUrl: string, maxBytes = Infinity) => {
  const start = dataUrl.indexOf(',') + 1;
  // Four characters hold three bytes, so a cut after a multiple of four is clean.
  const head = dataUrl.slice(start, start + Math.ceil(maxBytes / 3) * 4);
  // Line breaks, which an imported chat may have, would shift that cut.
  const binary = atob(/\s/.test(head) ? dataUrl.slice(start) : head);
  // `Uint8Array.from` with a function is about 20 times slower, seconds for a large file.
  const bytes = new Uint8Array(binary.length);
  for (let at = 0; at < binary.length; at += 1) bytes[at] = binary.charCodeAt(at);
  return bytes;
};
