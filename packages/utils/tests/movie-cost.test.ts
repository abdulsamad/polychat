import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  estimateImageCost,
  estimateVideoCost,
  parseImageEndpoints,
  summarizeStorySpend,
  takeSpend,
  videoPricePerSecond,
} from '../src/movie/cost';
import type { MovieTake } from '../src/movie/types';

const clip = { durationSec: 8, resolution: '720p', generateAudio: true, referenceCount: 0 };

test('video estimates use the matching per-second price in USD or cents', () => {
  const veo = {
    duration_seconds_with_audio: '0.40',
    duration_seconds_with_audio_4k: '0.60',
    duration_seconds_without_audio: '0.20',
    duration_seconds_without_audio_4k: '0.40',
  };
  assert.deepEqual(estimateVideoCost(veo, clip), {
    usd: 3.2,
    isUpperBound: false,
    basis: ['duration_seconds_with_audio x 8s'],
  });
  assert.equal(estimateVideoCost(veo, { ...clip, generateAudio: false }).usd, 1.6);
  assert.equal(estimateVideoCost(veo, { ...clip, resolution: '4K' }).usd, 4.8);

  const grok = {
    cents_per_image_input: '1',
    cents_per_video_output_second_480p: '2',
    cents_per_video_output_second_720p: '3',
  };
  const withReferences = estimateVideoCost(grok, { ...clip, referenceCount: 3 });
  assert.ok(withReferences.usd !== undefined && Math.abs(withReferences.usd - 0.27) < 1e-9);
});

test('when several prices could apply, the estimate takes the highest', () => {
  const kling = {
    duration_seconds: '0.112',
    duration_seconds_with_audio: '0.168',
    text_to_video_duration_seconds_720p: '0.112',
    image_to_video_duration_seconds_720p: '0.112',
  };
  const estimate = estimateVideoCost(kling, { ...clip, durationSec: 10 });
  assert.equal(estimate.usd, 1.68);
  assert.equal(estimate.usd !== undefined && estimate.isUpperBound, true);
  assert.equal(
    estimateVideoCost(kling, { ...clip, durationSec: 10, generateAudio: false }).usd,
    1.12
  );
});

test('minimums apply, and prices that cannot be estimated are refused', () => {
  assert.equal(
    estimateVideoCost(
      { cents_per_second_output: '28', minimum_cents_per_generation: '560' },
      { ...clip, durationSec: 4 }
    ).usd,
    5.6
  );
  const tokens = estimateVideoCost({ video_tokens: '0.000007' }, clip);
  assert.equal(tokens.usd, undefined);
  assert.match(tokens.usd === undefined ? tokens.reason : '', /video token/);
  const wrongResolution = estimateVideoCost({ duration_seconds_1080p: '0.1' }, clip);
  assert.match(wrongResolution.usd === undefined ? wrongResolution.reason : '', /720p/);
  assert.equal(estimateVideoCost(undefined, clip).usd, undefined);
  assert.equal(
    estimateVideoCost({ duration_seconds: '0.1' }, { ...clip, durationSec: 0 }).usd,
    undefined
  );
});

test('image estimates use per-image prices across providers', () => {
  const seedream = [
    { billable: 'output_image', unit: 'image', cost_usd: 0.02 },
    { billable: 'output_image', unit: 'image', cost_usd: 0.035, variant: 'high_resolution' },
    { billable: 'input_image', unit: 'image', cost_usd: 0.008 },
  ];
  const estimate = estimateImageCost([seedream], { referenceCount: 2 });
  assert.ok(estimate.usd !== undefined && Math.abs(estimate.usd - 0.051) < 1e-9);
  assert.equal(estimateImageCost([seedream], { referenceCount: 0 }).usd, 0.035);
  assert.equal(
    estimateImageCost([[{ billable: 'output_image', unit: 'token', cost_usd: 0.00001 }]], {
      referenceCount: 0,
    }).usd,
    undefined
  );
  assert.equal(estimateImageCost([], { referenceCount: 0 }).usd, undefined);
});

