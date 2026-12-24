// Bundle with esbuild, then run node's test runner (see chat-context.test.ts for the command).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { csvCell } from './csv';

test('text is quoted and never a formula, and numbers stay numbers', () => {
  assert.equal(csvCell('a "b", c'), '"a ""b"", c"');
  assert.equal(csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
  assert.deepEqual([csvCell(-1.5), csvCell(null), csvCell(0)], ['-1.5', '', '0']);
});
