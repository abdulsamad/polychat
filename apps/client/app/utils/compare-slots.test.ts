// The client has no test runner, and node cannot resolve the `@/` alias or extensionless imports,
// so bundle first (esbuild reads the alias from the tsconfig), then run with node's test runner:
//   esbuild apps/client/app/utils/compare-slots.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' --outfile=/tmp/compare-slots.test.mjs
//   node --test /tmp/compare-slots.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ModelOption } from '@/hooks/useByokModelAvailability';
import {
  buildPanes,
  describeSlotProblem,
  getModelToggleBlocker,
  getSlotProblems,
  nextSlotModel,
  slotsFromColumns,
  withoutLeftOutPanes,
  type CompareSlot,
  type PaneColumn,
  type UnknownModelReason,
} from './compare-slots';

const option = (name: string, provider: string, type: ModelOption['type'] = 'text') =>
  ({ name, text: name, provider, type }) as unknown as ModelOption;

const models = [
  option('gpt-a', 'openai'),
  option('gpt-b', 'openai'),
  option('gemini-a', 'google'),
  option('gemini-b', 'google'),
  option('claude-a', 'anthropic'),
  option('claude-b', 'anthropic'),
  option('banana', 'google', 'image'),
];
const findModel = (name: string) => models.find((model) => model.name === name);
// Anthropic runs on the user's own key; everything else on the shared keys.
const isShared = (name: string) => findModel(name)?.provider !== 'anthropic';

const slot = (id: string, model: string, extra: Partial<CompareSlot> = {}): CompareSlot => ({
  id,
  model,
  ...extra,
});
const column = (id: string, model: string, extra: Partial<PaneColumn> = {}): PaneColumn => ({
  id,
  model: model as PaneColumn['model'],
  ...extra,
});
const keys = (panes: ReturnType<typeof buildPanes>) => panes.map(({ key }) => key);

test('without a run, every slot sample is a setup pane in slot order', () => {
  const panes = buildPanes([slot('a', 'gpt-a'), slot('b', 'gemini-a', { samples: 2 })]);
  assert.deepEqual(keys(panes), ['a:1', 'b:1', 'b:2']);
  assert.ok(panes.every(({ column }) => !column));
});

test("a run's columns lead the order and are keyed by column id", () => {
  const slots = [slot('a', 'gpt-a'), slot('b', 'gemini-a')];
  // A blind run shuffled the columns.
  const panes = buildPanes(slots, [
    column('c2', 'gemini-a', { slotId: 'b' }),
    column('c1', 'gpt-a', { slotId: 'a' }),
  ]);
  assert.deepEqual(keys(panes), ['c2', 'c1']);
  assert.deepEqual(
    panes.map(({ slot }) => slot.id),
    ['b', 'a']
  );
});

test('a pane whose model changed after the run keeps its place as a setup card', () => {
  const slots = [slot('a', 'gpt-b'), slot('b', 'gemini-a')];
  const panes = buildPanes(slots, [
    column('c1', 'gpt-a', { slotId: 'a' }),
    column('c2', 'gemini-a', { slotId: 'b' }),
  ]);
  assert.deepEqual(keys(panes), ['a:1', 'c2']);
  assert.equal(panes[0].column, undefined);
});

test('removing a slot and adding another does not reuse the removed pane', () => {
  const slots = [slot('b', 'gemini-a'), slot('new', 'claude-a')];
  const panes = buildPanes(slots, [
    column('c1', 'gpt-a', { slotId: 'a' }),
    column('c2', 'gemini-a', { slotId: 'b' }),
  ]);
  assert.deepEqual(keys(panes), ['c2', 'new:1']);
});

test('a sample added after the run goes right after that slot, and a dropped one leaves', () => {
  const runColumns = [
    column('c1', 'gpt-a', { slotId: 'a', sample: 1 }),
    column('c2', 'gpt-a', { slotId: 'a', sample: 2 }),
    column('c3', 'gemini-a', { slotId: 'b' }),
  ];
  assert.deepEqual(
    keys(buildPanes([slot('a', 'gpt-a', { samples: 3 }), slot('b', 'gemini-a')], runColumns)),
    ['c1', 'c2', 'a:3', 'c3']
  );
  assert.deepEqual(keys(buildPanes([slot('a', 'gpt-a'), slot('b', 'gemini-a')], runColumns)), [
    'c1',
    'c3',
  ]);
});

