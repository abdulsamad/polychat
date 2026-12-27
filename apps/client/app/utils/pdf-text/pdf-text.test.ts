// Bundle with esbuild like chat-queue.test.ts, then run node's test runner.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
// Read here by the same code that the page gives to a worker.
import 'pdfjs-dist/legacy/build/pdf.worker.mjs';

import { decodeDataUrl } from '@/utils/data-url';
import { lines, makePdf, type TestPage } from './pdf.test-helper';
import { cleanPage, hasPageText, PDF_LIMITS, PdfTextError, readPdf, type PdfLimits } from './read';

const asked: string[] = [];
const readCharMap = async (name: string) => {
  asked.push(name);
  return new Uint8Array(await readFile(`apps/client/node_modules/pdfjs-dist/cmaps/${name}`));
};
const read = (bytes: Uint8Array, limits: Partial<PdfLimits> = {}, readMap = readCharMap) =>
  readPdf(bytes, { pdfjs, limits: { ...PDF_LIMITS, ...limits }, readCharMap: readMap });
const failsWith = (problem: string) => (error: unknown) =>
  error instanceof PdfTextError && error.problem === problem;

test('text comes page by page, in lines, and needs nothing else loaded', async () => {
  asked.length = 0;
  const pdf = makePdf([
    { content: lines('The rent is due on the first.', 'It is (still) 1,200 a month.') },
    'The second page names the landlord.',
  ]);
  assert.deepEqual(await read(pdf), {
    pageCount: 2,
    pages: [
      'The rent is due on the first.\nIt is (still) 1,200 a month.',
      'The second page names the landlord.',
    ],
    isWhole: true,
  });
  assert.deepEqual(asked, []);
});

test('reading many pages gives the same text each time, and stops at each limit', async () => {
  const pdf = () =>
    makePdf(Array.from({ length: 300 }, (_, at) => `Clause ${at + 1} of the agreement.`));
  const { pages, isWhole } = await read(pdf());
  assert.equal(pages.length, 300);
  assert.ok(isWhole);
  assert.equal(pages[299], 'Clause 300 of the agreement.');
  assert.deepEqual((await read(pdf())).pages, pages);

  const few = await read(pdf(), { pages: 12 });
  assert.deepEqual([few.pageCount, few.pages.length, few.isWhole], [300, 12, false]);
  const short = await read(pdf(), { chars: 100 });
  assert.equal(short.pages.join('').length, 100);
  assert.equal(short.isWhole, false);
});

test('a scan has pages, but no text', async () => {
  const picture = 'q 612 0 0 792 0 0 cm BI /W 1 /H 1 /CS /G /BPC 8 ID \x80 EI Q';
  const { pageCount, pages, isWhole } = await read(
    makePdf([{ content: picture }, { content: `${picture} ${lines('Page 2')}` }])
  );
  assert.deepEqual([pageCount, pages, isWhole], [2, ['', 'Page 2'], true]);
  assert.deepEqual(pages.map(hasPageText), [false, false]);
  assert.ok(hasPageText('An invoice for 12 chairs.'));
});

