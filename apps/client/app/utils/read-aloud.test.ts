import './storage.test-helper';

import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';

import { defaultConfig } from '@/store';
import { voiceEngine, type SayResult, type VoiceProblem } from '@/utils/text-to-speech';
import { getVoiceOptions, startReading, stopReading } from './read-aloud';

const options = getVoiceOptions(defaultConfig);
let prepared: string[];
let said: string[];
let stops: number;
let settle: (result: SayResult) => Promise<void>;
let ends: (VoiceProblem | undefined)[];

const onEnd = (problem?: VoiceProblem) => ends.push(problem);

/** Stands in for any engine, such as one that has to fetch its audio. */
beforeEach(() => {
  prepared = [];
  said = [];
  stops = 0;
  ends = [];
  mock.method(voiceEngine, 'start', () => ({
    prepare: (text: string) => {
      prepared.push(text);
      return () => {
        said.push(text);
        return new Promise<SayResult>((resolve) => {
          settle = async (result) => {
            resolve(result);
            await new Promise((done) => setImmediate(done));
          };
        });
      };
    },
    stop: () => (stops += 1),
  }));
});

afterEach(() => {
  stopReading();
  mock.restoreAll();
});

test('reads in the response language, unless another is picked', () => {
  assert.equal(getVoiceOptions({ ...defaultConfig, language: 'en-UK' }).language, 'en-GB');
  assert.equal(getVoiceOptions({ ...defaultConfig, readAloudLanguage: 'es-MX' }).language, 'es-MX');
});

test('says one part at a time and prepares only the one after it', async () => {
  const reading = startReading(options, onEnd);
  reading.say(['one', 'two', 'three']);
  assert.deepEqual([said, prepared], [['one'], ['one', 'two']]);
  await settle('said');
  assert.deepEqual(
    [said, prepared],
    [
      ['one', 'two'],
      ['one', 'two', 'three'],
    ]
  );
  await settle('said');
  await settle('said');
  assert.deepEqual(ends, []);
  // A reply that is still written has more to come.
  reading.say(['four']);
  reading.finish();
  assert.deepEqual(ends, []);
  await settle('said');
  assert.deepEqual([said.length, ends, stops], [4, [undefined], 1]);
});

test('a part that fails is passed over, and is a problem only if nothing was said', async () => {
  const reading = startReading(options, onEnd);
  reading.say(['one', 'two']);
  reading.finish();
  await settle('unreachable');
  assert.deepEqual(said, ['one', 'two']);
  await settle('said');
  assert.deepEqual(ends, [undefined]);

  const silent = startReading(options, onEnd);
  silent.say(['one']);
  silent.finish();
  await settle('unreachable');
  assert.deepEqual(ends, [undefined, 'unreachable']);
});

test('ends at once when the browser refuses or something else takes over', async () => {
  for (const [result, problem] of [
    ['blocked', 'blocked'],
    ['cut-off', undefined],
  ] as const) {
    ends = [];
    said = [];
    stops = 0;
    startReading(options, onEnd).say(['one', 'two']);
    await settle(result);
    // The part that was prepared is dropped.
    assert.deepEqual([said, ends, stops], [['one'], [problem], 1]);
  }
});

test('a new reading ends the one before it, whose own stop then does nothing', async () => {
  const first = startReading(options, onEnd);
  first.say(['one', 'two']);
  const second = startReading(options, () => ends.push('failed'));
  second.say(['three']);
  assert.deepEqual([ends, stops], [[undefined], 1]);
  first.stop();
  assert.deepEqual([ends, stops], [[undefined], 1]);
  stopReading();
  assert.deepEqual([ends, stops], [[undefined, 'failed'], 2]);
  await settle('cut-off');
  assert.deepEqual(said, ['one', 'three']);
  assert.equal(ends.length, 2);
});
