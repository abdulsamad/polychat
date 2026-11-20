import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  applyAiLevel,
  canRunAutomatically,
  creativityTemperature,
  defaultMovieAiSettings,
  matchAiLevel,
  parseMovieCommand,
  resolveAiBehaviour,
  shouldAutoConfirm,
} from '../src/movie/ai';
import type { MovieAiSettings } from '../src/movie/types';

const universeWith = (ai: Partial<MovieAiSettings> = {}) => ({
  ai: { ...defaultMovieAiSettings(), ...ai },
});

test('defaults are manual, precise, locked and never auto-confirm', () => {
  const settings = defaultMovieAiSettings();
  assert.equal(settings.aiLevel, 'manual');
  assert.deepEqual(Object.values(settings.aiAssist), ['manual', 'manual', 'manual', 'manual']);
  assert.deepEqual(Object.values(settings.creativity), [
    'precise',
    'precise',
    'precise',
    'precise',
  ]);
  assert.equal(settings.seedMode, 'locked');
  assert.equal(settings.autoConfirmLimit, 0);
  assert.equal(creativityTemperature('precise'), 0.2);
  assert.equal(creativityTemperature('balanced'), 0.7);
  assert.equal(creativityTemperature('creative'), 1);
});

test('each AI level sets the documented behaviour', () => {
  const behaviour = (level: 'manual' | 'assisted' | 'autopilot') => {
    const {
      aiAssist,
      clarify,
      readiness,
      spend,
      level: resolved,
    } = resolveAiBehaviour({
      ai: applyAiLevel(defaultMovieAiSettings(), level),
    });
    return { assists: Object.values(aiAssist), clarify, readiness, spend, resolved };
  };

  assert.deepEqual(behaviour('manual'), {
    assists: ['manual', 'manual', 'manual', 'manual'],
    clarify: 'ask',
    readiness: 'block',
    spend: 'confirm-all',
    resolved: 'manual',
  });
  assert.deepEqual(behaviour('assisted'), {
    assists: ['manual', 'manual', 'manual', 'manual'],
    clarify: 'blocking-only',
    readiness: 'warn',
    spend: 'auto-assists-under-limit',
    resolved: 'assisted',
  });
  assert.deepEqual(behaviour('autopilot'), {
    assists: ['auto', 'auto', 'auto', 'auto'],
    clarify: 'fill',
    readiness: 'warn',
    spend: 'auto-all-under-limit',
    resolved: 'autopilot',
  });
});

test('applying a preset keeps creativity, seed mode and the auto-confirm limit', () => {
  const tuned: MovieAiSettings = {
    ...defaultMovieAiSettings(),
    creativity: {
      scriptDraft: 'creative',
      sceneSplit: 'balanced',
      canonSuggest: 'precise',
      consistencyCheck: 'precise',
    },
    seedMode: 'new',
    autoConfirmLimit: 0.5,
  };
  const next = applyAiLevel(tuned, 'autopilot');
  assert.deepEqual(next.creativity, tuned.creativity);
  assert.equal(next.seedMode, 'new');
  assert.equal(next.autoConfirmLimit, 0.5);
});

test('fine-tuned settings read as custom', () => {
  const settings = applyAiLevel(defaultMovieAiSettings(), 'assisted');
  assert.equal(matchAiLevel(settings), 'assisted');
  const tuned = {
    ...settings,
    aiAssist: { ...settings.aiAssist, consistencyCheck: 'auto' as const },
  };
  assert.equal(matchAiLevel(tuned), 'custom');
  assert.equal(resolveAiBehaviour({ ai: tuned }).level, 'custom');
});

test('a story override wins over the universe, key by key', () => {
  const universe = universeWith();
  assert.equal(resolveAiBehaviour(universe, { aiOverride: {} }).source, 'universe');

  const story = {
    aiOverride: { readiness: 'warn' as const, aiAssist: { consistencyCheck: 'auto' as const } },
  };
  const behaviour = resolveAiBehaviour(universe, story);
  assert.equal(behaviour.source, 'story');
  assert.equal(behaviour.readiness, 'warn');
  assert.equal(behaviour.clarify, 'ask', 'unset keys come from the universe');
  assert.equal(behaviour.aiAssist.consistencyCheck, 'auto');
  assert.equal(behaviour.aiAssist.scriptDraft, 'manual');

  const preset = resolveAiBehaviour(universe, {
    aiOverride: { aiLevel: 'autopilot', clarify: 'ask' },
  });
  assert.equal(preset.readiness, 'warn', 'a story level applies its preset first');
  assert.equal(preset.clarify, 'ask', 'then its explicit values');
  assert.equal(preset.level, 'custom');
});

