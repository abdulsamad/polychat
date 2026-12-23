// Bundle with esbuild, then run node's test runner (see chat-context.test.ts for the command).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLabelFormat, formatValue } from './chart-format';

const short = (labels: unknown[], max = 16) => labels.map(createLabelFormat(labels).short(max));

test('names that share a start stay apart once cut', () => {
  const names = ['Customer Support Europe', 'Customer Support Asia', 'Customer Support Americas'];
  const cut = short(names);
  assert.equal(new Set(cut).size, 3);
  assert.ok(cut.every((name) => name.length <= 16));
  assert.deepEqual(short(['Wireless headphones', 'Webcam']), ['Wireless head...', 'Webcam']);
});

test('dates show only what tells them apart, and in full when asked', () => {
  const times = ['2024-03-01T09:00:00', '2024-03-01T09:15:00'];
  assert.deepEqual(short(times), ['09:00', '09:15']);
  assert.match(createLabelFormat(times).full(times[1]), /2024.*09:15/);
  assert.ok(short(['2024-03-01', '2024-03-02']).every((day) => !day.includes('2024')));
  assert.ok(short(['2023-12-31', '2024-01-01']).every((day) => /202[34]/.test(day)));
  assert.equal(createLabelFormat(['2024-03-01', 'Total']).isDates, false);
});

test('years are not grouped, and small values are not shown as 0', () => {
  assert.deepEqual(short([2023, null, 2024]), ['2023', '', '2024']);
  assert.match(formatValue(0.0000001), /1/);
  assert.match(formatValue(0.00034), /34$/);
  assert.equal(formatValue(null), '-');
});
