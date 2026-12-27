// Bundle with esbuild, then run node's test runner (see chat-context.test.ts for the command).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { hasWords, readDocument, type DocumentPiece } from './document-text';
import { relations, zip } from './workbook.test-helper';

type Link = [id: string, type: string, target: string];

const word = (body: string, parts: Record<string, string> = {}, links: Link[] = []) =>
  zip({
    '_rels/.rels': relations([['r', 'officeDocument', 'word/document.xml']]),
    'word/document.xml': `<w:document><w:body>${body}</w:body></w:document>`,
    'word/_rels/document.xml.rels': relations([
      ['a', 'styles', 'styles.xml'],
      ['b', 'numbering', 'numbering.xml'],
      ['c', 'footnotes', 'footnotes.xml'],
      ['d', 'comments', 'comments.xml'],
      ...links,
    ]),
    ...parts,
  });

const slides = (
  list: { xml: string; links?: Link[]; show?: string }[],
  parts: Record<string, string> = {}
) =>
  zip({
    '_rels/.rels': relations([['r', 'officeDocument', 'ppt/presentation.xml']]),
    // Listed the other way round in the relations, whose order means nothing.
    'ppt/presentation.xml': `<p:presentation>${list.map((_, at) => `<p:sldId id="${at}" r:id="s${at}"/>`).join('')}</p:presentation>`,
    'ppt/_rels/presentation.xml.rels': relations([
      ...list.map((_, at): Link => [`s${at}`, 'slide', `slides/slide${at}.xml`]).reverse(),
      ['x', 'commentAuthors', 'commentAuthors.xml'],
    ]),
    ...Object.fromEntries(
      list.flatMap(({ xml, links = [], show = '1' }, at) => [
        [`ppt/slides/slide${at}.xml`, `<p:sld show="${show}">${xml}</p:sld>`],
        [`ppt/slides/_rels/slide${at}.xml.rels`, relations(links)],
      ])
    ),
    ...parts,
  });

const readWord = async (body: string, parts?: Record<string, string>, links?: Link[]) =>
  readDocument(word(body, parts, links), 'word', 100_000);
const readSlides = async (...args: Parameters<typeof slides>) =>
  readDocument(slides(...args), 'powerpoint', 100_000);

const run = (text: string, properties = '') =>
  `<w:r><w:rPr>${properties}</w:rPr><w:t>${text}</w:t></w:r>`;
const p = (text: string, properties = '') =>
  `<w:p><w:pPr>${properties}</w:pPr>${text.startsWith('<') ? text : run(text)}</w:p>`;
const item = (text: string, list: number, level?: number) =>
  p(
    text,
    `<w:numPr>${level === undefined ? '' : `<w:ilvl w:val="${level}"/>`}<w:numId w:val="${list}"/></w:numPr>`
  );
const cell = (content: string, properties = '') =>
  `<w:tc><w:tcPr>${properties}</w:tcPr>${content}</w:tc>`;
const table = (...rows: string[][]) =>
  `<w:tbl>${rows.map((cells) => `<w:tr>${cells.join('')}</w:tr>`).join('')}</w:tbl>`;

const level = (at: number, format: string, text: string, more = '') =>
  `<w:lvl w:ilvl="${at}"><w:start w:val="1"/><w:numFmt w:val="${format}"/>${more}<w:lvlText w:val="${text}"/></w:lvl>`;
const numbering = `<w:numbering>
  <w:abstractNum w:abstractNumId="0">${level(0, 'decimal', '%1.', '<w:pStyle w:val="Clause"/>')}${level(1, 'decimal', '%1.%2')}${level(2, 'lowerLetter', '(%3)')}${level(3, 'upperRoman', '%4)')}</w:abstractNum>
  <w:abstractNum w:abstractNumId="1">${level(0, 'bullet', '\uf0b7')}${level(1, 'bullet', 'o')}</w:abstractNum>
  <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
  <w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>
  <w:num w:numId="3"><w:abstractNumId w:val="0"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>
</w:numbering>`;
const styles = `<w:styles>
  <w:style w:styleId="T"><w:name w:val="Title"/></w:style>
  <w:style w:styleId="berschrift2"><w:name w:val="heading 2"/><w:basedOn w:val="T"/></w:style>
  <w:style w:styleId="Mine"><w:name w:val="My own"/><w:basedOn w:val="berschrift2"/></w:style>
  <w:style w:styleId="Clause"><w:name w:val="Clause"/><w:pPr><w:outlineLvl w:val="0"/><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr></w:style>
</w:styles>`;

