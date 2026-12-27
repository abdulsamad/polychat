/** Small PDFs made by hand, so tests say what is in them. */
export interface TestPage {
  /** What the page draws, as PDF operators. */
  content: string;
  /** The page's fonts, as objects by name. */
  fonts?: Record<string, string>;
}

const HELVETICA = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';

export const lines = (...texts: string[]) =>
  `BT /F1 12 Tf 14 TL 72 720 Td ${texts.map((text) => `(${text.replace(/[\\()]/g, '\\$&')}) Tj T*`).join(' ')} ET`;

/** `objects` come after the pages' own, from number `3 + 2 * pages.length`. */
export const makePdf = (pages: readonly (string | TestPage)[], objects: readonly string[] = []) => {
  const list = pages.map((page) => (typeof page === 'string' ? { content: lines(page) } : page));
  const body = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${list.length} /Kids [${list.map((_, at) => `${3 + at * 2} 0 R`).join(' ')}] >>`,
    ...list.flatMap(({ content, fonts = { F1: HELVETICA } }, at) => [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${4 + at * 2} 0 R /Resources << /Font << ${Object.entries(
        fonts
      )
        .map(([name, font]) => `/${name} ${font}`)
        .join(' ')} >> >> >>`,
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    ]),
    ...objects,
  ];
  let file = '%PDF-1.7\n';
  const places = body.map((object, at) => {
    const place = file.length;
    file += `${at + 1} 0 obj\n${object}\nendobj\n`;
    return place;
  });
  const start = file.length;
  file += `xref\n0 ${body.length + 1}\n0000000000 65535 f \n${places.map((place) => `${String(place).padStart(10, '0')} 00000 n \n`).join('')}`;
  file += `trailer\n<< /Size ${body.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
  return Uint8Array.from(file, (char) => char.charCodeAt(0));
};
