// The client has no test runner, and node cannot resolve the `@/` alias or extensionless imports,
// so bundle first (esbuild reads the alias from the tsconfig), then run with node's test runner. The
// HTML renderer is left out: it loads only when asked, and needs Vite.
//   esbuild apps/client/app/utils/thread-export.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' \
//     '--external:@/components/*' --outfile=/tmp/thread-export.test.mjs
//   node --test /tmp/thread-export.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { IMessage } from '@/store';
import { formatThreadForSharing } from './thread-export';

test('found pictures are listed as links to their pages, never as the pictures', () => {
  const reply = {
    id: 'r1',
    role: 'assistant',
    type: 'text',
    content: '',
    foundImages: [
      {
        url: 'https://img.example/a.jpg',
        pageUrl: 'https://a.example/cat_(animal)',
        title: 'A [big] cat',
        query: 'cat',
      },
      { url: 'https://img.example/b.jpg', pageUrl: 'https://b.example/', query: 'cat' },
    ],
    metadata: { model: 'some-model', timestamp: '2026-12-22T10:00:00Z' },
  } as unknown as IMessage;
  const text = formatThreadForSharing('Cats', [reply]);
  assert.equal(
    text,
    '# Cats\n\n**some-model**\n\n- [Image: A \\[big\\] cat](https://a.example/cat_%28animal%29)\n- [Image](https://b.example/)'
  );
});

test('Python is written as code, its output, and its charts as tables', () => {
  const reply = {
    id: 'r1',
    role: 'assistant',
    type: 'text',
    content: 'Done.',
    pythonRuns: [
      {
        id: '1',
        code: 'print("```")',
        status: 'done',
        output: '```\n',
        charts: [
          {
            kind: 'bar',
            title: 'Sales',
            x: 'a|b',
            series: ['n'],
            unit: 'k',
            targets: [{ label: 'Goal', value: 9 }],
            rows: [
              ['x', 1],
              ['y', null],
            ],
          },
        ],
      },
    ],
    metadata: { model: 'some-model', timestamp: 1 },
  } as unknown as IMessage;
  const text = formatThreadForSharing('Sales', [reply]);
  assert.ok(text.includes('````python\nprint("```")\n````'));
  assert.ok(
    text.includes(
      'Chart: Sales\n\n| a\\|b | n (k) |\n| --- | --- |\n| x | 1 |\n| y |  |\n\nGoal: 9 k'
    )
  );
  assert.ok(text.endsWith('Done.'));
});