test('headings come from the styles, whatever language they are named in, and the outline', async () => {
  const { text } = await readWord(
    [
      p('Lease', '<w:pStyle w:val="T"/>'),
      p('Teil', '<w:pStyle w:val="berschrift2"/>'),
      p('Derived', '<w:pStyle w:val="Mine"/>'),
      p('Deep', '<w:outlineLvl w:val="8"/>'),
      p('Body', '<w:outlineLvl w:val="9"/>'),
    ].join(''),
    { 'word/styles.xml': styles }
  );
  assert.equal(text, '# Lease\n\n## Teil\n\n## Derived\n\n###### Deep\n\nBody');
});

test('clauses and lists get the numbers Word shows, which the text itself lacks', async () => {
  const { text } = await readWord(
    [
      p('Rent', '<w:pStyle w:val="Clause"/>'),
      item('Monthly', 1, 1),
      item('By bank', 1, 2),
      item('In cash', 1, 2),
      p('Term', '<w:pStyle w:val="Clause"/>'),
      p('Plain text between'),
      item('Two years', 1, 1),
      item('Again', 1, 2),
      item('Bullet', 2, 0),
      item('Inside', 2, 1),
      item('Starts over', 3, 0),
      p('Taken out', '<w:pStyle w:val="Clause"/><w:numPr><w:numId w:val="0"/></w:numPr>'),
    ].join(''),
    { 'word/styles.xml': styles, 'word/numbering.xml': numbering }
  );
  assert.equal(
    text,
    [
      '# 1. Rent\n',
      '  1.1 Monthly',
      '    (a) By bank',
      '    (b) In cash\n',
      '# 2. Term\n',
      'Plain text between\n',
      '  2.1 Two years',
      '    (a) Again',
      '- Bullet',
      '  - Inside',
      '1. Starts over\n',
      '# Taken out',
    ].join('\n')
  );
});

test('tables keep their columns with merged cells, tables inside cells and pipes', async () => {
  const { text } = await readWord(
    table(
      [cell(p('Plan')), cell(p('Price'), '<w:gridSpan w:val="2"/>')],
      [cell(p('Pro'), '<w:vMerge w:val="restart"/>'), cell(p('a|b')), cell(p('x') + p('y'))],
      [cell(p(''), '<w:vMerge/>'), cell(table([cell(p('in')), cell(p('ner'))])), cell(p('z'))]
    )
  );
  assert.equal(
    text,
    [
      '| Plan | Price | [as left] |',
      '| --- | --- | --- |',
      '| Pro | a\\|b | x<br>y |',
      '| [as above] | [Table: in / ner] | z |',
    ].join('\n')
  );
  // One that only draws a frame around text.
  assert.equal((await readWord(table([cell(p('One') + p('Two'))]))).text, 'One\n\nTwo');
});

test('a heading over several columns gives each a name, but a title over them all does not', async () => {
  const wide = (text: string, span: number) => cell(p(text), `<w:gridSpan w:val="${span}"/>`);
  const row = ['1', '2', '3'].map((text) => cell(p(text)));
  const read = async (...head: string[]) => (await readWord(table(head, row))).text.split('\n')[0];
  assert.equal(await read(wide('2025', 2), cell(p('All'))), '| 2025 | [as left] | All |');
  assert.equal(await read(wide('Prices', 3)), '| Prices |  |  |');
  assert.equal(await read(cell(p('')), wide('Details', 2)), '|  | Details |  |');
});

test('tracked changes, comments, footnotes and struck text are marked where they are', async () => {
  const { text, hasChanges, authors } = await readWord(
    p(
      `${run('Pay ')}<w:del w:author="Ana"><w:r><w:delText>30</w:delText></w:r></w:del><w:ins w:author="Bo">${run('45')}</w:ins>${run(' days')}<w:r><w:footnoteReference w:id="2"/></w:r>${run('. ')}${run('Old', '<w:strike/>')}${run(' New', '<w:strike w:val="0"/>')}<w:r><w:commentReference w:id="7"/></w:r>`
    ) + p('Next'),
    {
      'word/footnotes.xml': `<w:footnotes><w:footnote w:id="0">${p('')}</w:footnote><w:footnote w:id="2">${p('Working days')}</w:footnote></w:footnotes>`,
      'word/comments.xml': `<w:comments><w:comment w:id="7" w:author="Ana">${p('Is this')}${p('right?')}</w:comment></w:comments>`,
    }
  );
  assert.equal(
    text,
    'Pay {--30--}{++45++} days[^1]. ~~Old~~ New [Comment by Ana: Is this right?]\n\n[^1]: Working days\n\nNext'
  );
  assert.equal(hasChanges, true);
  assert.deepEqual([...authors], ['Ana', 'Bo']);
});

