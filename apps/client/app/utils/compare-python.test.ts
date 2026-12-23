// Bundle with esbuild, then run node's test runner (see compare-slots.test.ts for the command).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { hasOutput, tokensPerSecond } from './compare-metrics';
import { configurationKey, describeSettings, normalizeSettings } from './compare-settings';
import { toFileAttachment, upsertPythonRun, endPythonRuns } from './reply-parts';

const chart = { kind: 'bar' as const, title: '', x: 'x', series: ['y'], rows: [['a', 1]] };

test('Python switched off is a configuration of its own', () => {
  assert.deepEqual(normalizeSettings({ pythonTool: false }), { pythonTool: false });
  assert.deepEqual(normalizeSettings({ pythonTool: undefined }), {});
  assert.notEqual(configurationKey('m', { pythonTool: false }), configurationKey('m'));
  assert.equal(describeSettings({ pythonTool: false }), 'no Python');
});

test('an answer of only a chart or a file can be judged; a run that printed cannot', () => {
  const run = { id: '1', code: '', status: 'done' as const };
  assert.equal(hasOutput({ content: '', pythonRuns: [{ ...run, charts: [chart] }] }), true);
  assert.equal(hasOutput({ content: '', pythonRuns: [{ ...run, output: '3' }] }), false);
  const file = toFileAttachment({ name: 'a.txt', mediaType: 'text/plain', base64: btoa('hello') });
  assert.equal(file.size, 5);
  assert.equal(hasOutput({ content: '', fileAttachments: [file] }), true);
});

test('an answer that ran Python has no speed', () => {
  const result = { ttftMs: 100, totalMs: 1100, usage: { outputTokens: 50 } };
  assert.equal(tokensPerSecond(result), 50);
  assert.equal(tokensPerSecond({ ...result, ranPython: true }), undefined);
});

test('a run is replaced when it ends, and one cut off is stopped', () => {
  const started = { id: '1', code: 'x', status: 'running' as const };
  const runs = upsertPythonRun([], started);
  assert.equal(endPythonRuns(runs)[0].status, 'stopped');
  assert.deepEqual(upsertPythonRun(runs, { ...started, status: 'done' }), [
    { ...started, status: 'done' },
  ]);
});
