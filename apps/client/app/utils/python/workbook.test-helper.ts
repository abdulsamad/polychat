import { deflateRawSync } from 'node:zlib';

/** A zip file of these parts, enough of one for the reader (it checks no checksums). */
export const zip = (parts: Record<string, string | Uint8Array>) => {
  const files: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(parts)) {
    const bytes = Buffer.from(content as Uint8Array);
    const packed = deflateRawSync(bytes);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(bytes.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    files.push(local, Buffer.from(name), packed);
    directory.push(central, Buffer.from(name));
    offset += 30 + name.length + packed.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(parts).length, 10);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...files, ...directory, end]));
};

export const relations = (list: [id: string, type: string, target: string][]) =>
  `<Relationships>${list.map(([id, type, target]) => `<Relationship Id="${id}" Type="http://x/${type}" Target="${target}"/>`).join('')}</Relationships>`;

/** A Word file of these paragraphs. */
export const wordFile = (paragraphs: readonly string[], more = '') =>
  zip({
    'word/document.xml': `<w:document><w:body>${paragraphs.map((text) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`).join('')}${more}</w:body></w:document>`,
  });

/** A workbook as Excel lays one out, from the XML inside each sheet's `sheetData`. */
export const workbook = (
  sheets: { name: string; data: string; state?: string; before?: string; after?: string }[],
  { shared = '', styles = '', settings = '', theme = '' } = {}
) =>
  zip({
    '_rels/.rels': relations([['rId1', 'officeDocument', 'xl/workbook.xml']]),
    'xl/workbook.xml': `<workbook>${settings}<sheets>${sheets.map(({ name, state = 'visible' }, at) => `<sheet name="${name}" sheetId="${at + 1}" state="${state}" r:id="s${at}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': relations([
      ...sheets.map((_, at): [string, string, string] => [
        `s${at}`,
        'worksheet',
        at % 2 ? `/xl/worksheets/sheet${at}.xml` : `worksheets/sheet${at}.xml`,
      ]),
      ['a', 'sharedStrings', 'sharedStrings.xml'],
      ['b', 'styles', 'styles.xml'],
      ['c', 'theme', 'theme1.xml'],
    ]),
    'xl/sharedStrings.xml': `<sst>${shared}</sst>`,
    'xl/theme1.xml': `<a:theme>${theme}</a:theme>`,
    'xl/styles.xml': `<styleSheet>${styles}</styleSheet>`,
    ...Object.fromEntries(
      sheets.map(({ data, before = '', after = '' }, at) => [
        `xl/worksheets/sheet${at}.xml`,
        `<worksheet><dimension ref="A1:C9"/>${before}<sheetData>${data}</sheetData>${after}</worksheet>`,
      ])
    ),
  });