test('a comment says which words it is about', async () => {
  const about = (id: number, text: string) =>
    `<w:commentRangeStart w:id="${id}"/>${text}<w:commentRangeEnd w:id="${id}"/><w:r><w:commentReference w:id="${id}"/></w:r>`;
  const { text } = await readWord(
    p(run('Pay in ') + about(1, run('30 ') + run('days')) + run(' or less.')) +
      p(about(2, run('Long '.repeat(40)))),
    {
      'word/comments.xml': `<w:comments><w:comment w:id="1" w:author="Ana">${p('45?')}</w:comment><w:comment w:id="2">${p('Cut')}</w:comment></w:comments>`,
    }
  );
  assert.equal(
    text,
    `Pay in 30 days [Comment by Ana on "30 days": 45?] or less.\n\n${'Long '.repeat(40)} [Comment on "${'Long '.repeat(16)}...": Cut]`
  );
});

test('text boxes, content controls, fields and links are read once, without their machinery', async () => {
  const box = `<w:txbxContent>${p('In the box')}</w:txbxContent>`;
  const { text } = await readWord(
    [
      `<w:p>${run('Before')}<w:r><mc:AlternateContent><mc:Choice><w:drawing><wp:docPr descr=""/>${box}</w:drawing></mc:Choice><mc:Fallback><w:pict>${box}</w:pict></mc:Fallback></mc:AlternateContent></w:r></w:p>`,
      `<w:sdt><w:sdtPr><w:tag w:val="t"/></w:sdtPr><w:sdtContent>${p('Controlled')}</w:sdtContent></w:sdt>`,
      `<w:p><w:r><w:instrText>HYPERLINK "https://example.com/?q=secret"</w:instrText></w:r><w:hyperlink r:id="z">${run('a link')}</w:hyperlink></w:p>`,
      `<w:p><w:pPr><w:tabs><w:tab w:val="left"/></w:tabs></w:pPr><w:r><w:t>a</w:t><w:tab/><w:t>b</w:t><w:br/><w:t>c</w:t><w:noBreakHyphen/><w:sym w:char="F0FE"/></w:r></w:p>`,
      p('<w:r><w:rPr><w:vanish/></w:rPr><w:t>secret note</w:t></w:r>'),
      `<w:p>${run('\u0645\u0631\u062d\u0628\u0627 \u05e9\u05dc\u05d5\u05dd', '<w:rtl/>')}</w:p>`,
    ].join('')
  );
  assert.equal(
    text,
    'Before\n\n[Text box: In the box]\n\nControlled\n\na link\n\na\tb\nc-\u2612\n\n\u0645\u0631\u062d\u0628\u0627 \u05e9\u05dc\u05d5\u05dd'
  );
});

test('text hidden in the file is left out and said to be', async () => {
  const hidden = p('<w:r><w:rPr><w:vanish/></w:rPr><w:t>secret</w:t></w:r>');
  const read = await readWord(p('Seen') + hidden);
  assert.deepEqual([read.text, read.hasHiddenText], ['Seen', true]);
  assert.equal((await readWord(p('Seen'))).hasHiddenText, false);
});

test('equations are written on one line', async () => {
  const m = (text: string) => `<m:r><m:t>${text}</m:t></m:r>`;
  const { text } = await readWord(
    `<w:p><m:oMath>${m('x=')}<m:f><m:num>${m('a')}</m:num><m:den>${m('b')}</m:den></m:f>${m('+')}<m:rad><m:deg/><m:e>${m('c')}</m:e></m:rad>${m('+')}<m:sSup><m:e>${m('d')}</m:e><m:sup>${m('2')}</m:sup></m:sSup><m:nary><m:naryPr><m:chr m:val="\u2211"/></m:naryPr><m:sub/><m:sup/><m:e>${m('i')}</m:e></m:nary><m:d><m:dPr><m:begChr m:val="["/><m:endChr m:val="]"/></m:dPr><m:e>${m('y')}</m:e></m:d></m:oMath></w:p>`
  );
  assert.equal(text, 'x=(a)/(b)+sqrt(c)+d^(2)\u2211i[y]');
});

