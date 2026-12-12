// Run like compare-slots.test.ts: bundle with esbuild, then `node --test` the output.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getAssistantConfig, openRouterReasoning } from 'utils';
import {
  getIgnoredSampling,
  hasOpenAIVisionModelId,
  hasReasoningModelId,
} from './model-capabilities';

test('OpenAI reasoning covers GPT-5 and every later generation, but not chat aliases', () => {
  for (const id of ['gpt-5', 'gpt-5.6-luna', 'gpt-6.2-sol', 'gpt-6.2-astra-pro', 'o3', 'o4-mini']) {
    assert.equal(hasReasoningModelId('openai', id), true, id);
  }
  for (const id of ['gpt-4o', 'gpt-4.1-mini', 'gpt-5-chat-latest', 'chatgpt-4o-latest']) {
    assert.equal(hasReasoningModelId('openai', id), false, id);
  }
});

test('OpenAI vision covers GPT-4o onward, including GPT-6', () => {
  for (const id of ['gpt-4o', 'chatgpt-4o-latest', 'gpt-4.1', 'gpt-5.6-sol', 'gpt-6.2-sol', 'o3']) {
    assert.equal(hasOpenAIVisionModelId(id), true, id);
  }
  for (const id of ['gpt-3.5-turbo', 'gpt-4', 'o2-preview', 'davinci-002']) {
    assert.equal(hasOpenAIVisionModelId(id), false, id);
  }
});

test('Gemini 2.5 onward reasons, including the Gemini 4 family', () => {
  for (const id of ['gemini-2.5-pro', 'gemini-3.8-flash', 'gemini-4-argon', 'gemini-4-neon']) {
    assert.equal(hasReasoningModelId('google', id), true, id);
  }
  for (const id of ['gemini-2.0-flash', 'gemini-1.5-pro', 'gemini-embedding-001']) {
    assert.equal(hasReasoningModelId('google', id), false, id);
  }
});

test('Claude and DeepSeek reasoning covers their newest models', () => {
  for (const id of [
    'claude-sonnet-5-5',
    'claude-haiku-5-5',
    'claude-fable-5-2',
    'claude-3-7-sonnet',
  ]) {
    assert.equal(hasReasoningModelId('anthropic', id), true, id);
  }
  assert.equal(hasReasoningModelId('anthropic', 'claude-3-5-haiku-latest'), false);
  for (const id of ['deepseek-v4-pro', 'deepseek-v4.1-flash', 'deepseek-reasoner']) {
    assert.equal(hasReasoningModelId('deepseek', id), true, id);
  }
  assert.equal(hasReasoningModelId('deepseek', 'deepseek-chat'), false);
});

test('Sampling the SDK strips is flagged: OpenAI reasoning models and top P on Claude', () => {
  assert.ok(getIgnoredSampling('openai', 'gpt-5').temperature);
  assert.ok(getIgnoredSampling('openai', 'o3').topP);
  assert.deepEqual(getIgnoredSampling('openai', 'gpt-4.1'), {});
  assert.deepEqual(getIgnoredSampling('openai', 'gpt-5-chat-latest'), {});
  const claude = getIgnoredSampling('anthropic', 'claude-sonnet-4-5');
  assert.equal(claude.temperature, undefined);
  assert.ok(claude.topP);
  assert.deepEqual(getIgnoredSampling('google', 'gemini-3-pro'), {});
  // Thinking Claude drops both; thinking switched off keeps temperature.
  const thinking = getIgnoredSampling('anthropic', 'claude-sonnet-4-5', 'low');
  assert.ok(thinking.temperature && thinking.topP);
  assert.equal(getIgnoredSampling('anthropic', 'claude-sonnet-4-5', 'none').temperature, undefined);
  assert.deepEqual(getIgnoredSampling('google', 'gemini-3-pro', 'high'), {});
});

test('A chat thinking level passes through, and unset leaves it to the provider', () => {
  assert.equal(getAssistantConfig('normal', 'en-US', '', { reasoning: 'low' }).reasoning, 'low');
  assert.equal(getAssistantConfig('normal', 'en-US', '', {}).reasoning, undefined);
  assert.deepEqual(openRouterReasoning('high'), { openrouter: { reasoning: { effort: 'high' } } });
  assert.equal(openRouterReasoning(undefined), undefined);
});

test("A chat's settings replace the profile's only where the chat sets them", () => {
  // Grammar answers at 0.3 until the chat chooses a temperature.
  assert.equal(getAssistantConfig('grammar-corrector', 'en-US', '', {}).temperature, 0.3);
  assert.equal(
    getAssistantConfig('grammar-corrector', 'en-US', '', { temperature: 0.9 }).temperature,
    0.9
  );
  // An unset top P keeps the profile's, as a free model and an own-key model both now do.
  const chef = getAssistantConfig('chef', 'en-US', '', { topP: undefined, maxTokens: 800 });
  assert.equal(chef.topP, 0.9);
  assert.equal(chef.maxTokens, 800);
  // 0 is a real choice, not "unset".
  assert.equal(getAssistantConfig('chef', 'en-US', '', { temperature: 0 }).temperature, 0);
});
