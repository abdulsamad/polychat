/** Files of their own on this site, each loaded when a PDF names it. */
const addresses = import.meta.glob<string>('/node_modules/pdfjs-dist/cmaps/*.bcmap', {
  query: '?url&no-inline',
  import: 'default',
  eager: true,
  exhaustive: true,
});

export const readCharMap = async (filename: string) => {
  const address = addresses[`/node_modules/pdfjs-dist/cmaps/${filename}`];
  const response = address && (await fetch(address));
  if (!response || !response.ok) throw new Error(`No character map ${filename}`);
  return new Uint8Array(await response.arrayBuffer());
};