const LOCKED =
  'JVBERi0xLjcKJb/3ov4KMSAwIG9iago8PCAvRXh0ZW5zaW9ucyA8PCAvQURCRSA8PCAvQmFzZVZlcnNpb24gLzEuNyAvRXh0ZW5zaW9uTGV2ZWwgOCA+PiA+PiAvUGFnZXMgMiAwIFIgL1R5cGUgL0NhdGFsb2cgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL0NvdW50IDEgL0tpZHMgWyAzIDAgUiBdIC9UeXBlIC9QYWdlcyA+PgplbmRvYmoKMyAwIG9iago8PCAvQ29udGVudHMgNCAwIFIgL01lZGlhQm94IFsgMCAwIDYxMiA3OTIgXSAvUGFyZW50IDIgMCBSIC9SZXNvdXJjZXMgPDwgL0ZvbnQgPDwgL0YxIDw8IC9CYXNlRm9udCAvSGVsdmV0aWNhIC9TdWJ0eXBlIC9UeXBlMSAvVHlwZSAvRm9udCA+PiA+PiA+PiAvVHlwZSAvUGFnZSA+PgplbmRvYmoKNCAwIG9iago8PCAvTGVuZ3RoIDEyOCAvRmlsdGVyIC9GbGF0ZURlY29kZSA+PgpzdHJlYW0K/BQogKVqBofccsNFnCXKP56rlrEXPHhPC89QFNUkUU8x7ETxozqNJnZm61k+ozot1HO/5AXvVsdnV9og5lNeNJucHa65QMTTdoushjczxA/i6goBiZsFieF6DbLvpmVSNTq7QXZ8xiMTT+6BdQKWUKSoe5wlwacSIN2dvusO4S1lbmRzdHJlYW0KZW5kb2JqCjUgMCBvYmoKPDwgL0NGIDw8IC9TdGRDRiA8PCAvQXV0aEV2ZW50IC9Eb2NPcGVuIC9DRk0gL0FFU1YzIC9MZW5ndGggMzIgPj4gPj4gL0ZpbHRlciAvU3RhbmRhcmQgL0xlbmd0aCAyNTYgL08gPDViNDM3MjFmNmM2OWZkZGFiYTE1MzE5ZjZkNWJlNTMzN2EzMDllZWVhMGIxYjViZmI5N2Y0Y2E1ODA2NmNiOWQ1MWFhZTJiN2U2ODMyNzY2YWM0NGU4NzQxNzZlMjUzZT4gL09FIDxjNWRiNTdlOTE1NjUzM2U0NmZjYmU1ODlmOGU1NDZlNzNjMjIyYWE1MWJlMGU5NzI2NmZkYjg3MzI5YmY5OGExPiAvUCAtNCAvUGVybXMgPGQzZjhkOTk1MmU1NzBmZGE2MGIxNDMwOWZiODgwZmZhPiAvUiA2IC9TdG1GIC9TdGRDRiAvU3RyRiAvU3RkQ0YgL1UgPDVlNjQ1ZWIwMTJlZDY3MjA4OTIwODgyM2VmY2IyMGY1NjliZGZlYWQ1MjgzZmRiYjljN2U0ZGM1OGM3NzEyN2U1OGUxNWE2OGNmZDg4NWI3ZTdmZTNjMDQwZmIxMWI1MD4gL1VFIDw4M2NkZGEyOWQ0YzY2Y2Y2MDI1MDgwZmRkYjQ2MTMyM2JlN2VmZDlkYzViOGFhYjUzYTI4ZWM2Zjk4YTI2MDRjPiAvViA1ID4+CmVuZG9iagp4cmVmCjAgNgowMDAwMDAwMDAwIDY1NTM1IGYgCjAwMDAwMDAwMTUgMDAwMDAgbiAKMDAwMDAwMDEzMCAwMDAwMCBuIAowMDAwMDAwMTg5IDAwMDAwIG4gCjAwMDAwMDAzNjYgMDAwMDAgbiAKMDAwMDAwMDU2NSAwMDAwMCBuIAp0cmFpbGVyIDw8IC9Sb290IDEgMCBSIC9TaXplIDYgL0lEIFs8MjdlNTkxMjc2NTc2NjJjMzgzMGI2OTFhOTBiODUwOTg+PDI3ZTU5MTI3NjU3NjYyYzM4MzBiNjkxYTkwYjg1MDk4Pl0gL0VuY3J5cHQgNSAwIFIgPj4Kc3RhcnR4cmVmCjExMTIKJSVFT0YK';
