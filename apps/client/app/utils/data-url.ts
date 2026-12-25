/** A picture from elsewhere may be written as plain text instead. */
export const isBase64Url = (url: string) => /^data:[^,]*;base64,/i.test(url);

/** Four characters hold three bytes, so a cut after a multiple of four is clean. */
const PIECE_CHARS = 1024 * 1024;

/**
 * The bytes of a base64 data URL. With `maxBytes`, at least that many of its first ones, or all of a
 * shorter file. In pieces, so a large file is never in memory a third time as text.
 */
export const decodeDataUrl = (dataUrl: string, maxBytes = Infinity): Uint8Array<ArrayBuffer> => {
  const start = dataUrl.indexOf(',') + 1;
  const end = Math.min(dataUrl.length, start + Math.ceil(maxBytes / 3) * 4);
  const padding = /=*$/.exec(dataUrl.slice(Math.max(start, end - 2), end))![0].length;
  const bytes = new Uint8Array(Math.floor(((end - start - padding) * 3) / 4));
  let size = 0;
  try {
    for (let from = start; from < end; from += PIECE_CHARS) {
      const binary = atob(dataUrl.slice(from, Math.min(from + PIECE_CHARS, end)));
      if (size + binary.length > bytes.length) throw new Error('Not base64');
      // `Uint8Array.from` with a function is about 20 times slower, seconds for a large file.
      for (let at = 0; at < binary.length; at += 1) bytes[size + at] = binary.charCodeAt(at);
      size += binary.length;
    }
    if (size < bytes.length) throw new Error('Not base64');
    return bytes;
  } catch (error) {
    // Line breaks, which an imported chat may have, shift the cuts.
    const packed = dataUrl.slice(start).replace(/\s+/g, '');
    if (packed.length === dataUrl.length - start) throw error;
    return decodeDataUrl(`,${packed}`, maxBytes);
  }
};
