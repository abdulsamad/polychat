import { readCharMap } from '@/utils/pdf-text/char-maps';

/** The decoders that scans need, and the two symbol fonts that no system is sure to have. */
const addresses = import.meta.glob<string>(
  [
    '/node_modules/pdfjs-dist/wasm/{jbig2,openjpeg}.wasm',
    '/node_modules/pdfjs-dist/standard_fonts/Foxit{Symbol,Dingbats}.pfb',
  ],
  { query: '?url&no-inline', import: 'default', eager: true, exhaustive: true }
);

const folders: Record<string, string> = { wasmUrl: 'wasm', standardFontDataUrl: 'standard_fonts' };

/** What pdf.js asks for while it draws, each a file of its own on this site. */
export const readPdfData = async (kind: string, filename: string) => {
  if (kind === 'cMapUrl') return readCharMap(filename);
  const address = addresses[`/node_modules/pdfjs-dist/${folders[kind]}/${filename}`];
  const response = address && (await fetch(address));
  if (!response || !response.ok) throw new Error(`No PDF data ${filename}`);
  return new Uint8Array(await response.arrayBuffer());
};