const OPEN_TO_ALL =
  'JVBERi0xLjcKJb/3ov4KMSAwIG9iago8PCAvRXh0ZW5zaW9ucyA8PCAvQURCRSA8PCAvQmFzZVZlcnNpb24gLzEuNyAvRXh0ZW5zaW9uTGV2ZWwgOCA+PiA+PiAvUGFnZXMgMiAwIFIgL1R5cGUgL0NhdGFsb2cgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL0NvdW50IDEgL0tpZHMgWyAzIDAgUiBdIC9UeXBlIC9QYWdlcyA+PgplbmRvYmoKMyAwIG9iago8PCAvQ29udGVudHMgNCAwIFIgL01lZGlhQm94IFsgMCAwIDYxMiA3OTIgXSAvUGFyZW50IDIgMCBSIC9SZXNvdXJjZXMgPDwgL0ZvbnQgPDwgL0YxIDw8IC9CYXNlRm9udCAvSGVsdmV0aWNhIC9TdWJ0eXBlIC9UeXBlMSAvVHlwZSAvRm9udCA+PiA+PiA+PiAvVHlwZSAvUGFnZSA+PgplbmRvYmoKNCAwIG9iago8PCAvTGVuZ3RoIDEyOCAvRmlsdGVyIC9GbGF0ZURlY29kZSA+PgpzdHJlYW0KmgCJm2tvJh50bx64Mi+IrrOspiUdH2K9KcINXBALGQEjjlDEEyo2DNyyexhnyq4g/qm3VEZfPrLYBFEqsr21TYQHPuUIzpELIdLe3iOIerZK3FW67k8oZGixW5eEqs6ekq20tqtllLElap3nve7tZzqGBM5IO26h5FeK7CHnNrZlbmRzdHJlYW0KZW5kb2JqCjUgMCBvYmoKPDwgL0NGIDw8IC9TdGRDRiA8PCAvQXV0aEV2ZW50IC9Eb2NPcGVuIC9DRk0gL0FFU1YzIC9MZW5ndGggMzIgPj4gPj4gL0ZpbHRlciAvU3RhbmRhcmQgL0xlbmd0aCAyNTYgL08gPGEwYTBhYjU5M2UxMjc5ZDI3YTJhODAyNmM2ZDEzNmRkMjhlYzY5MjZiMzllODE4MDM1NDRjYTIwMGRiNmYwZDU4NmYwNjIwODZlNTBkYTEzZjk2ODE5ZWMxODRhNDZjND4gL09FIDxmYWFhZWMzMjdkZjJkNDZhNmZjOWNhOTc1ODM5MzA5ZmE3NWY5MDE5Yjg5NjUyY2RkNDFmZDg5NzNiYzljNWE1PiAvUCAtNCAvUGVybXMgPDI1OGY3OWY1NTI2NzE0ODc4YTYxZTE3ZDY5ODljOGU1PiAvUiA2IC9TdG1GIC9TdGRDRiAvU3RyRiAvU3RkQ0YgL1UgPDgwMWIwYTM0NjE3MDY4NWIwNWUxYjFjNmM0MmU0NmE5MjgxZWU0N2U1MDI2YWY5Yzk0MTBmOGQ0MjY3NDZkNGQ0ZDRhNTliZDY1NTk5OWZlZjVkMTExNGY0N2NiMzFlZT4gL1VFIDxhNjE5NTgxZDc3N2Q2OGVmYmQ0ZDc5MWJjZmVkMWI2MTQwYjc3NDZlMTk0MDlmOGVhNmUwM2FkMTJmZTUzMWJmPiAvViA1ID4+CmVuZG9iagp4cmVmCjAgNgowMDAwMDAwMDAwIDY1NTM1IGYgCjAwMDAwMDAwMTUgMDAwMDAgbiAKMDAwMDAwMDEzMCAwMDAwMCBuIAowMDAwMDAwMTg5IDAwMDAwIG4gCjAwMDAwMDAzNjYgMDAwMDAgbiAKMDAwMDAwMDU2NSAwMDAwMCBuIAp0cmFpbGVyIDw8IC9Sb290IDEgMCBSIC9TaXplIDYgL0lEIFs8ZjVmNzgxYTdiN2JkZTdlNDM3MDk5N2UxYTkxMzM5ZDA+PGY1Zjc4MWE3YjdiZGU3ZTQzNzA5OTdlMWE5MTMzOWQwPl0gL0VuY3J5cHQgNSAwIFIgPj4Kc3RhcnR4cmVmCjExMTIKJSVFT0YK';