test('headers and footers come once, at the top, without bare page numbers', async () => {
  const { text } = await readWord(
    p('Body'),
    {
      'word/h1.xml': `<w:hdr>${p('Draft 3')}</w:hdr>`,
      'word/h2.xml': `<w:hdr>${p('Draft 3')}</w:hdr>`,
      'word/f1.xml': `<w:ftr>${p('Page 2 of 9')}</w:ftr>`,
    },
    [
      ['h1', 'header', 'h1.xml'],
      ['h2', 'header', 'h2.xml'],
      ['f1', 'footer', 'f1.xml'],
    ]
  );
  assert.equal(text, '[Page header: Draft 3]\n\nBody');
});

const chart = `<c:chartSpace><c:chart><c:title><a:t>Sales</a:t></c:title><c:plotArea><c:bar3DChart>${[
  'North',
  'South',
]
  .map(
    (name, at) =>
      `<c:ser><c:tx><c:strCache><c:pt idx="0"><c:v>${name}</c:v></c:pt></c:strCache></c:tx><c:cat><c:strCache><c:pt idx="0"><c:v>Q1</c:v></c:pt><c:pt idx="1"><c:v>Q2</c:v></c:pt></c:strCache></c:cat><c:val><c:numRef><c:f>S!B2</c:f><c:numCache><c:formatCode>General</c:formatCode><c:pt idx="${at}"><c:v>1.5</c:v></c:pt></c:numCache></c:numRef></c:val></c:ser>`
  )
  .join(
    ''
  )}</c:bar3DChart><c:valAx><c:title><a:t>Axis</a:t></c:title></c:valAx></c:plotArea></c:chart></c:chartSpace>`;
const chartTable = [
  '[Bar chart: Sales]',
  '|  | North | South |',
  '| --- | --- | --- |',
  '| Q1 | 1.5 |  |',
  '| Q2 |  | 1.5 |',
].join('\n');

test('pictures are counted and marked, and charts and diagrams give their content', async () => {
  const drawing = (inside: string, alt = '') =>
    `<w:r><w:drawing><wp:docPr descr="${alt}"/>${inside}</w:drawing></w:r>`;
  const picture = '<pic:pic><pic:cNvPr name="1.png"/><a:blip r:embed="q"/></pic:pic>';
  const { text, pictures } = await readWord(
    [
      `<w:p>${drawing(picture, 'The harbor')}</w:p>`,
      `<w:p>${drawing(picture, 'C:\\scan 1.png')}</w:p><w:p>${drawing(picture)}</w:p>`,
      `<w:p>${drawing('<c:chart r:id="g"/>')}</w:p>`,
      `<w:p>${drawing('<dgm:relIds r:dm="d1" r:lo="d2"/>')}</w:p>`,
    ].join(''),
    {
      'word/chart.xml': chart,
      'word/data.xml':
        '<dgm:pt><a:t>Plan</a:t></dgm:pt><dgm:pt/><dgm:pt><a:t>Do</a:t><a:t>ne</a:t></dgm:pt>',
    },
    [
      ['g', 'chart', 'chart.xml'],
      ['d1', 'diagramData', 'data.xml'],
    ]
  );
  assert.equal(pictures, 3);
  assert.equal(
    text,
    `[Picture: The harbor]\n\n[2 pictures]\n\n${chartTable}\n\n[Diagram: Plan; Done]`
  );
});

test('a chart with more numbers than fit says so', async () => {
  const points = (count: number) =>
    `<c:chart><c:lineChart><c:ser><c:val>${Array.from({ length: count }, (_, at) => `<c:pt idx="${at}"><c:v>7</c:v></c:pt>`).join('')}</c:val></c:ser></c:lineChart></c:chart>`;
  const read = async (count: number) =>
    (
      await readWord('<w:p><c:chart r:id="g"/></w:p>', { 'word/chart.xml': points(count) }, [
        ['g', 'chart', 'chart.xml'],
      ])
    ).text;
  assert.match(await read(201), /\| 200 \| 7 \|\n\[The chart has more numbers than these\]$/);
  assert.match(await read(200), /\| 200 \| 7 \|$/);
});