test('going from one sample to two keeps the existing answer on sample 1', () => {
  const panes = buildPanes(
    [slot('a', 'gpt-a', { samples: 2 }), slot('b', 'gemini-a')],
    [column('c1', 'gpt-a', { slotId: 'a' }), column('c2', 'gemini-a', { slotId: 'b' })]
  );
  assert.deepEqual(keys(panes), ['c1', 'a:2', 'c2']);
});

test('saved runs without slot ids match their slots by configuration', () => {
  const columns = [
    column('c1', 'gpt-a'),
    column('c2', 'gemini-a', { settings: { temperature: 1 } }),
  ];
  const slots = slotsFromColumns(columns);
  const panes = buildPanes(slots, columns);
  assert.deepEqual(keys(panes), ['c1', 'c2']);
});

test('follow-up mode keeps only the run panes', () => {
  const slots = [slot('a', 'gpt-a'), slot('b', 'gemini-a'), slot('c', 'claude-a')];
  const panes = buildPanes(slots, [column('c1', 'gpt-a', { slotId: 'a' })], {
    includeNewSlots: false,
  });
  assert.deepEqual(keys(panes), ['c1']);
});

test('slotsFromColumns counts samples, keeps slot ids and can sort for blind runs', () => {
  const slots = slotsFromColumns([
    column('c1', 'gemini-a', { slotId: 'b' }),
    column('c2', 'gpt-a', { slotId: 'a', sample: 1 }),
    column('c3', 'gpt-a', { slotId: 'a', sample: 2 }),
  ]);
  assert.deepEqual(
    slots.map(({ id, samples }) => [id, samples ?? 1]),
    [
      ['b', 1],
      ['a', 2],
    ]
  );
  const sorted = slotsFromColumns(
    [column('c1', 'gpt-a', { slotId: 'a' }), column('c2', 'gemini-a', { slotId: 'b' })],
    { fixedOrder: true }
  );
  assert.deepEqual(
    sorted.map(({ model }) => model),
    ['gemini-a', 'gpt-a']
  );
});

test('problems: unavailable, mixed types and the later duplicate are flagged per slot', () => {
  const runnable = models.filter(({ name }) => name !== 'gpt-b');
  const problems = getSlotProblems(
    [slot('a', 'gpt-a'), slot('b', 'gpt-a'), slot('c', 'gpt-b'), slot('d', 'banana')],
    runnable,
    findModel,
    isShared
  );
  assert.equal(problems.has('a'), false);
  assert.equal(problems.get('b')?.kind, 'duplicate');
  assert.equal(problems.get('c')?.kind, 'unavailable');
  assert.equal(problems.get('d')?.kind, 'mismatch');
});

test('while names are hidden, two panes of one model are no problem to tell of', () => {
  const slots = [slot('a', 'claude-a'), slot('b', 'claude-a')];
  const problems = (areNamesHidden: boolean) =>
    getSlotProblems(slots, models, findModel, isShared, undefined, areNamesHidden);
  assert.equal(problems(false).get('b')?.kind, 'duplicate');
  assert.equal(problems(true).size, 0);
});

test('a model not known yet says why, and does not turn the run into a chat run', () => {
  const slots = [slot('a', 'own-image'), slot('b', 'banana')];
  const getKind = (because?: UnknownModelReason) => {
    const problems = getSlotProblems(slots, models, findModel, isShared, because);
    assert.deepEqual([...problems.keys()], ['a']);
    return problems.get('a')?.kind;
  };
  assert.equal(getKind('locked'), 'locked');
  assert.equal(getKind('loading'), 'loading');
  assert.equal(getKind('unlisted'), 'unlisted');
  assert.equal(getKind(), 'unavailable');
});