test('request overrides apply to one request and never touch limits or randomness', () => {
  const universe = universeWith({ autoConfirmLimit: 0.25, seedMode: 'new' });

  const auto = resolveAiBehaviour(universe, null, 'auto');
  assert.deepEqual(
    {
      level: auto.level,
      source: auto.source,
      clarify: auto.clarify,
      readiness: auto.readiness,
      spend: auto.spend,
    },
    {
      level: 'autopilot',
      source: 'request',
      clarify: 'fill',
      readiness: 'warn',
      spend: 'auto-all-under-limit',
    }
  );
  assert.equal(auto.autoConfirmLimit, 0.25);
  assert.equal(auto.seedMode, 'new');

  const autopilotUniverse = { ai: applyAiLevel(universe.ai, 'autopilot') };
  const manual = resolveAiBehaviour(autopilotUniverse, null, 'manual');
  assert.deepEqual(
    {
      level: manual.level,
      clarify: manual.clarify,
      readiness: manual.readiness,
      spend: manual.spend,
    },
    { level: 'manual', clarify: 'ask', readiness: 'block', spend: 'confirm-all' }
  );
  assert.equal(manual.aiAssist.consistencyCheck, 'manual');

  const ask = resolveAiBehaviour(autopilotUniverse, null, 'ask');
  assert.equal(ask.clarify, 'always');
  assert.equal(ask.readiness, 'warn', '/ask changes only clarifying');
  assert.equal(ask.level, 'autopilot');

  assert.deepEqual(resolveAiBehaviour(universe), resolveAiBehaviour(universe), 'deterministic');
});

test('auto-confirm needs a known estimate within a positive limit and an allowing policy', () => {
  const manual = resolveAiBehaviour(universeWith({ autoConfirmLimit: 1 }));
  assert.equal(shouldAutoConfirm(manual, 'assist', 0.01), false);

  const assisted = resolveAiBehaviour({
    ai: applyAiLevel({ ...defaultMovieAiSettings(), autoConfirmLimit: 0.05 }, 'assisted'),
  });
  assert.equal(shouldAutoConfirm(assisted, 'assist', 0.05), true);
  assert.equal(shouldAutoConfirm(assisted, 'assist', 0.06), false);
  assert.equal(shouldAutoConfirm(assisted, 'render', 0.01), false, 'renders always confirm');
  assert.equal(
    shouldAutoConfirm(assisted, 'assist', undefined),
    false,
    'no estimate, no auto-confirm'
  );
  assert.equal(shouldAutoConfirm(assisted, 'assist', Number.NaN), false);

  const autopilot = resolveAiBehaviour({ ai: applyAiLevel(defaultMovieAiSettings(), 'autopilot') });
  assert.equal(
    shouldAutoConfirm(autopilot, 'render', 0),
    false,
    'the default limit of 0 confirms everything'
  );
  assert.equal(shouldAutoConfirm({ ...autopilot, autoConfirmLimit: 2 }, 'render', 1.5), true);
  assert.equal(
    shouldAutoConfirm({ ...autopilot, autoConfirmLimit: Number.POSITIVE_INFINITY }, 'render', 1),
    false,
    'a broken limit is treated as 0'
  );
});

test('assists run automatically only when their feature is set to auto', () => {
  const behaviour = resolveAiBehaviour(universeWith(), {
    aiOverride: { aiAssist: { consistencyCheck: 'auto' } },
  });
  assert.equal(canRunAutomatically(behaviour, 'consistencyCheck'), true);
  assert.equal(canRunAutomatically(behaviour, 'scriptDraft'), false);
});

test('only an explicit leading slash command bypasses settings', () => {
  assert.deepEqual(parseMovieCommand('/auto make it funny'), {
    override: 'auto',
    text: 'make it funny',
  });
  assert.deepEqual(parseMovieCommand('  /ask'), { override: 'ask', text: '' });
  assert.deepEqual(parseMovieCommand('/manual\nScene one'), {
    override: 'manual',
    text: 'Scene one',
  });
  for (const text of ['just do it', 'do it /auto', '/autopilot please', '/Auto go', 'auto']) {
    assert.deepEqual(parseMovieCommand(text), { text }, text);
  }
});