test('notes and list numbers are found behind megabytes of others', async () => {
  const filler = '<w:x w:val="nothing to see"/>'.repeat(80_000);
  const { text } = await readWord(
    `${item('Rent', 1, 0)}<w:p>${run('See')}<w:r><w:footnoteReference w:id="2"/></w:r></w:p>`,
    {
      'word/numbering.xml': numbering.replace('<w:num w:numId="1">', `${filler}$&`),
      'word/footnotes.xml': `<w:footnotes>${filler}<w:footnote w:id="2">${p('Last')}</w:footnote></w:footnotes>`,
    }
  );
  assert.equal(text, '1. Rent\n\nSee[^1]\n\n[^1]: Last');
});

test('text in boxes counts once towards the limit', async () => {
  const box = (text: string) =>
    `<w:p><w:r><w:drawing><w:txbxContent>${p(text)}</w:txbxContent></w:drawing></w:r></w:p>`;
  const read = await readDocument(word(box('a'.repeat(700)) + p('End')), 'word', 1_000);
  assert.deepEqual([read.isWhole, read.text.slice(-3)], [true, 'End']);
});

const shape = (type: string | undefined, ...paragraphs: string[]) =>
  `<p:sp><p:nvPr>${type === undefined ? '' : `<p:ph ${type && `type="${type}"`}/>`}</p:nvPr><p:txBody>${paragraphs.join('')}</p:txBody></p:sp>`;
const line = (text: string, properties = '', attributes = '') =>
  `<a:p><a:pPr ${attributes}>${properties}</a:pPr><a:r><a:t>${text}</a:t></a:r></a:p>`;

test('slides come in the order they are shown, with title, lists, notes and hidden ones marked', async () => {
  const { text } = await readSlides(
    [
      {
        xml: [
          shape('', line('Buy'), line('More', '', 'lvl="1"'), line('Plain', '<a:buNone/>')),
          shape('ctrTitle', line('Plan')),
          shape('sldNum', line('1')),
          `<p:grpSp><p:grpSp>${shape(undefined, line('In a group'))}</p:grpSp></p:grpSp>`,
          shape(
            undefined,
            line('First', '<a:buAutoNum type="alphaLcParenR"/>'),
            line('Second', '<a:buAutoNum type="alphaLcParenR"/>')
          ),
        ].join(''),
        links: [
          ['n', 'notesSlide', '../notesSlides/n.xml'],
          ['c', 'comments', '../comments/c.xml'],
        ],
      },
      { xml: shape('title', line('Later')), show: '0' },
      { xml: '<p:pic><p:cNvPr descr="Team"/><a:blip/></p:pic>' },
    ],
    {
      'ppt/notesSlides/n.xml': `<p:notes>${shape('sldImg')}${shape('body', line('Say hello'))}</p:notes>`,
      'ppt/comments/c.xml':
        '<p:cmLst><p:cm authorId="4"><p:text>Shorter?</p:text></p:cm></p:cmLst>',
      'ppt/commentAuthors.xml': '<p:cmAuthorLst><p:cmAuthor id="4" name="Ana"/></p:cmAuthorLst>',
    }
  );
  assert.equal(
    text,
    [
      '## Slide 1: Plan',
      '- Buy\n  - More',
      'Plain',
      'In a group',
      'a) First\nb) Second',
      'Speaker notes: Say hello',
      '[Comment by Ana: Shorter?]',
      '## Slide 2 (hidden): Later',
      '## Slide 3',
      '[Picture: Team]',
    ].join('\n\n')
  );
});

