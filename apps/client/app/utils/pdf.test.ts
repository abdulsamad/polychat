// Bundle with esbuild, then run node's test runner (see chat-context.test.ts for the command).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { describeLargePdfs, describePdfPages, getLargePdfs } from './pdf';

const file = (name: string, mb: number, mediaType = 'application/pdf') => ({
  name,
  size: mb * 1_000_000,
  mediaType: mediaType as 'application/pdf',
});
const namesOf = (files: { name: string }[]) => files.map(({ name }) => name);

test('PDFs are held to what each provider takes in one request', () => {
  const large = (provider: Parameters<typeof getLargePdfs>[1], ...sizes: number[]) =>
    namesOf(
      getLargePdfs(
        sizes.map((size) => file(`${size}`, size)),
        provider
      )
    );
  assert.deepEqual(large('openai', 50), []);
  assert.deepEqual(large('openai', 51), ['51']);
  assert.deepEqual(large('anthropic', 90), []);
  assert.deepEqual(large('anthropic', 91), ['91']);
  assert.deepEqual(large('google', 49, 51), ['51']);
  // Those of the newest message get the room.
  assert.deepEqual(large('google', 40, 41), ['40']);
  assert.deepEqual(large('openai', 30, 25, 20), ['30']);
  assert.deepEqual(large('openrouter', 100), []);
  // Pictures take room, and tables aren't sent.
  const others = [file('a.png', 20, 'image/png'), file('b.csv', 90, 'text/csv')];
  assert.deepEqual(namesOf(getLargePdfs([...others, file('c', 40)], 'openai')), ['c']);
});

test('people are told which models see the pages', () => {
  const [one, big] = [file('one.pdf', 1), file('big.pdf', 60)];
  const chat = { count: 1, seeing: 1, provider: 'openai' as const };
  assert.equal(
    describePdfPages([file('a.csv', 1, 'text/csv')], { count: 1, seeing: 0 }),
    undefined
  );
  assert.equal(describePdfPages([one], chat), undefined);
  assert.equal(
    describePdfPages([one], { ...chat, seeing: 0 }),
    "This model can't see PDF pages. Python reads their text, but not scans, pictures or charts."
  );
  assert.equal(
    describePdfPages([one, big], chat),
    'big.pdf is too large for OpenAI to see its pages. Python reads its text, but not scans, pictures or charts.'
  );
  assert.equal(
    describePdfPages([one], { count: 2, seeing: 1 }),
    "1 of these 2 models sees the PDF's pages. The other gets only its text, through Python."
  );
  assert.equal(
    describePdfPages([one, big], { count: 4, seeing: 2 }),
    "2 of these 4 models see the PDFs' pages. The others get only their text, through Python."
  );
  assert.equal(describePdfPages([one], { count: 2, seeing: 2 }), undefined);
  assert.equal(
    describeLargePdfs([big, one], 'google'),
    'big.pdf and 1 more are too large for Google Gemini. Attach fewer pages.'
  );
});
