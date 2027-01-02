// Run with: pnpm test compare-limit
// The output limit of a Compare slot, the next one to retry with, and what replaced answers cost.
import '@/utils/storage.test-helper';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getAssistantConfig } from 'utils';

import { compareRunsSection } from './backup/compare';
import { buildRunsCsv } from './compare-export';
import { runCost, withReplaced } from './compare-metrics';
import {
  configurationKey,
  describeSettings,
  describeTopLimit,
  getCutOffLimit,
  getHigherLimit,
  normalizeSettings,
  toModelConfig,
} from './compare-settings';
import type { CompareSlotSettings, ICompareRun, ICompareRunColumn } from './storage';

const own = { isShared: false };
const free = { isShared: true };

test('the next limit goes up step by step, and never above what the model or the server allows', () => {
  const steps = (bounds: Parameters<typeof getHigherLimit>[1]) => {
    const seen: (number | null)[] = [];
    let settings: CompareSlotSettings = { maxTokens: 1000 };
    for (;;) {
      const next = getHigherLimit(settings, bounds);
      if (next === undefined) return seen;
      seen.push(next);
      settings = { maxTokens: next };
    }
  };
  assert.deepEqual(steps([own]), [3000, 8000, 16_000, null]);
  assert.deepEqual(steps([free]), [3000]);
  assert.deepEqual(steps([{ ...own, maxOutputTokens: 64_000 }]), [3000, 8000, 16_000, null]);
  // 192 tokens over 8K are not worth another bill.
  assert.deepEqual(steps([{ ...own, maxOutputTokens: 8192 }]), [3000, 8000]);
  assert.deepEqual(steps([{ ...own, maxOutputTokens: 4096 }]), [3000, null]);
  assert.deepEqual(steps([{ ...own, maxOutputTokens: 2000 }]), [null]);
  assert.equal(getHigherLimit(undefined, [own]), 8000);
  assert.equal(getHigherLimit(undefined, [free]), undefined);
  assert.equal(getHigherLimit({ maxTokens: 16_000 }, [free]), undefined);
  // A blind run offers every pane the same, or a missing button would give the free model away.
  assert.equal(getHigherLimit(undefined, [own, free]), undefined);
  assert.equal(getHigherLimit({ maxTokens: 1000 }, [own, free]), 3000);
});

test('a limit another pane has is skipped, and the top of the steps says why it is the top', () => {
  const taken =
    (...limits: (number | null)[]) =>
    (limit: number | null) =>
      limits.includes(limit);
  assert.equal(getHigherLimit(undefined, [own], taken(8000)), 16_000);
  assert.equal(getHigherLimit({ maxTokens: 16_000 }, [own], taken(null)), undefined);

  const max = "Reached the model's own maximum.";
  assert.equal(describeTopLimit({ maxTokens: null }, [own]), max);
  assert.equal(describeTopLimit({ maxTokens: 8000 }, [{ ...own, maxOutputTokens: 8192 }]), max);
  assert.equal(describeTopLimit(undefined, [free]), 'Free models stop at 3K.');
  assert.equal(describeTopLimit(undefined, [own]), undefined);
  // Hidden models that differ in it give no reason, or it would tell them apart.
  assert.equal(describeTopLimit({ maxTokens: null }, [own, free]), undefined);
  assert.equal(
    describeTopLimit({ maxTokens: 8000 }, [own, { ...own, maxOutputTokens: 8192 }]),
    undefined
  );

  assert.equal(getCutOffLimit(undefined, [own, free]), 3000);
  assert.equal(getCutOffLimit({ maxTokens: 8000 }, [free]), 3000);
  assert.equal(getCutOffLimit({ maxTokens: 8000 }, [own, free]), undefined);
  assert.equal(getCutOffLimit({ maxTokens: null }, [own]), undefined);
});

test('a slot sends 3K unless it says otherwise, and no limit is a setting of its own', () => {
  const model = { name: 'gpt-5', type: 'text' as const };
  const sent = (settings?: CompareSlotSettings) =>
    getAssistantConfig('normal', 'en', '', toModelConfig(model, settings)).maxTokens;
  assert.deepEqual(
    [undefined, { maxTokens: 3000 }, { maxTokens: 8000 }, { maxTokens: null }].map(sent),
    [3000, 3000, 8000, undefined]
  );
  // The same request, so two such panes are duplicates.
  assert.equal(configurationKey('m', { maxTokens: 3000 }), configurationKey('m'));
  assert.notEqual(configurationKey('m', { maxTokens: null }), configurationKey('m'));
  assert.deepEqual(normalizeSettings({ maxTokens: null }), { maxTokens: null });
  assert.equal(describeSettings({ maxTokens: null }), 'No limit');
  assert.equal(describeSettings({ maxTokens: 8000 }), '8K');
});

const column = (extra: Partial<ICompareRunColumn> = {}): ICompareRunColumn => ({
  id: 'a',
  model: 'm' as ICompareRunColumn['model'],
  modelLabel: 'M',
  provider: 'openrouter',
  status: 'done',
  content: 'An answer.',
  finishReason: 'stop',
  costUsd: 0.5,
  ...extra,
});
const costOf = ({ costUsd }: { costUsd?: number }) =>
  costUsd === undefined ? undefined : { usd: costUsd, isEstimate: false };

test('a run costs what its retries replaced too, and a part without a price makes it unknown', () => {
  const retried = column({ replaced: [{ costUsd: 0.25 }, { costUsd: 0.125 }] });
  assert.equal(runCost([retried, column()], costOf)?.usd, 1.375);
  assert.equal(
    runCost([column({ replaced: [{ usage: { outputTokens: 5 } }] })], costOf),
    undefined
  );
  assert.deepEqual(withReplaced(retried, {}), { replaced: retried.replaced });
  assert.deepEqual(withReplaced({}, {}), {});
});

test('exports and backups keep what was replaced', () => {
  const run: ICompareRun = {
    id: 'run',
    timestamp: 1,
    prompt: 'Hi',
    winner: null,
    columns: [
      column({ settings: { maxTokens: null }, replaced: [{ costUsd: 0.25 }] }),
      column({ id: 'b', replaced: undefined }),
    ],
  };
  const [header, first, second] = buildRunsCsv([run], costOf)
    .split('\r\n')
    .map((line) => line.replaceAll('"', '').split(','));
  const at = (name: string) => header.indexOf(name);
  assert.deepEqual(
    [first[at('cost_usd')], first[at('replaced_cost_usd')], first[at('max_tokens')]],
    ['0.5', '0.25', 'No limit']
  );
  assert.equal(second[at('replaced_cost_usd')], '');

  const votedAs = {
    columnId: 'a',
    model: 'm' as ICompareRunColumn['model'],
    provider: 'openrouter' as const,
    ttftMs: 1,
    totalMs: 2,
    finishReason: 'length',
    failed: false,
  };
  run.columns[0].votedAs = votedAs;
  const read = compareRunsSection.parse(JSON.parse(JSON.stringify(run)), 2) as { run: ICompareRun };
  assert.deepEqual(read.run.columns[0].replaced, [{ costUsd: 0.25 }]);
  assert.deepEqual(read.run.columns[0].votedAs, votedAs);
  assert.deepEqual(read.run.columns[0].settings, { maxTokens: null });
});