test('alike shapes side by side on a slide are read from the left, whatever order they were drawn in', async () => {
  const at = (x: number, y: number, ...lines: string[]) =>
    shape(undefined, ...lines.map((text) => line(text))).replace(
      '<p:txBody>',
      `<p:spPr><a:xfrm><a:off x="${x * 914_400}" y="${y * 914_400}"/></a:xfrm></p:spPr>$&`
    );
  const read = async (...shapes: string[]) =>
    (await readSlides([{ xml: shapes.join('') }])).text.split('\n\n').slice(1);
  assert.deepEqual(
    await read(at(0, 1, 'Plan'), at(7, 2, '3', 'Ship'), at(4, 2, '2', 'Test'), at(1, 2, '1')),
    ['Plan', '1', '2', 'Test', '3', 'Ship']
  );
  const sized = (xml: string) => xml.replace('</a:xfrm>', '<a:ext cx="9" cy="9"/>$&');
  assert.deepEqual(await read(sized(at(7, 2, 'wide')), at(1, 2, 'a')), ['wide', 'a']);
  assert.deepEqual(await read(sized(at(7, 2, 'b')), sized(at(1, 2, 'a'))), ['a', 'b']);
  assert.deepEqual(await read(sized(at(7, 2, 'b')), sized(at(1, 3, 'a'))), ['b', 'a']);
  // Rows of their own, or in a group that measures from elsewhere, stay as they are.
  const group = `<p:grpSp>${at(1, 2, 'In')}</p:grpSp>`;
  assert.deepEqual(await read(at(7, 3, 'b'), at(1, 2, 'a')), ['b', 'a']);
  assert.deepEqual(await read(at(7, 2, 'b'), group, at(1, 2, 'a')), ['b', 'In', 'a']);
  // Hebrew and Arabic start at the right.
  assert.deepEqual(await read(at(7, 2, '\u05d0'), at(1, 2, '\u05d1')), ['\u05d0', '\u05d1']);
});

test('tables and charts of slides keep their numbers', async () => {
  const td = (text: string, attributes = '') =>
    `<a:tc ${attributes}><a:txBody>${line(text)}</a:txBody></a:tc>`;
  const { text } = await readSlides(
    [
      {
        xml: `<a:tbl><a:tr>${td('Region', 'gridSpan="2"')}${td('', 'hMerge="1"')}</a:tr><a:tr>${td('North', 'rowSpan="2"')}${td('5')}</a:tr><a:tr>${td('', 'vMerge="1"')}${td('6')}</a:tr></a:tbl><c:chart r:id="g"/>`,
        links: [['g', 'chart', '../charts/c.xml']],
      },
    ],
    { 'ppt/charts/c.xml': chart }
  );
  assert.equal(
    text,
    `## Slide 1\n\n| Region |  |\n| --- | --- |\n| North | 5 |\n| [as above] | 6 |\n\n${chartTable}`
  );
});

test('the strict format reads the same and is noted, as the Python libraries refuse it', async () => {
  const strict = zip({
    '_rels/.rels':
      '<R><Relationship Id="r" Type="http://purl.oclc.org/ooxml/officeDocument/relationships/officeDocument" Target="word/document.xml"/></R>',
    'word/document.xml': `<w:document><w:body>${p('Strict')}</w:body></w:document>`,
  });
  const read = await readDocument(strict, 'word', 1_000);
  assert.deepEqual([read.text, read.isStrict], ['Strict', true]);
  assert.equal((await readWord(p('Usual'))).isStrict, false);
});

test('a cut says so, also in the middle of a table, and never splits an emoji', async () => {
  const cut = await readDocument(word(p('\u{1f600}'.repeat(50))), 'word', 3);
  assert.deepEqual([cut.text, cut.isWhole], ['\u{1f600}', false]);
  const rows = Array.from({ length: 1_000 }, (_, at) => [cell(p(`row ${at}`)), cell(p('x'))]);
  const long = await readDocument(word(table(...rows)), 'word', 500);
  assert.match(long.text, /^\| row 0 \| x \|\n\| --- \| --- \|\n\| row 1 \| x \|/);
  assert.deepEqual([long.text.length, long.isWhole], [500, false]);
  const deck = Array.from({ length: 50 }, (_, at) => ({ xml: shape('title', line(`T${at}`)) }));
  const short = await readDocument(slides(deck), 'powerpoint', 100);
  assert.deepEqual([short.isWhole, short.text.length], [false, 100]);
});

