// Run with: pnpm test sources-title
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { describeSourcesBox } from './sources-title';

const none = { cited: [], uncited: [], webQueries: [], projectQueries: [] };

test('it counts every source and names each site once', () => {
  assert.deepEqual(describeSourcesBox({ ...none, cited: ['a.com', 'b.com', 'a.com'] }), {
    title: '3 sources',
    names: ['a.com', 'b.com'],
  });
  assert.equal(describeSourcesBox({ ...none, cited: ['a.com'] }).title, '1 source');
});

test('what was found and not cited is told of', () => {
  const uncited = ['notes.txt', 'plan.pdf'];
  assert.equal(
    describeSourcesBox({ ...none, cited: ['a.com'], uncited }).title,
    '1 source, 2 not cited'
  );
  assert.equal(describeSourcesBox({ ...none, uncited }).title, '2 found, not cited');
});

test('a project search never looks like one of the web', () => {
  assert.deepEqual(describeSourcesBox({ ...none, webQueries: ['news'], projectQueries: ['pay'] }), {
    title: 'Searched the web',
    names: ['news'],
  });
});

test('a project search that failed is not said to have worked', () => {
  const failed = describeSourcesBox({ ...none, projectQueries: ['pay'], problem: 'failed' });
  assert.equal(failed.title, "Couldn't search this project");
});