test('a file with a password is told apart from a damaged one', async () => {
  const toBytes = (base64: string) => decodeDataUrl(`data:application/pdf;base64,${base64}`);
  await assert.rejects(read(toBytes(LOCKED)), failsWith('locked'));
  // Only its owner needs the password of this one, to change it.
  assert.deepEqual((await read(toBytes(OPEN_TO_ALL))).pages, [
    'A secret page that nobody reads without the password.',
  ]);
  await assert.rejects(
    read(new TextEncoder().encode('%PDF-1.7 and nothing else')),
    failsWith('damaged')
  );
  await assert.rejects(read(new Uint8Array(0)), failsWith('damaged'));
  const whole = makePdf(['The first page of a file.', 'The second page of a file.']);
  // Without its last bytes, readers look for the objects themselves.
  assert.equal((await read(whole.slice(0, -14))).pages.length, 2);
});

const type0 = (encoding: string, ordering: string, name: string) =>
  `<< /Type /Font /Subtype /Type0 /BaseFont /${name} /Encoding /${encoding} /DescendantFonts [<< /Type /Font /Subtype /CIDFontType0 /BaseFont /${name} /CIDSystemInfo << /Registry (Adobe) /Ordering (${ordering}) /Supplement 2 >> /DW 1000 /FontDescriptor << /Type /FontDescriptor /FontName /${name} /Flags 4 /FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 80 >> >>] >>`;
const show = (hex: string): string => `BT /F1 12 Tf 72 720 Td <${hex}> Tj ET`;

test('Chinese and Japanese fonts that are not in the file are read with the maps of this site', async () => {
  asked.length = 0;
  const chinese: TestPage = {
    content: show('D6D0CEC4BACFCDAC'),
    fonts: { F1: type0('GBK-EUC-H', 'GB1', 'STSong-Light') },
  };
  const japanese: TestPage = {
    content: show('93FA967B8CEA'),
    fonts: { F1: type0('90ms-RKSJ-H', 'Japan1', 'KozMinPro-Regular') },
  };
  assert.deepEqual((await read(makePdf([chinese, japanese]))).pages, ['中文合同', '日本語']);
  // A page that never ends costs only itself and those after it.
  const never = () => new Promise<never>(() => {});
  const { pages, isWhole } = await read(
    makePdf(['The first page can be read.', chinese]),
    { ms: 300 },
    never
  );
  assert.deepEqual([pages, isWhole], [['The first page can be read.'], false]);
  await assert.rejects(read(makePdf([chinese]), { ms: 100 }, never), failsWith('too-slow'));
  assert.ok(asked.includes('GBK-EUC-H.bcmap') && asked.includes('90ms-RKSJ-H.bcmap'), asked.join());
});

test('Hebrew comes in the order it is read', async () => {
  const letters = [...'םולש'];
  const map = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /X def /CMapType 2 def 1 begincodespacerange <0000> <FFFF> endcodespacerange ${letters.length} beginbfchar ${letters
    .map(
      (letter, at) =>
        `<${(at + 1).toString(16).padStart(4, '0')}> <${letter.charCodeAt(0).toString(16).padStart(4, '0')}>`
    )
    .join(' ')} endbfchar endcmap end end`;
  const font = type0('Identity-H', 'Identity', 'Hebrew').replace(
    ' >>] >>',
    ' >>] /ToUnicode 5 0 R >>'
  );
  const pdf = makePdf(
    [{ content: show('0001000200030004'), fonts: { F1: font } }],
    [`<< /Length ${map.length} >>\nstream\n${map}\nendstream`]
  );
  assert.deepEqual((await read(pdf)).pages, ['שלום']);
});

test('a page of nothing but spaces is cleaned at once', () => {
  assert.equal(cleanPage('a \t \r\n b\u00a0\n\n\n\nc  '), 'a\n b\n\nc');
  const startedAt = performance.now();
  assert.equal(cleanPage(`${`x${' '.repeat(200_000)}x\n`.repeat(5)}`).length, 5 * 200_003 - 1);
  assert.ok(performance.now() - startedAt < 500);
});