test('a problem names its pane and model, but never those of an unvoted blind run', () => {
  const slots = [slot('a', 'own-model'), slot('b', 'gpt-a')];
  for (const because of ['locked', 'loading', 'unlisted', undefined] as const) {
    const problem = getSlotProblems(slots, models, findModel, isShared, because).get('a')!;
    const shown = describeSlotProblem(problem, 1, { isHidden: false, canVote: true });
    assert.match(shown.title, /^Pane 2: own-model /);
    for (const canVote of [true, false]) {
      const { title, hint } = describeSlotProblem(problem, 1, { isHidden: true, canVote });
      assert.doesNotMatch(`${title} ${hint}`, /own-model|Pane|2/);
      // Voting helps only where a vote is possible and the model is really gone.
      assert.equal(/Vote/.test(hint), canVote && !because);
    }
  }
});

test('the shared limit flags only the slots past four shared columns', () => {
  const problems = getSlotProblems(
    [
      slot('a', 'gpt-a', { samples: 2 }),
      slot('b', 'gemini-a'),
      slot('c', 'claude-a', { samples: 3 }),
      slot('d', 'gemini-b'),
      slot('e', 'gpt-b'),
    ],
    models,
    findModel,
    isShared
  );
  assert.deepEqual([...problems.keys()], ['e']);
  assert.equal(problems.get('e')?.kind, 'shared-limit');
});

test('a new pane prefers an unused model and stays within the shared limit', () => {
  assert.equal(nextSlotModel([slot('a', 'gpt-a')], models, findModel, isShared)?.name, 'gpt-b');
  const fullShared = [slot('a', 'gpt-a', { samples: 2 }), slot('b', 'gemini-a', { samples: 2 })];
  assert.equal(nextSlotModel(fullShared, models, findModel, isShared)?.name, 'claude-a');
});

test("a follow-up that kept only sample 2 still shows that sample's answer when reopened", () => {
  // Sample 1 failed, so the follow-up continued sample 2 alone.
  const columns = [
    column('c2', 'gpt-a', { slotId: 'a', sample: 2 }),
    column('c3', 'gemini-a', { slotId: 'b' }),
  ];
  const slots = slotsFromColumns(columns);
  assert.equal(slots.find(({ id }) => id === 'a')?.samples, 2);
  const panes = buildPanes(slots, columns);
  assert.deepEqual(
    panes.filter(({ column }) => column).map(({ key }) => key),
    ['c2', 'c3']
  );
});

test('the models list keeps at least two columns, counting samples', () => {
  const two = [slot('a', 'gpt-a'), slot('b', 'gemini-a')];
  assert.match(getModelToggleBlocker(two, 'gpt-a', isShared) ?? '', /at least 2/);
  // Three samples of one model are still a comparison once the other model goes.
  const samples = [slot('a', 'gpt-a', { samples: 3 }), slot('b', 'gemini-a')];
  assert.equal(getModelToggleBlocker(samples, 'gemini-a', isShared), undefined);
  assert.match(getModelToggleBlocker(samples, 'gpt-a', isShared) ?? '', /at least 2/);
});

test('the models list refuses a ninth column and a fifth shared one, not a mismatch', () => {
  const eight = [slot('a', 'claude-a', { samples: 3 }), slot('b', 'claude-b', { samples: 3 })];
  eight.push(slot('c', 'gpt-a', { samples: 2 }));
  assert.match(getModelToggleBlocker(eight, 'gemini-a', isShared) ?? '', /up to 8/);
  const fullShared = [slot('a', 'gpt-a', { samples: 2 }), slot('b', 'gemini-a', { samples: 2 })];
  assert.match(getModelToggleBlocker(fullShared, 'gpt-b', isShared) ?? '', /Free models/);
  assert.equal(getModelToggleBlocker(fullShared, 'claude-a', isShared), undefined);
  assert.equal(getModelToggleBlocker([slot('a', 'claude-a')], 'banana', isShared), undefined);
});

test('a blind follow-up drops the panes of slots it left out', () => {
  const panes = ['kept', 'left-out', 'added'].map((id) => ({
    key: id,
    slot: { id, model: id },
    sample: 1,
    ...(id === 'kept' ? { column: { id, model: id } } : {}),
  }));

  assert.deepEqual(
    withoutLeftOutPanes(panes, ['kept', 'left-out']).map(({ key }) => key),
    ['kept', 'added']
  );
  assert.equal(withoutLeftOutPanes(panes).length, panes.length);
});
