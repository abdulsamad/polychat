/** pdf.js and a worker of its own for one file. It is large, so it loads only when a PDF is read. */
export const loadPdfJs = async () => {
  const [pdfjs, { default: address }] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]);
  return { pdfjs, worker: new Worker(address, { type: 'module' }) };
};