test('files that unpack to far more than their size are given up on, quickly', async () => {
  const startedAt = performance.now();
  const bombs = {
    'no end to a text': p('a'.repeat(60_000_000)),
    'no end to the space between tags': ' '.repeat(60_000_000) + p('x'),
    'no end to empty paragraphs': '<w:p/>'.repeat(6_000_000) + p('x'),
    'no end to nesting': '<w:tbl><w:tr><w:tc>'.repeat(200_000),
  };
  for (const [name, body] of Object.entries(bombs)) {
    await assert.rejects(readDocument(word(body), 'word', 100_000), name);
  }
  // Small in the file and huge as a table: a million columns, or levels, that nothing is in.
  const wide = `<w:tr>${cell(p('x'), '<w:gridSpan w:val="1000000"/>')}</w:tr>`;
  const { text } = await readWord(`<w:tbl>${wide.repeat(5_000)}</w:tbl>`);
  assert.equal(text.length, 100_000);
  const deep = await readWord(item('x', 1, 99_999_999), { 'word/numbering.xml': numbering });
  assert.equal(deep.text, 'x');
  const charts = Array.from({ length: 900 }, (_, at): Link => [`g${at}`, 'chart', 'chart.xml']);
  await readWord(p('x'), { 'word/chart.xml': chart }, charts);
  // One tag in thousands of pieces: random attributes, as others would come in a few.
  let seed = 1;
  const quotes = Array.from({ length: 350_000 }, () => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed % 2 ? '""' : `'${String.fromCharCode(97 + (seed % 26))}'`;
  }).join('');
  assert.equal((await readWord(`<w:p ${quotes}/>`.repeat(8) + p('End'))).text, 'End');
  assert.ok(performance.now() - startedAt < 10_000);
});

test('entities a file defines are never expanded', async () => {
  const bytes = zip({
    'word/document.xml': `<!DOCTYPE d [<!ENTITY lol "ha"><!ENTITY more "&lol;&lol;">]><w:document><w:body>${p('&more; &amp; &#65;')}</w:body></w:document>`,
  });
  assert.equal((await readDocument(bytes, 'word', 1_000)).text, '&more; & A');
});

test('a file of the other kind, or without its parts, is refused', async () => {
  await assert.rejects(readDocument(word(p('x')), 'powerpoint', 100));
  await assert.rejects(readDocument(slides([{ xml: '' }]), 'word', 100));
  await assert.rejects(readDocument(zip({ 'a.txt': 'x' }), 'word', 100));
  await assert.rejects(readDocument(new Uint8Array(5_000), 'word', 100));
});

/** A piece as short text, to compare what it says and how. */
const outline = (pieces: readonly DocumentPiece[]): unknown[] =>
  pieces.map((piece) => {
    const spans =
      'spans' in piece
        ? piece.spans.map(({ text, mark, apart }) => `${apart?.kind ?? mark}|${text}`)
        : [];
    switch (piece.kind) {
      case 'heading':
        return [`h${piece.level}`, piece.label, ...spans];
      case 'item':
        return [`${piece.level} ${piece.label}`, ...spans];
      case 'paragraph':
        return spans;
      case 'table':
        return piece.rows.map((row) =>
          row.map(({ pieces, sameAs }) => sameAs ?? outline(pieces).flat().join())
        );
      case 'chart':
        return [piece.title, ...piece.rows];
      case 'comment':
        return { ...piece.comment };
      case 'slide':
        return `slide ${piece.number} ${piece.title} ${piece.isHidden}`;
      case 'edge':
        return `${piece.edge}: ${piece.text}`;
      case 'footnote':
        return [`note ${piece.number}`, ...outline(piece.pieces)];
      default:
        return [piece.kind, ...outline(piece.pieces)];
    }
  });

