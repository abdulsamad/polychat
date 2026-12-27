// Bundle with esbuild, then run node's test runner (see chat-queue.test.ts for the command).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cutPassages, findPassages, MAX_PASSAGE_CHARS, type SearchedPart } from './passages';

const texts = (text: string) => cutPassages(text).map(({ start, end }) => text.slice(start, end));

test('a text is cut at headings, then paragraphs, then sentences, and nothing is lost', () => {
  const filler = (count: number) => 'Words that fill the page. '.repeat(count).trim();
  const byHeading = `# One\n\n${filler(40)}\n\n${filler(10)}\n\n# Two\n\n${filler(40)}`;
  assert.match(texts(byHeading)[1], /^# Two/);
  const byParagraph = `${filler(40)}\n\nSecond ${filler(40)}`;
  assert.match(texts(byParagraph)[1], /^Second/);
  assert.match(texts(filler(200))[0], /page\.\s*$/);
  for (const text of [
    byHeading,
    byParagraph,
    filler(200),
    'x'.repeat(5_000),
    '\u{1f600}'.repeat(3_000),
  ]) {
    const parts = texts(text);
    assert.equal(parts.join(''), text);
    assert.ok(parts.every((part) => part.length <= MAX_PASSAGE_CHARS));
    // No half of an emoji.
    assert.ok(parts.every((part) => !/^[\udc00-\udfff]|[\ud800-\udbff]$/.test(part)));
  }
  assert.deepEqual(texts('  \n '), []);
  // A Chinese character takes as many tokens as four letters.
  assert.ok(texts('\u9000'.repeat(1_000)).every((part) => part.length <= MAX_PASSAGE_CHARS / 4));
});

const find = (parts: (string | SearchedPart)[], ...queries: string[]) =>
  findPassages({
    parts: parts.map((part) => (typeof part === 'string' ? { text: part } : part)),
    queries,
  });

test('at most eight passages, and two of one message or page', () => {
  const long = Array.from({ length: 10 }, () => `Refund rules. ${'Other text here. '.repeat(90)}`);
  assert.equal(find([long.join('\n\n')], 'refund').length, 2);
  assert.equal(find(Array(30).fill('A refund.'), 'refund').length, 8);
  assert.deepEqual(find(['A refund.'], 'holiday'), []);
  assert.deepEqual(find(['A refund.'], '!?'), []);
  assert.deepEqual(find([], 'refund'), []);
});

test("a chat's name alone brings in two of its messages, after those with the words", () => {
  const about = 'Moving to Berlin';
  const chat = Array.from({ length: 12 }, (_, at) => ({
    text: `Message ${at}.`,
    about: `${about}\nQuestion ${at}`,
    document: 0,
  }));
  const long = `${'Other text here. '.repeat(80)} The Berlin lease ends in May.`;
  assert.deepEqual(
    find([...chat, long], 'Berlin').map(({ part }) => part),
    [12, 0, 1]
  );
  const other = chat.slice(0, 3).map((part) => ({ ...part, about: 'Berlin lease', document: 1 }));
  assert.deepEqual(
    find([...chat, ...other], 'Berlin')
      .map(({ part }) => (part < 12 ? 0 : 1))
      .sort(),
    [0, 0, 1, 1]
  );
});

test('the word that says most is where the passage opens', () => {
  const text = 'The policy: a customer may ask for refunds in 30 days.';
  const [{ word }] = find([text, 'The policy.', 'A policy.'], 'policy refund');
  assert.equal(text.slice(...word!), 'refunds');
  // Only the name of its chat has the word.
  assert.equal(find([{ text: 'Thirty days.', about: 'Refunds' }], 'refund')[0].word, undefined);
});

const matches = (query: string, text: string) => find([text], query).length > 0;

test('the forms of a word find each other, and other words stay out', () => {
  for (const forms of [
    ['fee', 'fees'],
    ['tax', 'taxes', 'taxed'],
    ['app', 'apps'],
    ['bug', 'bugs'],
    ['delivery', 'deliveries'],
    ['company', 'companies'],
    ['movie', 'movies'],
    ['price', 'prices', 'pricing', 'priced'],
    ['hire', 'hired', 'hiring'],
    ['run', 'runs', 'running'],
    ['case', 'cases'],
    ['cache', 'caches', 'cached'],
    ['update', 'updates', 'updated', 'updating'],
    ['address', 'addresses'],
    ['meeting', 'meetings'],
  ]) {
    for (const query of forms) {
      for (const form of forms) assert.ok(matches(query, `The ${form}.`), `${query} in ${form}`);
    }
  }
  for (const [query, word] of [
    ['app', 'apply'],
    ['car', 'care'],
    ['car', 'caring'],
    ['car', 'card'],
    ['fee', 'feet'],
    ['tax', 'taxi'],
    ['company', 'companion'],
    ['is', 'issue'],
    ['cat', 'concatenation'],
    ['2027', '20270'],
  ]) {
    assert.ok(!matches(query, `The ${word}.`), `${query} in ${word}`);
  }
});

test('accents can be left out or written in parts, and the word as written comes first', () => {
  for (const [query, word] of [
    ['Jose', 'José'],
    ['José', 'Jose'],
    ['Zurich', 'Zürich'],
    ['Strasse', 'Straße'],
    ['Straße', 'STRASSE'],
    ['Übersicht', 'Übersicht'],
    ['Smørrebrød', 'smorrebrod'],
    ['한국어', '한국어'],
  ]) {
    for (const text of [word, word.normalize('NFD')]) {
      const whole = `Before: ${text}, after.`;
      const [found] = find([whole], query.normalize('NFD'));
      assert.ok(found, `${query} in ${word}`);
      if (word !== '한국어') assert.equal(whole.slice(...found.word!), text);
    }
  }
  assert.deepEqual(
    find(['Hotel for José.', 'Hotel for Jose.'], 'Jose').map(({ part }) => part),
    [1, 0]
  );
  assert.deepEqual(
    find(['Hotel for Jose.', 'Hotel for José.'], 'José').map(({ part }) => part),
    [1, 0]
  );
});

test('a vowel sign is part of its word', () => {
  assert.ok(!matches('\u0915\u0930', '\u0915\u0930\u0947'));
  assert.ok(!matches('\u0930\u0923', '\u0915\u093e\u0930\u0923'));
  assert.ok(matches('\u0926\u093f\u0928', '\u0926\u093f\u0928\u094b\u0902'));
});

test('scripts without spaces, accents and case are found', () => {
  assert.equal(
    find(['Nothing.', '\u9000\u6b3e\u653f\u7b56\u662f\u4e09\u5341\u5929'], '\u9000\u6b3e')[0].part,
    1
  );
  assert.equal(find(['Nothing.', 'Die \u00dcBERSICHT'], '\u00fcbersicht')[0].part, 1);
  // Not inside another word, and a short one only whole.
  assert.deepEqual(find(['A concatenation.'], 'cat'), []);
});

const LIBRARY = [
  'Refund policy. Customers can return an unopened item within 30 days for a full refund. Opened items get store credit.',
  'Shipping. Orders ship from the Rotterdam warehouse within two business days. Express delivery costs 12 euros.',
  'We chose Postgres over MongoDB because the reports need joins, and the team knows SQL.',
  'The launch moved from March 3 to April 14, as the payment provider needs six weeks to approve us.',
  'Logo colors: primary #6D28D9, secondary #F59E0B. Use the white logo on dark backgrounds.',
  'Dana leads design, Omar leads backend, and Priya handles support escalations.',
  'const retryDelay = (attempt) => Math.min(1000 * 2 ** attempt, 30_000); // exponential backoff for the payments API',
  'The lease on the Berlin office ends on 30 September 2027, with three months of notice.',
  'Interview notes: five of eight people did not find the export button. They looked under File.',
  'Budget 2027: marketing 120,000, hosting 18,000, contractors 45,000.',
  'Error E1042 appears when the webhook signature is older than five minutes.',
  'Vacation: 28 days a year. Unused days carry over until the end of March.',
  'Our tone of voice is friendly and short. Avoid exclamation marks and jargon.',
  'The warranty covers batteries for two years and the frame for five.',
  'GDPR: customer records are deleted 90 days after an account closes.',
];
const QUESTIONS: [queries: string[], part: number][] = [
  [['refund policy', 'return an item', 'money back'], 0],
  [['shipping time', 'how long delivery'], 1],
  [['database choice', 'why Postgres'], 2],
  [['launch date', 'release delay'], 3],
  [['brand colors', 'logo color'], 4],
  [['who handles support', 'escalation contact'], 5],
  [['retry backoff', 'retryDelay'], 6],
  [['office lease end', 'notice period Berlin'], 7],
  [['user research findings', 'export button usability'], 8],
  [['marketing budget', 'budget 2027'], 9],
  [['E1042'], 10],
  [['holiday allowance', 'vacation days carry over'], 11],
  [['writing style', 'tone of voice'], 12],
  [['warranty battery'], 13],
  [['data retention', 'delete customer records'], 14],
];

test('realistic questions find their passage among the first three, and most of them first', () => {
  const ranks = QUESTIONS.map(([queries, part]) =>
    find(LIBRARY, ...queries).findIndex((found) => found.part === part)
  );
  assert.ok(
    ranks.every((rank) => rank >= 0 && rank < 3),
    String(ranks)
  );
  assert.ok(ranks.filter((rank) => rank === 0).length >= 13, String(ranks));
});

test('a crafted text takes no longer than a plain one', () => {
  const started = performance.now();
  for (const text of [
    '#'.repeat(400_000),
    '\n'.repeat(400_000),
    '. '.repeat(200_000),
    'refund'.repeat(60_000),
    'refund '.repeat(60_000),
    'e\u0301'.repeat(200_000),
    '\u1112'.repeat(200_000),
    `refund${'\u0301'.repeat(200_000)}`,
  ]) {
    find([text], 'refund', '#', '.');
  }
  assert.ok(performance.now() - started < 3_000);
});

test('a number is found however its groups are written, and not inside another', () => {
  const forms = ['12000', '12,000', '12.000', '12 000', "12'000", '12\u00a0000', '$12,000.50'];
  for (const text of forms) {
    assert.equal(find([`It costs ${text} a year.`], '12000').length, 1, text);
    assert.equal(find([`It costs ${text} a year.`], '12,000').length, 1, text);
  }
  assert.equal(find(['Worth 1,20,000 rupees.'], '120000').length, 1);
  for (const text of ['112,000', '12,000,000', '12,0001', '3.12000', '120000', 'A12000']) {
    assert.deepEqual(find([`It costs ${text} a year.`], '12000'), [], text);
  }
  assert.equal(find(['Signed in 2024.'], '2024').length, 1);
});
