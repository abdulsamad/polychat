// Bundle with esbuild, then run node's test runner (see chat-context.test.ts for the command).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createChartCsv } from './chart-export';

test('the CSV names units, and gives each target a column', () => {
  const chart = {
    kind: 'bar' as const,
    title: '',
    x: 'quarter',
    series: ['Orders'],
    unit: 'k',
    targets: [{ label: 'Goal', value: 9 }],
    rows: [
      ['=1+1', 12],
      ['Q2', null],
    ] as [string, number | null][],
  };
  assert.equal(
    createChartCsv(chart),
    '\ufeff"quarter","Orders (k)","Goal (k)"\r\n"\'=1+1",12,9\r\n"Q2",,9'
  );
  const shares = createChartCsv({ ...chart, kind: 'stacked100', unit: '$' });
  assert.ok(shares.startsWith('\ufeff"quarter","Orders ($)","Goal (%)"'));
});