test('image endpoints keep well-formed price lines and the lowest reference limit', () => {
  assert.deepEqual(
    parseImageEndpoints({
      endpoints: [
        {
          pricing: [
            { billable: 'output_image', unit: 'image', cost_usd: 0.035, variant: 'standard' },
            { billable: 'output_image', unit: 'image', cost_usd: '0.1' },
            { billable: 'input_image', unit: 'image', cost_usd: Number.NaN },
            null,
          ],
          supported_parameters: { input_references: { max: 10 } },
        },
        { pricing: [], supported_parameters: { input_references: { max: 4 } } },
        { supported_parameters: {} },
      ],
    }),
    {
      prices: [
        [{ billable: 'output_image', unit: 'image', cost_usd: 0.035, variant: 'standard' }],
        [],
      ],
      maxReferences: 4,
    }
  );
  assert.deepEqual(parseImageEndpoints({ endpoints: [{ pricing: [] }] }), { prices: [[]] });
  assert.deepEqual(parseImageEndpoints(null), { prices: [] });
});

const take = (fields: Partial<MovieTake> & Pick<MovieTake, 'id' | 'sceneId'>): MovieTake => ({
  tier: 'draft',
  model: 'm',
  settings: { durationSec: 8, resolution: '720p', aspectRatio: '9:16', generateAudio: true },
  assembledPrompt: '',
  references: [],
  droppedReferences: [],
  status: 'ready',
  aiDecisions: [],
  createdAt: 1,
  ...fields,
});

test('spend counts reported costs, then estimates, and tracks waste and retakes', () => {
  assert.equal(takeSpend({ status: 'ready', actualCost: 0.4, estimatedCost: 1 }), 0.4);
  assert.equal(takeSpend({ status: 'generating', estimatedCost: 1 }), 1);
  assert.equal(takeSpend({ status: 'failed', estimatedCost: 1 }), 0);
  assert.equal(takeSpend({ status: 'cancelled', estimatedCost: 1 }), 0, 'never submitted');
  assert.equal(
    takeSpend({ status: 'cancelled', jobId: 'job', estimatedCost: 1 }),
    1,
    'may still be billed'
  );
  assert.equal(
    takeSpend({ status: 'cancelled', sentAt: 1, estimatedCost: 1 }),
    1,
    'stopped after the request left the device, so it may still be billed'
  );

  const takes = [
    take({ id: 'a1', sceneId: 'a', actualCost: 1 }),
    take({ id: 'a2', sceneId: 'a', actualCost: 2 }),
    take({ id: 'a3', sceneId: 'a', tier: 'final', actualCost: 4 }),
    take({ id: 'a4', sceneId: 'a', tier: 'preview', actualCost: 0.05 }),
    take({ id: 'b1', sceneId: 'b', actualCost: 1, deletedAt: 5 }),
    take({ id: 'b2', sceneId: 'b', status: 'generating', estimatedCost: 3 }),
  ];
  const summary = summarizeStorySpend(takes, [{ id: 'a', approvedTakeId: 'a2' }, { id: 'b' }]);
  assert.equal(summary.spent, 11.05);
  assert.equal(summary.wasted, 2, 'a1 lost to the approved draft, b1 was deleted');
  assert.equal(summary.pending, 3);
  assert.deepEqual(summary.byScene.a, { spent: 7.05, wasted: 1, takes: 3, retakes: 2 });
  assert.deepEqual(summary.byScene.b, { spent: 4, wasted: 1, takes: 2, retakes: 1 });
});

test('the per-second price lists a model before a clip is planned', () => {
  const veo = {
    duration_seconds_with_audio: '0.40',
    duration_seconds_without_audio: '0.20',
    minimum_cents_per_generation: '50',
  };
  const settings = { resolution: '720p', generateAudio: true };
  assert.deepEqual(videoPricePerSecond(veo, settings), { usd: 0.4 });
  assert.deepEqual(videoPricePerSecond(veo, { ...settings, generateAudio: false }), { usd: 0.2 });
  assert.match(
    videoPricePerSecond({ video_tokens: '0.000007' }, settings).reason ?? '',
    /per video token/
  );
  assert.match(videoPricePerSecond(undefined, settings).reason ?? '', /does not publish/);
});