test('what a person is shown says apart what the file itself only looks like', async () => {
  const { pieces, text } = await readWord(
    [
      p('Rent', '<w:pStyle w:val="Clause"/>'),
      item('Monthly', 1, 1),
      item('Dot', 2, 0),
      p('# Not a heading'),
      p('- {++not added++} [Picture] [^1]'),
      p(`${run('Pay ')}<w:ins w:author="Al">${run('500')}</w:ins>${run(' old', '<w:strike/>')}`),
      table(
        [cell(p('Plan')), cell(p('Price'), '<w:gridSpan w:val="2"/>')],
        [cell(p('Pro'), '<w:vMerge w:val="restart"/>'), cell(p('| 1 |')), cell(p('2'))],
        [cell(p(''), '<w:vMerge/>'), cell(p('3')), cell(p('4'))],
        [cell(p('Free'), '<w:gridSpan w:val="3"/>')],
        [cell(p(''), '<w:vMerge/><w:gridSpan w:val="2"/>'), cell(p(''))]
      ),
    ].join(''),
    { 'word/styles.xml': styles, 'word/numbering.xml': numbering }
  );
  assert.deepEqual(outline(pieces), [
    ['h1', '1.', '|Rent'],
    ['1 1.1', '|Monthly'],
    ['0 -', '|Dot'],
    ['|# Not a heading'],
    ['|- {++not added++} [Picture] [^1]'],
    ['|Pay ', 'added|500', 'struck| old'],
    [
      ['|Plan', '|Price', 'left'],
      ['|Pro', '|| 1 |', '|2'],
      ['above', '|3', '|4'],
      ['|Free', 'left', 'left'],
      ['above', 'left', ''],
    ],
  ]);
  // Models get a merged cell once, as before.
  assert.match(text, /\| Free \| {2}\| {2}\|\n\| \[as above\] \| {2}\| {2}\|$/);
  assert.match(text, /^# 1\. Rent\n\n {2}1\.1 Monthly\n- Dot\n\n# Not a heading/);
});

test('comments, pictures and notes stand beside the words, and share a change in the Markdown', async () => {
  const picture = '<w:drawing><wp:docPr descr="A chart"/><a:blip/></w:drawing>';
  const { pieces, text } = await readWord(
    p(
      `<w:ins w:author="Al">${run('See ')}<w:r>${picture}</w:r>${run(' here')}</w:ins><w:commentRangeStart w:id="7"/>${run(' now')}<w:commentRangeEnd w:id="7"/><w:r><w:commentReference w:id="7"/><w:footnoteReference w:id="2"/></w:r>`
    ),
    {
      'word/comments.xml': `<w:comments><w:comment w:id="7" w:author="Bo">${p('Sure?')}</w:comment></w:comments>`,
      'word/footnotes.xml': `<w:footnotes><w:footnote w:id="2">${p('From 2025')}</w:footnote></w:footnotes>`,
    }
  );
  assert.equal(
    text,
    '{++See [Picture: A chart] here++} now [Comment by Bo on "now": Sure?][^1]\n\n[^1]: From 2025'
  );
  assert.deepEqual(outline(pieces), [
    [
      'added|See ',
      'picture|[Picture: A chart]',
      'added| here',
      '| now',
      'comment| [Comment by Bo on "now": Sure?]',
      'footnote|[^1]',
    ],
    ['note 1', ['|From 2025']],
  ]);
});

test('slides come with their number, notes and comments as pieces of their own', async () => {
  const { pieces } = await readSlides(
    [
      {
        xml: `<p:sp><p:nvPr><p:ph type="title"/></p:nvPr><a:p><a:r><a:t>Plan</a:t></a:r></a:p></p:sp><p:sp><p:nvPr><p:ph/></p:nvPr><a:p><a:r><a:t>One</a:t></a:r></a:p><a:p><a:r><a:t>Two</a:t></a:r></a:p></p:sp>`,
        show: '0',
        links: [
          ['n', 'notesSlide', '../notesSlides/n.xml'],
          ['c', 'comments', '../comments/c.xml'],
        ],
      },
    ],
    {
      'ppt/notesSlides/n.xml':
        '<p:notes><p:sp><p:nvPr><p:ph type="body"/></p:nvPr><a:p><a:r><a:t>Say hello</a:t></a:r></a:p></p:sp></p:notes>',
      'ppt/comments/c.xml': '<p:cmLst><p:cm authorId="1"><p:text>Shorter</p:text></p:cm></p:cmLst>',
      'ppt/commentAuthors.xml': '<p:cmAuthorLst><p:cmAuthor id="1" name="Bo"/></p:cmAuthorLst>',
    }
  );
  assert.deepEqual(outline(pieces), [
    'slide 1 Plan true',
    ['0 -', '|One'],
    ['0 -', '|Two'],
    ['speaker-notes', ['|Say hello']],
    { text: 'Shorter', author: 'Bo', about: '' },
  ]);
});

test('picture marks that never end take no longer to look through', () => {
  assert.equal(hasWords('## Slide 2 (hidden)\n[Picture: a sunset] [3 pictures]'), false);
  assert.equal(hasWords('[Picture: a sunset] Words'), true);
  assert.equal(hasWords('[Picture 1] [Picture'), true);
  const startedAt = performance.now();
  assert.equal(hasWords('[Picture'.repeat(50_000)), true);
  assert.ok(performance.now() - startedAt < 500);
});
